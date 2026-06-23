import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockTransport } from '../src/transports/mock';
import type { PetState } from '../src/types';

// 捕获 transport 在回调期间写到 stdout 的内容
async function captureStdout(fn: () => Promise<void>): Promise<string> {
  const orig = process.stdout.write.bind(process.stdout);
  let buf = '';
  (process.stdout as unknown as { write: (c: string) => boolean }).write = (c: string) => {
    buf += c;
    return true;
  };
  try {
    await fn();
  } finally {
    process.stdout.write = orig;
  }
  return buf;
}

test('name 为 mock', () => {
  assert.equal(new MockTransport().name, 'mock');
});

test('start() 打印就绪但不自行渲染初始状态', async () => {
  const t = new MockTransport();
  const out = await captureStdout(() => t.start());
  assert.match(out, /虚拟宠物已就绪/);
  assert.doesNotMatch(out, /IDLE|RUNNING|WAITING|OFFLINE/);
});

test('每个状态渲染对应标签', async () => {
  const t = new MockTransport();
  const cases: Array<[PetState, RegExp]> = [
    ['IDLE', /IDLE/],
    ['RUNNING', /RUNNING/],
    ['WAITING', /WAITING/],
    ['OFFLINE', /OFFLINE/],
  ];
  for (const [state, re] of cases) {
    const out = await captureStdout(() => t.apply(state));
    assert.match(out, re, state);
  }
});

test('apply 带 toolName 时渲染工具名', async () => {
  const t = new MockTransport();
  const out = await captureStdout(() => t.apply('RUNNING', { toolName: 'Bash' }));
  assert.match(out, /<Bash>/);
});

test('apply 不带 toolName 时不渲染尖括号', async () => {
  const t = new MockTransport();
  const out = await captureStdout(() => t.apply('RUNNING'));
  assert.doesNotMatch(out, /</);
});

test('apply 带 usage 时渲染 Claude 用量', async () => {
  const t = new MockTransport();
  const out = await captureStdout(() =>
    t.apply('RUNNING', {
      usage: {
        source: 'claude',
        fiveHour: {
          name: '5H LIMIT',
          pct: 19,
          resetMinutes: 277,
          capturedAt: '2026-01-01T00:20:00Z',
          resetsAt: '2026-01-01T04:37:00Z',
        },
        weekly: null,
      },
    })
  );
  assert.match(out, /5H LIMIT=19%\/4H37M/);
});

test('stop() 渲染 OFFLINE', async () => {
  const t = new MockTransport();
  const out = await captureStdout(() => t.stop());
  assert.match(out, /OFFLINE/);
});
