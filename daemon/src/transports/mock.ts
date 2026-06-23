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
  }

  async apply(state: PetState, meta: StateMeta = {}): Promise<void> {
    const f = FACES[state] ?? FACES.OFFLINE;
    const tool = meta.toolName ? ` <${meta.toolName}>` : '';
    const usage = formatUsage(meta);
    const ts = new Date().toTimeString().slice(0, 8);
    process.stdout.write(`[mock ${ts}] ${state.padEnd(8)} ${f.face}  ${f.note}${tool}${usage}\n`);
  }

  async stop(): Promise<void> {
    await this.apply('OFFLINE', {});
  }
}

function formatUsage(meta: StateMeta): string {
  const usage = meta.usage;
  if (!usage) return '';
  const parts = [usage.fiveHour, usage.weekly]
    .filter((g) => g != null)
    .map((g) => `${g.name}=${g.pct}%${g.resetMinutes == null ? '' : `/${formatReset(g.resetMinutes)}`}`);
  return parts.length ? `  usage: ${parts.join(' ')}` : '';
}

function formatReset(minutes: number): string {
  if (minutes >= 24 * 60) {
    const days = Math.floor(minutes / (24 * 60));
    const hours = Math.floor((minutes % (24 * 60)) / 60);
    return `${days}D${hours}H`;
  }
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hours}H${mins}M`;
}
