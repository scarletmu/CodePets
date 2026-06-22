import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { StateMachine } from '../src/state';
import type { Transition } from '../src/types';

// 收集某个状态机发出的所有跃迁，便于断言
function collect(sm: StateMachine): Transition[] {
  const seen: Transition[] = [];
  sm.onTransition((t) => seen.push(t));
  return seen;
}

afterEach(() => {
  // 防抖测试可能开启了 mock timers，逐个用例后复位，避免互相污染
  mock.timers.reset();
});

// ---- 无防抖（debounceMs=0），逻辑同步可直接断言 ----

test('合法状态从 IDLE 起首次变化即跃迁，from/to 正确', () => {
  const sm = new StateMachine({ debounceMs: 0 });
  const seen = collect(sm);
  sm.push('RUNNING');
  assert.equal(seen.length, 1);
  assert.deepEqual({ from: seen[0].from, to: seen[0].to }, { from: 'IDLE', to: 'RUNNING' });
  assert.equal(sm.current, 'RUNNING');
});

test('同状态去重：连续 push 相同状态只跃迁一次', () => {
  const sm = new StateMachine({ debounceMs: 0 });
  const seen = collect(sm);
  sm.push('RUNNING');
  sm.push('RUNNING');
  sm.push('RUNNING');
  assert.equal(seen.length, 1);
  assert.equal(sm.current, 'RUNNING');
});

test('完整跃迁链顺序正确', () => {
  const sm = new StateMachine({ debounceMs: 0 });
  const seen = collect(sm);
  sm.push('RUNNING'); // IDLE → RUNNING
  sm.push('WAITING'); // RUNNING → WAITING
  sm.push('RUNNING'); // WAITING → RUNNING
  sm.push('IDLE'); // RUNNING → IDLE
  assert.deepEqual(
    seen.map((t) => `${t.from}->${t.to}`),
    ['IDLE->RUNNING', 'RUNNING->WAITING', 'WAITING->RUNNING', 'RUNNING->IDLE']
  );
});

test('meta 透传到跃迁事件', () => {
  const sm = new StateMachine({ debounceMs: 0 });
  const seen = collect(sm);
  sm.push('RUNNING', { event: 'PreToolUse', toolName: 'Bash', sessionId: 's1' });
  assert.deepEqual(seen[0].meta, { event: 'PreToolUse', toolName: 'Bash', sessionId: 's1' });
});

test('OFFLINE 是合法状态', () => {
  const sm = new StateMachine({ debounceMs: 0 });
  const seen = collect(sm);
  const ok = sm.push('OFFLINE');
  assert.equal(ok, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].to, 'OFFLINE');
});

test('非法状态被拒绝：push 返回 false 且不跃迁', () => {
  const sm = new StateMachine({ debounceMs: 0 });
  const seen = collect(sm);
  for (const bad of ['NOPE', '', 'running', 123, null, undefined, {}]) {
    assert.equal(sm.push(bad as unknown as string), false, `应拒绝 ${String(bad)}`);
  }
  assert.equal(seen.length, 0);
  assert.equal(sm.current, 'IDLE');
});

// ---- 防抖（debounceMs>0），用 mock timers 控制虚拟时间 ----

test('防抖：窗口内连续 push 只提交最后一个', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const sm = new StateMachine({ debounceMs: 100 });
  const seen = collect(sm);

  sm.push('RUNNING');
  sm.push('WAITING'); // 最终待定 = WAITING（≠ 当前 IDLE）

  assert.equal(seen.length, 0, 'tick 之前不应有跃迁');
  mock.timers.tick(100);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].from, 'IDLE');
  assert.equal(seen[0].to, 'WAITING');
});

test('防抖：最终态等于当前态则被去重，不跃迁', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const sm = new StateMachine({ debounceMs: 100 });
  const seen = collect(sm);

  // 起始 IDLE；RUNNING→WAITING→IDLE 在窗口内合并，最终 IDLE == 当前
  sm.push('RUNNING');
  sm.push('WAITING');
  sm.push('IDLE');
  mock.timers.tick(100);

  assert.equal(seen.length, 0);
  assert.equal(sm.current, 'IDLE');
});

test('防抖：超过窗口的两次 push 各自跃迁', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const sm = new StateMachine({ debounceMs: 100 });
  const seen = collect(sm);

  sm.push('RUNNING');
  mock.timers.tick(100); // 第一次提交：IDLE → RUNNING
  sm.push('IDLE');
  mock.timers.tick(100); // 第二次提交：RUNNING → IDLE

  assert.deepEqual(
    seen.map((t) => `${t.from}->${t.to}`),
    ['IDLE->RUNNING', 'RUNNING->IDLE']
  );
});

test('防抖：窗口内的后续 push 会重置计时器（取最新值）', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const sm = new StateMachine({ debounceMs: 100 });
  const seen = collect(sm);

  sm.push('RUNNING');
  mock.timers.tick(80); // 还没到 100，未提交
  assert.equal(seen.length, 0);
  sm.push('WAITING'); // 重置计时器
  mock.timers.tick(80); // 距上次 push 仅 80ms，仍未提交
  assert.equal(seen.length, 0);
  mock.timers.tick(20); // 累计 100ms，提交最终值 WAITING
  assert.equal(seen.length, 1);
  assert.equal(seen[0].to, 'WAITING');
});
