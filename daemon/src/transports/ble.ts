import config from '../config';
import type { PetState, StateMeta, Transport, UsageGauge, UsageSnapshot } from '../types';

/*
 * ble transport：作为 BLE central 连接 ESP32（peripheral），把状态写入
 * State Characteristic（单字节，见 docs/40-api/README.md）。
 *
 * 依赖 @abandonware/noble，列为 optionalDependency —— 未安装时 require 失败，
 * 由 index.ts 捕获并提示回退到 mock，daemon 仍可启动。
 *
 * 已在 macOS + ESP32-S3 真机上验证：daemon 作为 central 写入 State 特征，
 * 固件接收状态字节并刷新 ST7305 画面。
 * noble 无完善的类型声明，这里以 any 处理其句柄。
 */
export class BleTransport implements Transport {
  readonly name = 'ble';
  private noble: any;
  private peripheral: any = null;
  private stateChar: any = null;
  private connected = false;
  private lastFrame: Buffer | null = null;

  // noble 可注入，便于测试；省略时延迟 require 真实模块（可能抛错，由调用方捕获回退）。
  constructor(noble?: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    this.noble = noble ?? require('@abandonware/noble');
  }

  async start(): Promise<void> {
    const noble = this.noble;
    const { deviceName, serviceUuid, stateCharUuid } = config.ble;

    const onAdapterState = (s: string) => {
      if (s === 'poweredOn') {
        console.log('[ble] 适配器就绪，开始扫描…');
        noble.startScanning([serviceUuid], false);
      } else {
        console.log(`[ble] 适配器状态：${s}，停止扫描`);
        noble.stopScanning();
      }
    };

    noble.on('stateChange', onAdapterState);
    if (noble.state === 'poweredOn') onAdapterState('poweredOn');

    noble.on('discover', async (peripheral: any) => {
      const name: string = peripheral.advertisement?.localName || '';
      if (deviceName && name && name !== deviceName) return; // 名称过滤
      console.log(`[ble] 发现设备：${name || peripheral.id}，连接中…`);
      noble.stopScanning();
      this.peripheral = peripheral;

      peripheral.once('disconnect', () => {
        this.connected = false;
        this.stateChar = null;
        console.log('[ble] 连接断开，重新扫描…');
        if (noble.state === 'poweredOn') noble.startScanning([serviceUuid], false);
      });

      try {
        await peripheral.connectAsync();
        const { characteristics } = await peripheral.discoverSomeServicesAndCharacteristicsAsync(
          [serviceUuid],
          [stateCharUuid]
        );
        this.stateChar = characteristics[0];
        this.connected = true;
        console.log('[ble] 已连接，State 特征就绪');
        if (this.lastFrame) await this.write(this.lastFrame);
      } catch (err) {
        console.warn('[ble] 连接/发现服务失败：', (err as Error).message);
        if (noble.state === 'poweredOn') noble.startScanning([serviceUuid], false);
      }
    });

    // 不阻塞启动：扫描在后台进行
  }

  async apply(state: PetState, _meta: StateMeta = {}): Promise<void> {
    const frame = encodeStateFrame(state, _meta.usage);
    if (!frame) return;
    this.lastFrame = frame;
    if (!this.connected || !this.stateChar) {
      console.log(`[ble] 暂未连接，缓存状态 ${state}(0x${frame[0].toString(16)})，连接后补发`);
      return;
    }
    await this.write(frame);
  }

  private async write(frame: Buffer): Promise<void> {
    try {
      // withoutResponse=false：等设备确认，保证状态可靠送达
      await this.stateChar.writeAsync(frame, false);
    } catch (err) {
      console.warn('[ble] 写入失败：', (err as Error).message);
    }
  }

  async stop(): Promise<void> {
    try {
      const offline = encodeStateFrame('OFFLINE');
      if (this.connected && offline) await this.write(offline);
      if (this.peripheral) await this.peripheral.disconnectAsync();
    } catch {
      /* 退出阶段，忽略 */
    }
  }
}

export function encodeStateFrame(state: PetState, usage?: UsageSnapshot | null): Buffer | null {
  const byte = config.stateByte[state];
  if (byte == null) return null;

  const usagePayload = encodeUsagePayload(usage);
  if (!usagePayload) return Buffer.from([byte]);
  return Buffer.concat([Buffer.from([byte, usagePayload.length]), usagePayload]);
}

function encodeUsagePayload(usage?: UsageSnapshot | null): Buffer | null {
  const fiveHour = usage?.fiveHour ?? null;
  const weekly = usage?.weekly ?? null;
  if (!fiveHour && !weekly) return null;

  const flags = (fiveHour ? 0x01 : 0) | (weekly ? 0x02 : 0);
  const fiveReset = resetMinutes(fiveHour);
  const weeklyReset = resetMinutes(weekly);

  return Buffer.from([
    0x01, // usage payload v1
    flags,
    gaugePct(fiveHour),
    gaugePct(weekly),
    fiveReset & 0xff,
    (fiveReset >> 8) & 0xff,
    weeklyReset & 0xff,
    (weeklyReset >> 8) & 0xff,
  ]);
}

function gaugePct(gauge: UsageGauge | null): number {
  if (!gauge) return 0xff;
  return Math.max(0, Math.min(100, Math.round(gauge.pct)));
}

function resetMinutes(gauge: UsageGauge | null): number {
  if (!gauge || gauge.resetMinutes == null) return 0xffff;
  return Math.max(0, Math.min(0xfffe, Math.round(gauge.resetMinutes)));
}
