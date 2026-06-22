import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'events';
import { BleTransport } from '../src/transports/ble';
import config from '../src/config';

/*
 * 用注入的 fake noble 测 ble transport 行为（无需真实硬件/模块）：
 *  - poweredOn 时按 serviceUuid 扫描
 *  - 未连接时缓存状态、连接后补发
 *  - 连接后状态→字节编码正确
 *  - 设备名过滤
 *  - stop 写 OFFLINE 并断开
 *  - 断开后自动重连
 */

class FakeChar {
  writes: number[] = [];
  async writeAsync(buf: Buffer, _withoutResponse: boolean): Promise<void> {
    this.writes.push(buf[0]);
  }
}

class FakePeripheral extends EventEmitter {
  id = 'peripheral-1';
  advertisement: { localName: string };
  connected = false;
  constructor(localName: string, private char: FakeChar) {
    super();
    this.advertisement = { localName };
  }
  async connectAsync(): Promise<void> {
    this.connected = true;
  }
  async discoverSomeServicesAndCharacteristicsAsync() {
    return { services: [], characteristics: [this.char] };
  }
  async disconnectAsync(): Promise<void> {
    this.connected = false;
    this.emit('disconnect');
  }
}

class FakeNoble extends EventEmitter {
  state = 'poweredOn';
  scanning = false;
  scanArgs: unknown[][] = [];
  startScanning(...args: unknown[]): void {
    this.scanning = true;
    this.scanArgs.push(args);
  }
  stopScanning(): void {
    this.scanning = false;
  }
}

const flush = () => new Promise<void>((r) => setTimeout(r, 15));

// 连到一个名为 claudePets 的设备，返回各句柄
async function connectTo(name = config.ble.deviceName) {
  const noble = new FakeNoble();
  const t = new BleTransport(noble);
  await t.start();
  const char = new FakeChar();
  const peripheral = new FakePeripheral(name, char);
  noble.emit('discover', peripheral);
  await flush();
  return { noble, t, char, peripheral };
}

let restoreConsole: () => void;
beforeEach(() => {
  const log = console.log;
  const warn = console.warn;
  console.log = () => {};
  console.warn = () => {};
  restoreConsole = () => {
    console.log = log;
    console.warn = warn;
  };
});
afterEach(() => restoreConsole());

test('name 为 ble', () => {
  assert.equal(new BleTransport(new FakeNoble()).name, 'ble');
});

test('start() 在 poweredOn 时按 serviceUuid 开始扫描', async () => {
  const noble = new FakeNoble();
  const t = new BleTransport(noble);
  await t.start();
  assert.equal(noble.scanning, true);
  assert.deepEqual(noble.scanArgs[0][0], [config.ble.serviceUuid]);
});

test('未连接时缓存状态、不写入；连接后补发缓存', async () => {
  const noble = new FakeNoble();
  const t = new BleTransport(noble);
  await t.start();
  await t.apply('RUNNING'); // 尚未连接 → 缓存 0x01

  const char = new FakeChar();
  noble.emit('discover', new FakePeripheral(config.ble.deviceName, char));
  await flush();

  assert.deepEqual(char.writes, [0x01]); // 连接后补发
});

test('连接后状态→字节编码正确', async () => {
  const { t, char } = await connectTo();
  await t.apply('IDLE');
  await t.apply('RUNNING');
  await t.apply('WAITING');
  await t.apply('OFFLINE');
  const { stateByte } = config;
  assert.deepEqual(char.writes, [stateByte.IDLE, stateByte.RUNNING, stateByte.WAITING, stateByte.OFFLINE]);
});

test('设备名不匹配则忽略，不连接不写入', async () => {
  const noble = new FakeNoble();
  const t = new BleTransport(noble);
  await t.start();
  const char = new FakeChar();
  noble.emit('discover', new FakePeripheral('someOtherDevice', char));
  await flush();
  await t.apply('RUNNING');
  assert.deepEqual(char.writes, []); // 从未连接
});

test('stop() 连接时写 OFFLINE 并断开', async () => {
  const { t, char, peripheral } = await connectTo();
  await t.apply('RUNNING');
  await t.stop();
  assert.equal(char.writes.at(-1), 0xff);
  assert.equal(peripheral.connected, false);
});

test('断开后自动重新扫描', async () => {
  const { noble, peripheral } = await connectTo();
  noble.scanning = false;
  peripheral.emit('disconnect');
  await flush();
  assert.equal(noble.scanning, true);
});
