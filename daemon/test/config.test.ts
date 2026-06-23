import { test } from 'node:test';
import assert from 'node:assert/strict';
import config, { resolveUsageHistoryPath } from '../src/config';
import { PET_STATES } from '../src/types';

/*
 * config 的协议关键不变量（字节编码、UUID 格式）必须稳定 —— 它们是 daemon 与
 * 固件之间的硬契约（docs/40-api/README.md §1/§3）。env 覆盖机制是简单的 `||` 默认，
 * 此处不重复测试。
 */

test('stateByte 覆盖全部状态且值符合协议', () => {
  assert.deepEqual(config.stateByte, {
    IDLE: 0x00,
    RUNNING: 0x01,
    WAITING: 0x02,
    OFFLINE: 0xff,
  });
  // 与 PET_STATES 一一对应，无遗漏
  for (const s of PET_STATES) {
    assert.equal(typeof config.stateByte[s], 'number', s);
  }
});

test('stateByte 取值互不重复', () => {
  const bytes = Object.values(config.stateByte);
  assert.equal(new Set(bytes).size, bytes.length);
});

test('BLE UUID 为合法的 32 位十六进制', () => {
  assert.match(config.ble.serviceUuid, /^[0-9a-f]{32}$/);
  assert.match(config.ble.stateCharUuid, /^[0-9a-f]{32}$/);
  assert.notEqual(config.ble.serviceUuid, config.ble.stateCharUuid);
});

test('默认值类型正确', () => {
  assert.equal(typeof config.port, 'number');
  assert.ok(Number.isFinite(config.port));
  assert.equal(typeof config.host, 'string');
  assert.equal(typeof config.debounceMs, 'number');
  assert.equal(typeof config.activeTtlMs, 'number');
  assert.equal(typeof config.idleTtlMs, 'number');
  assert.equal(typeof config.usage.historyPath, 'string');
  assert.match(config.usage.historyPath, /claude\.json$/);
  assert.equal(typeof config.usage.pollMs, 'number');
  assert.equal(config.ble.deviceName.length > 0, true);
});

test('usage history 默认读取 Claude history，并忽略旧 codex.json 默认值', () => {
  assert.match(resolveUsageHistoryPath({}), /claude\.json$/);
  assert.match(resolveUsageHistoryPath({ CLAUDE_PETS_CODEXBAR_HISTORY: '/tmp/codex.json' }), /claude\.json$/);
  assert.equal(resolveUsageHistoryPath({ CLAUDE_PETS_CODEXBAR_HISTORY: '/tmp/custom-claude.json' }), '/tmp/custom-claude.json');
  assert.equal(resolveUsageHistoryPath({ CLAUDE_PETS_CLAUDE_HISTORY: '/tmp/explicit.json' }), '/tmp/explicit.json');
});
