#!/usr/bin/env node
import config from './config';
import { StateMachine } from './state';
import { createServer } from './server';
import { MockTransport } from './transports/mock';
import type { Transport } from './types';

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
  const machine = new StateMachine({ debounceMs: config.debounceMs });
  const transport = loadTransport(config.transport);

  machine.onTransition(({ from, to, meta }) => {
    console.log(`[daemon] ${from} → ${to}`);
    Promise.resolve(transport.apply(to, meta)).catch((e: Error) =>
      console.warn('[daemon] transport.apply 出错：', e.message)
    );
  });

  await transport.start();

  const server = createServer({
    machine,
    getStatus: () => ({ state: machine.current, transport: transport.name }),
  });

  server.listen(config.port, config.host, () => {
    console.log(`[daemon] 监听 http://${config.host}:${config.port}  transport=${transport.name}`);
    console.log('[daemon] 等待 hook 投递状态…  (Ctrl-C 退出)');
  });

  const shutdown = async () => {
    console.log('\n[daemon] 退出中…');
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
