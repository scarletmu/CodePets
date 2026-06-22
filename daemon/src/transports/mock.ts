import type { PetState, StateMeta, Transport } from '../types';

/*
 * mock transport：在终端渲染"虚拟宠物"，用于无硬件时验证整条链路。
 */

const FACES: Record<PetState, { face: string; note: string }> = {
  IDLE: { face: '(  -  ·  -  )', note: '空闲，打个盹…💤' },
  RUNNING: { face: '( o_o )⚡', note: '干活中…' },
  WAITING: { face: '( °o° )❓', note: '等你确认！' },
  OFFLINE: { face: '( x _ x )', note: '下线' },
};

export class MockTransport implements Transport {
  readonly name = 'mock';

  async start(): Promise<void> {
    process.stdout.write('[mock] 虚拟宠物已就绪（终端渲染）\n');
    await this.apply('IDLE', {});
  }

  async apply(state: PetState, meta: StateMeta = {}): Promise<void> {
    const f = FACES[state] ?? FACES.OFFLINE;
    const tool = meta.toolName ? ` <${meta.toolName}>` : '';
    const ts = new Date().toTimeString().slice(0, 8);
    process.stdout.write(`[mock ${ts}] ${state.padEnd(8)} ${f.face}  ${f.note}${tool}\n`);
  }

  async stop(): Promise<void> {
    await this.apply('OFFLINE', {});
  }
}
