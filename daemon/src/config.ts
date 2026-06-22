import type { PetState } from './types';

// 集中配置，全部可由环境变量覆盖。见 docs/ARCHITECTURE.md。
export interface BleConfig {
  deviceName: string;
  serviceUuid: string;
  stateCharUuid: string;
}

export interface Config {
  host: string;
  port: number;
  transport: 'mock' | 'ble' | string;
  debounceMs: number;
  ble: BleConfig;
  stateByte: Record<PetState, number>;
}

const config: Config = {
  host: process.env.CLAUDE_PETS_HOST || '127.0.0.1',
  port: Number(process.env.CLAUDE_PETS_PORT || 41973),
  transport: (process.env.CLAUDE_PETS_TRANSPORT || 'mock').toLowerCase(),

  // 状态跃迁防抖：n 毫秒内的连续变化合并，取最后一个（0 表示关闭）
  debounceMs: Number(process.env.CLAUDE_PETS_DEBOUNCE_MS || 120),

  // BLE 契约（见 docs/PROTOCOL.md，须与固件一致）
  ble: {
    deviceName: process.env.CLAUDE_PETS_DEVICE || 'claudePets',
    serviceUuid: '6b9a00017e4c4a5b9c2d1f3e5a7c9b00',
    stateCharUuid: '6b9a00027e4c4a5b9c2d1f3e5a7c9b00',
  },

  // 状态名 → BLE 单字节编码（docs/PROTOCOL.md §1）
  stateByte: {
    IDLE: 0x00,
    RUNNING: 0x01,
    WAITING: 0x02,
    OFFLINE: 0xff,
  },
};

export default config;
