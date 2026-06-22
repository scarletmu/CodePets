import { EventEmitter } from 'events';
import { isPetState, type PetState, type StateMeta, type Transition } from './types';

/*
 * 状态机：接收高频的状态投递，做去重 + 防抖，只在状态真正跃迁时
 * 发出 'transition' 事件。transport 订阅该事件下推设备。
 */
export class StateMachine extends EventEmitter {
  readonly debounceMs: number;
  current: PetState = 'IDLE';
  private pending: { state: PetState; meta: StateMeta } | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(opts: { debounceMs?: number } = {}) {
    super();
    this.debounceMs = opts.debounceMs ?? 0;
  }

  // 类型化的事件订阅
  onTransition(listener: (t: Transition) => void): this {
    return this.on('transition', listener);
  }

  // 投递一个候选状态；返回是否被接受为合法输入
  push(state: unknown, meta: StateMeta = {}): boolean {
    if (!isPetState(state)) return false;
    if (this.debounceMs > 0) {
      this.pending = { state, meta };
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => this.commit(), this.debounceMs);
      this.timer.unref?.();
    } else {
      this.apply(state, meta);
    }
    return true;
  }

  private commit(): void {
    this.timer = null;
    if (!this.pending) return;
    const { state, meta } = this.pending;
    this.pending = null;
    this.apply(state, meta);
  }

  private apply(state: PetState, meta: StateMeta): void {
    if (state === this.current) return; // 去重：状态没变不下推
    const from = this.current;
    this.current = state;
    const transition: Transition = { from, to: state, meta };
    this.emit('transition', transition);
  }
}
