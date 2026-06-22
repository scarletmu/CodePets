// 全链路共享的类型契约。线协议描述见 docs/PROTOCOL.md。

export type PetState = 'IDLE' | 'RUNNING' | 'WAITING' | 'OFFLINE';

export const PET_STATES: readonly PetState[] = ['IDLE', 'RUNNING', 'WAITING', 'OFFLINE'];

export function isPetState(v: unknown): v is PetState {
  return typeof v === 'string' && (PET_STATES as readonly string[]).includes(v);
}

// 伴随状态的元信息，可驱动更细的设备表现
export interface StateMeta {
  event?: string | null;
  sessionId?: string | null;
  toolName?: string | null;
}

// 状态跃迁事件
export interface Transition {
  from: PetState;
  to: PetState;
  meta: StateMeta;
}

// 所有输出通道（mock / ble / 未来其它）共用的接口
export interface Transport {
  readonly name: string;
  start(): Promise<void>;
  apply(state: PetState, meta?: StateMeta): Promise<void>;
  stop(): Promise<void>;
}
