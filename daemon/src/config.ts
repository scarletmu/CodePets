import type { PetState } from './types';
import os from 'os';
import path from 'path';

// 集中配置，全部可由环境变量覆盖。见 docs/50-deployment/README.md。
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
  activeTtlMs: number;
  idleTtlMs: number;
  usage: UsageConfig;
  ble: BleConfig;
  stateByte: Record<PetState, number>;
}

export interface UsageConfig {
  historyPath: string;
  pollMs: number;
}

const codexBarHistoryDir = path.join(os.homedir(), 'Library', 'Application Support', 'com.steipete.codexbar', 'history');
const defaultClaudeHistoryPath = path.join(codexBarHistoryDir, 'claude.json');

export function resolveUsageHistoryPath(env: Record<string, string | undefined> = process.env): string {
  if (env.CLAUDE_PETS_CLAUDE_HISTORY) return env.CLAUDE_PETS_CLAUDE_HISTORY;

  const legacyPath = env.CLAUDE_PETS_CODEXBAR_HISTORY;
  if (legacyPath && path.basename(legacyPath) !== 'codex.json') return legacyPath;

  return defaultClaudeHistoryPath;
}

const config: Config = {
  host: process.env.CLAUDE_PETS_HOST || '127.0.0.1',
  port: Number(process.env.CLAUDE_PETS_PORT || 41973),
  transport: (process.env.CLAUDE_PETS_TRANSPORT || 'mock').toLowerCase(),

  // 状态跃迁防抖：n 毫秒内的连续变化合并，取最后一个（0 表示关闭）
  debounceMs: Number(process.env.CLAUDE_PETS_DEBOUNCE_MS || 120),

  // session 清理：防止异常退出的 Claude 会话把全局状态永久卡住。
  activeTtlMs: Number(process.env.CLAUDE_PETS_ACTIVE_TTL_MS || 10 * 60 * 1000),
  idleTtlMs: Number(process.env.CLAUDE_PETS_IDLE_TTL_MS || 60 * 60 * 1000),

  // usage 来自本机 CodexBar 已落盘的 Claude history，避免 claudePets 自己重复发起网络查询。
  usage: {
    historyPath: resolveUsageHistoryPath(),
    pollMs: Number(process.env.CLAUDE_PETS_USAGE_POLL_MS || 60 * 1000),
  },

  // BLE 契约（见 docs/40-api/README.md，须与固件一致）
  ble: {
    deviceName: process.env.CLAUDE_PETS_DEVICE || 'claudePets',
    serviceUuid: '6b9a00017e4c4a5b9c2d1f3e5a7c9b00',
    stateCharUuid: '6b9a00027e4c4a5b9c2d1f3e5a7c9b00',
  },

  // 状态名 → BLE 单字节编码（docs/40-api/README.md §1）
  stateByte: {
    IDLE: 0x00,
    RUNNING: 0x01,
    WAITING: 0x02,
    OFFLINE: 0xff,
  },
};

export default config;
