import { EventEmitter } from 'events';
import {
  isPetState,
  type MachineStatus,
  type PetState,
  type SessionSummary,
  type StateMeta,
  type Transition,
} from './types';

const DEFAULT_SESSION_ID = '__default__';
const DEFAULT_ACTIVE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_IDLE_TTL_MS = 60 * 60 * 1000;

interface SessionRecord {
  state: Exclude<PetState, 'OFFLINE'>;
  meta: StateMeta;
  updatedAt: number;
}

export interface StateMachineOptions {
  debounceMs?: number;
  activeTtlMs?: number;
  idleTtlMs?: number;
  now?: () => number;
}

/*
 * 状态机：每个 Claude session 独立记录状态，再聚合成设备只需要的单一状态。
 * transport 仍只订阅最终状态跃迁，避免设备关心多会话细节。
 */
export class StateMachine extends EventEmitter {
  readonly debounceMs: number;
  readonly activeTtlMs: number;
  readonly idleTtlMs: number;
  current: PetState = 'OFFLINE';
  private sessions = new Map<string, SessionRecord>();
  private pending: { state: PetState; meta: StateMeta } | null = null;
  private timer: NodeJS.Timeout | null = null;
  private expiryTimer: NodeJS.Timeout | null = null;
  private readonly now: () => number;

  constructor(opts: StateMachineOptions = {}) {
    super();
    this.debounceMs = opts.debounceMs ?? 0;
    this.activeTtlMs = opts.activeTtlMs ?? DEFAULT_ACTIVE_TTL_MS;
    this.idleTtlMs = opts.idleTtlMs ?? DEFAULT_IDLE_TTL_MS;
    this.now = opts.now ?? Date.now;
  }

  // 类型化的事件订阅
  onTransition(listener: (t: Transition) => void): this {
    return this.on('transition', listener);
  }

  getStatus(): MachineStatus {
    this.sweepExpired();
    return { state: this.current, sessions: this.getSessionSummary() };
  }

  getSessionSummary(): SessionSummary {
    const summary: SessionSummary = { active: this.sessions.size, waiting: 0, running: 0, idle: 0 };
    for (const session of this.sessions.values()) {
      if (session.state === 'WAITING') summary.waiting += 1;
      if (session.state === 'RUNNING') summary.running += 1;
      if (session.state === 'IDLE') summary.idle += 1;
    }
    return summary;
  }

  // 投递一个候选状态；返回是否被接受为合法输入
  push(state: unknown, meta: StateMeta = {}): boolean {
    if (!isPetState(state)) return false;
    const now = this.now();
    this.pruneExpired(now);
    this.updateSession(state, meta, now);
    this.queueAggregate(meta);
    this.scheduleExpiryTimer(now);
    return true;
  }

  sweepExpired(): void {
    const now = this.now();
    if (this.pruneExpired(now)) {
      this.clearPendingTransition();
      this.apply(this.deriveState(), { event: 'SessionExpired' });
    }
    this.scheduleExpiryTimer(now);
  }

  private commit(): void {
    this.timer = null;
    if (!this.pending) return;
    const { state, meta } = this.pending;
    this.pending = null;
    this.apply(state, meta);
  }

  private queueAggregate(meta: StateMeta): void {
    const state = this.deriveState();
    if (this.debounceMs > 0) {
      this.pending = { state, meta };
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => this.commit(), this.debounceMs);
      this.timer.unref?.();
      return;
    }
    this.apply(state, meta);
  }

  private clearPendingTransition(): void {
    this.pending = null;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private updateSession(state: PetState, meta: StateMeta, updatedAt: number): void {
    const sessionId = this.normalizeSessionId(meta.sessionId);
    if (state === 'OFFLINE') {
      this.sessions.delete(sessionId);
      return;
    }
    this.sessions.set(sessionId, { state, meta, updatedAt });
  }

  private deriveState(): PetState {
    let hasRunning = false;
    let hasIdle = false;
    for (const session of this.sessions.values()) {
      if (session.state === 'WAITING') return 'WAITING';
      if (session.state === 'RUNNING') hasRunning = true;
      if (session.state === 'IDLE') hasIdle = true;
    }
    if (hasRunning) return 'RUNNING';
    if (hasIdle) return 'IDLE';
    return 'OFFLINE';
  }

  private ttlFor(state: PetState): number {
    return state === 'IDLE' ? this.idleTtlMs : this.activeTtlMs;
  }

  private pruneExpired(now: number): boolean {
    let changed = false;
    for (const [sessionId, session] of this.sessions) {
      const ttl = this.ttlFor(session.state);
      if (this.isExpired(session.updatedAt, ttl, now)) {
        this.sessions.delete(sessionId);
        changed = true;
      }
    }
    return changed;
  }

  private scheduleExpiryTimer(now: number): void {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }

    let nextExpiresAt: number | null = null;
    for (const session of this.sessions.values()) {
      const ttl = this.ttlFor(session.state);
      if (!Number.isFinite(ttl) || ttl < 0) continue;
      const expiresAt = session.updatedAt + ttl;
      if (nextExpiresAt == null || expiresAt < nextExpiresAt) nextExpiresAt = expiresAt;
    }

    if (nextExpiresAt == null) return;
    this.expiryTimer = setTimeout(() => this.sweepExpired(), Math.max(0, nextExpiresAt - now));
    this.expiryTimer.unref?.();
  }

  private isExpired(updatedAt: number, ttl: number, now: number): boolean {
    return Number.isFinite(ttl) && ttl >= 0 && now - updatedAt >= ttl;
  }

  private normalizeSessionId(sessionId: string | null | undefined): string {
    if (typeof sessionId !== 'string') return DEFAULT_SESSION_ID;
    const trimmed = sessionId.trim();
    return trimmed || DEFAULT_SESSION_ID;
  }

  private apply(state: PetState, meta: StateMeta): void {
    if (state === this.current) return; // 去重：状态没变不下推
    const from = this.current;
    this.current = state;
    const transition: Transition = { from, to: state, meta };
    this.emit('transition', transition);
  }
}
