#!/usr/bin/env node
import config from './config';
import { StateMachine } from './state';
import { createServer } from './server';
import { MockTransport } from './transports/mock';
import type { StateMeta, Transport, UsageSnapshot } from './types';
import { CodexBarClaudeUsageProvider, sameUsage } from './usage';

/*
 * claudePets bridge daemon 入口：
 *   HTTP server  →  StateMachine（去重/防抖）  →  transport（mock | ble）
 */

export function loadTransport(name: string): Transport {
  if (name === 'ble') {
    try {
      // 延迟加载：noble 是 optionalDependency，未安装/构建失败时回退 mock
      const { BleTransport } = require('./transports/ble') as typeof import('./transports/ble');
      return new BleTransport();
    } catch (err) {
      console.warn(`[daemon] 加载 ble transport 失败（${(err as Error).message}），回退到 mock。`);
      console.warn('[daemon] 提示：在 daemon/ 下 `npm install` 以构建 @abandonware/noble。');
      return new MockTransport();
    }
  }
  return new MockTransport();
}

async function main(): Promise<void> {
  const machine = new StateMachine({
    debounceMs: config.debounceMs,
    activeTtlMs: config.activeTtlMs,
    idleTtlMs: config.idleTtlMs,
  });
  const transport = loadTransport(config.transport);
  const usageProvider = new CodexBarClaudeUsageProvider({ historyPath: config.usage.historyPath });
  let currentUsage: UsageSnapshot | null = usageProvider.read();

  const applyTransport = (state: typeof machine.current, meta: StateMeta = {}) => {
    const enriched: StateMeta = currentUsage ? { ...meta, usage: currentUsage } : meta;
    return transport.apply(state, enriched);
  };

  machine.onTransition(({ from, to, meta }) => {
    console.log(`[daemon] ${from} → ${to}`);
    Promise.resolve(applyTransport(to, meta)).catch((e: Error) =>
      console.warn('[daemon] transport.apply 出错：', e.message)
    );
  });

  await transport.start();
  await applyTransport(machine.current, { event: 'DaemonStart' });

  const usageTimer = setInterval(() => {
    const next = usageProvider.read();
    if (sameUsage(currentUsage, next)) return;
    currentUsage = next;
    Promise.resolve(applyTransport(machine.current, { event: 'UsageUpdate' })).catch((e: Error) =>
      console.warn('[daemon] usage 更新下发失败：', e.message)
    );
  }, config.usage.pollMs);
  usageTimer.unref();

  const server = createServer({
    machine,
    getStatus: () => ({ ...machine.getStatus(), transport: transport.name, usage: currentUsage }),
  });

  server.listen(config.port, config.host, () => {
    console.log(`[daemon] 监听 http://${config.host}:${config.port}  transport=${transport.name}`);
    console.log('[daemon] 等待 hook 投递状态…  (Ctrl-C 退出)');
  });

  const shutdown = async () => {
    console.log('\n[daemon] 退出中…');
    clearInterval(usageTimer);
    server.close();
    try {
      await transport.stop();
    } catch {
      /* ignore */
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// 仅在被直接运行时启动；被测试 require 时零副作用（不起 server）。
if (require.main === module) {
  main().catch((err) => {
    console.error('[daemon] 启动失败：', err);
    process.exit(1);
  });
}
