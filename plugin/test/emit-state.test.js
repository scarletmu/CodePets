'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const path = require('node:path');

const { mapEventToState, classifyNotification, buildBody } = require('../hooks/emit-state');

const HOOK = path.join(__dirname, '..', 'hooks', 'emit-state.js');

// ---- 单元：事件 → 状态映射 ----

test('运行类事件 → RUNNING', () => {
  for (const event of ['UserPromptSubmit', 'PreToolUse', 'PostToolUse']) {
    assert.equal(mapEventToState({ hook_event_name: event }), 'RUNNING', event);
  }
});

test('Stop / SessionStart → IDLE，SessionEnd → OFFLINE', () => {
  assert.equal(mapEventToState({ hook_event_name: 'Stop' }), 'IDLE');
  assert.equal(mapEventToState({ hook_event_name: 'SessionStart' }), 'IDLE');
  assert.equal(mapEventToState({ hook_event_name: 'SessionEnd' }), 'OFFLINE');
});

test('未知 / 缺失事件 → null（不改变状态）', () => {
  assert.equal(mapEventToState({ hook_event_name: 'Whatever' }), null);
  assert.equal(mapEventToState({}), null);
  assert.equal(mapEventToState(null), null);
});

test('兼容 camelCase 字段名 hookEventName', () => {
  assert.equal(mapEventToState({ hookEventName: 'PreToolUse' }), 'RUNNING');
});

// ---- 单元：Notification 分类 ----

test('Notification 默认判为 WAITING', () => {
  assert.equal(classifyNotification({}), 'WAITING');
  assert.equal(classifyNotification({ message: 'Claude needs your permission to run Bash' }), 'WAITING');
  assert.equal(classifyNotification({ notification_type: 'permission_prompt' }), 'WAITING');
});

test('Notification 出现 idle 标记则降级为 IDLE', () => {
  assert.equal(classifyNotification({ notification_type: 'idle_prompt' }), 'IDLE');
  assert.equal(classifyNotification({ message: 'Claude is waiting for your input' }), 'IDLE');
  assert.equal(classifyNotification({ notificationType: 'IDLE_PROMPT' }), 'IDLE'); // 大小写不敏感
});

test('mapEventToState 对 Notification 走分类逻辑', () => {
  assert.equal(mapEventToState({ hook_event_name: 'Notification' }), 'WAITING');
  assert.equal(mapEventToState({ hook_event_name: 'Notification', notification_type: 'idle_prompt' }), 'IDLE');
});

// ---- 单元：buildBody ----

test('buildBody 组装请求体并带 meta', () => {
  const body = buildBody({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 's1' });
  assert.equal(body.state, 'RUNNING');
  assert.equal(body.event, 'PreToolUse');
  assert.equal(body.toolName, 'Bash');
  assert.equal(body.sessionId, 's1');
  assert.equal(typeof body.ts, 'number');
});

test('buildBody 对无状态事件返回 null', () => {
  assert.equal(buildBody({ hook_event_name: 'Unknown' }), null);
});

// ---- 集成：作为子进程运行，验证真实投递与故障安全 ----

// 用给定 stdin 跑一次 hook，返回退出码
function runHook(stdin, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    child.on('close', (code) => resolve(code));
    child.stdin.end(stdin);
  });
}

test('集成：hook 把派生状态 POST 给 daemon', async () => {
  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received.push({ url: req.url, method: req.method, body: JSON.parse(body || '{}') });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  const code = await runHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash' }), {
    CLAUDE_PETS_PORT: String(port),
  });

  await new Promise((r) => server.close(r));

  assert.equal(code, 0, 'hook 应以 0 退出');
  assert.equal(received.length, 1);
  assert.equal(received[0].url, '/state');
  assert.equal(received[0].method, 'POST');
  assert.equal(received[0].body.state, 'RUNNING');
  assert.equal(received[0].body.toolName, 'Bash');
});

test('集成：未知事件不投递，仍以 0 退出', async () => {
  let hit = false;
  const server = http.createServer((req, res) => {
    hit = true;
    res.end('{"ok":true}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  const code = await runHook(JSON.stringify({ hook_event_name: 'Whatever' }), {
    CLAUDE_PETS_PORT: String(port),
  });

  await new Promise((r) => server.close(r));
  assert.equal(code, 0);
  assert.equal(hit, false, '未知事件不应触发投递');
});

test('集成：daemon 未启动时 hook 仍快速以 0 退出（故障安全）', async () => {
  // 指向一个无人监听的端口
  const code = await runHook(JSON.stringify({ hook_event_name: 'Stop' }), {
    CLAUDE_PETS_PORT: '59999',
  });
  assert.equal(code, 0);
});
