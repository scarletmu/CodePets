#!/usr/bin/env node
'use strict';

/*
 * claudePets hook：把 Claude Code 的原始 hook 事件派生成一个高层状态，
 * POST 给本地 bridge daemon，然后立即退出。
 *
 * 设计约束（见 docs/20-architecture/README.md）：
 *  - 必须快、必须以 0 退出，绝不阻塞 Claude。
 *  - daemon 没起来 / 超时 / 任何异常一律静默忽略。
 *
 * 事件 → 状态映射见 docs/40-api/README.md。
 *
 * 本文件既是可执行 hook（`node emit-state.js`），也可作为模块被测试 require —
 * 仅在被直接运行时才启动 stdin/网络主流程，require 时零副作用。
 */

const http = require('http');

const HOST = process.env.CLAUDE_PETS_HOST || '127.0.0.1';
const PORT = Number(process.env.CLAUDE_PETS_PORT || 41973);
const POST_TIMEOUT_MS = 1500;

// 从 payload 取字段，兼容 snake_case 与 camelCase 两种命名
function getField(payload, snakeKey, camelKey) {
  return (payload && (payload[snakeKey] || payload[camelKey])) || undefined;
}

function mapEventToState(payload) {
  const event = getField(payload, 'hook_event_name', 'hookEventName') || '';
  switch (event) {
    case 'UserPromptSubmit':
    case 'PreToolUse':
    case 'PostToolUse':
      return 'RUNNING';
    case 'Stop':
      return 'IDLE';
    case 'SessionStart':
      return 'IDLE';
    case 'SessionEnd':
      return 'OFFLINE';
    case 'Notification':
      return classifyNotification(payload);
    default:
      return null; // 未知事件：不改变状态
  }
}

// Notification 既用于"需要权限确认"也用于"空闲提醒"。
// 默认判为 WAITING；仅当 payload 出现明确的 idle 标记时降级为 IDLE。
// 字段名待真机确认（见 20-architecture/README.md 不确定项）。
function classifyNotification(payload) {
  const type = String(getField(payload, 'notification_type', 'notificationType') || '').toLowerCase();
  const message = String((payload && payload.message) || '').toLowerCase();
  if (type.includes('idle') || message.includes('waiting for your input') || message.includes('idle')) {
    return 'IDLE';
  }
  return 'WAITING';
}

// 把 hook payload 转成投递给 daemon 的请求体（state 为 null 表示不投递）
function buildBody(payload) {
  const state = mapEventToState(payload);
  if (!state) return null;
  return {
    state,
    event: getField(payload, 'hook_event_name', 'hookEventName') || null,
    sessionId: getField(payload, 'session_id', 'sessionId') || null,
    toolName: getField(payload, 'tool_name', 'toolName') || null,
    ts: Date.now(),
  };
}

function send(body, onDone) {
  const data = JSON.stringify(body);
  const req = http.request(
    {
      host: HOST,
      port: PORT,
      path: '/state',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) },
      timeout: POST_TIMEOUT_MS,
    },
    (res) => {
      res.resume();
      res.on('end', onDone);
    }
  );
  req.on('error', onDone);
  req.on('timeout', () => req.destroy());
  req.write(data);
  req.end();
}

// 仅在直接运行时执行：读取 stdin 的 hook payload，派生状态并投递，然后退出。
function run() {
  const done = () => process.exit(0);
  process.on('uncaughtException', done);

  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => {
    raw += c;
  });
  process.stdin.on('end', () => {
    let payload = {};
    try {
      payload = raw.trim() ? JSON.parse(raw) : {};
    } catch (_) {
      /* 解析失败：放弃投递 */
    }
    const body = buildBody(payload);
    if (!body) return done();
    send(body, done);
  });
  process.stdin.on('error', done);

  // 兜底：stdin 若迟迟不结束，超时也退出
  setTimeout(done, POST_TIMEOUT_MS + 500).unref();
}

if (require.main === module) {
  run();
}

module.exports = { mapEventToState, classifyNotification, buildBody };
