import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTransport } from '../src/index';
import { MockTransport } from '../src/transports/mock';

/*
 * 仅测试不触发真实 BLE 适配器的分支（mock / 未知名回退）。
 * ble transport 的行为由 ble.test.ts 用注入的 fake noble 覆盖；这里不实例化
 * 真实 noble，以免在测试中触发 CoreBluetooth 权限/适配器初始化。
 */

test("loadTransport('mock') 返回 MockTransport", () => {
  const t = loadTransport('mock');
  assert.ok(t instanceof MockTransport);
  assert.equal(t.name, 'mock');
});

test('未知 / 空 transport 名回退到 mock', () => {
  assert.equal(loadTransport('nonsense').name, 'mock');
  assert.equal(loadTransport('').name, 'mock');
});
