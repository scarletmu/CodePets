import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'net';
import { createServer } from '../src/server';
import { StateMachine } from '../src/state';
import type { Transition } from '../src/types';

/*
 * 起一个临时 server（端口 0），用真实 HTTP 请求验证 POST /state 投递层。
 * 用 debounceMs=0 让状态同步落定，便于断言。
 */
async function withServer(
  fn: (base: string, machine: StateMachine, seen: Transition[]) => Promise<void>
): Promise<void> {
  const machine = new StateMachine({ debounceMs: 0 });
  const seen: Transition[] = [];
  machine.onTransition((t) => seen.push(t));
  const server = createServer({
    machine,
    getStatus: () => ({ ...machine.getStatus(), transport: 'mock' }),
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  try {
    await fn(base, machine, seen);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

const post = (base: string, body: string) =>
  fetch(`${base}/state`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });

test('GET /health 返回当前状态与 transport', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      ok: true,
      state: 'OFFLINE',
      sessions: { active: 0, waiting: 0, running: 0, idle: 0 },
      transport: 'mock',
    });
  });
});

test('POST /state 合法状态：200，且状态机落定', async () => {
  await withServer(async (base, machine) => {
    const res = await post(base, JSON.stringify({ state: 'RUNNING', toolName: 'Bash' }));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(machine.current, 'RUNNING');
  });
});

test('POST /state 透传 meta 到跃迁', async () => {
  await withServer(async (base, _machine, seen) => {
    await post(base, JSON.stringify({ state: 'RUNNING', event: 'PreToolUse', toolName: 'Edit', sessionId: 's9' }));
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0].meta, { event: 'PreToolUse', toolName: 'Edit', sessionId: 's9' });
  });
});

test('POST /state 非法状态：400，状态不变', async () => {
  await withServer(async (base, machine) => {
    const res = await post(base, JSON.stringify({ state: 'NOPE' }));
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { ok: false, error: 'invalid state' });
    assert.equal(machine.current, 'OFFLINE');
  });
});

test('GET /health 返回多会话聚合后的状态和计数', async () => {
  await withServer(async (base) => {
    await post(base, JSON.stringify({ state: 'RUNNING', sessionId: 'a' }));
    await post(base, JSON.stringify({ state: 'WAITING', sessionId: 'b' }));
    await post(base, JSON.stringify({ state: 'IDLE', sessionId: 'c' }));

    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      ok: true,
      state: 'WAITING',
      sessions: { active: 3, waiting: 1, running: 1, idle: 1 },
      transport: 'mock',
    });
  });
});

test('POST /state 非法 JSON：400', async () => {
  await withServer(async (base) => {
    const res = await post(base, '{not json');
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { ok: false, error: 'invalid json' });
  });
});

test('POST /state 空 body 视作空对象：缺 state → 400', async () => {
  await withServer(async (base) => {
    const res = await post(base, '');
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { ok: false, error: 'invalid state' });
  });
});

test('未知路由：404', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/nope`);
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { ok: false, error: 'not found' });
  });
});

test('GET /state（错误方法）：404', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/state`);
    assert.equal(res.status, 404);
  });
});
