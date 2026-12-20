import type { AttackType } from './CombatConfig';

export type FighterSide = 'player' | 'boss';

export type FighterState =
  | 'IDLE'
  | 'WINDUP'
  | 'ACTIVE'
  | 'RECOVERY'
  | 'PARRY_ACTIVE'
  | 'PARRY_WHIFF'
  | 'BLOCK'
  | 'DODGE'
  | 'STUNNED'
  | 'COUNTER_WINDOW'
  | 'FEINT_CANCEL';

export type ParryOutcome =
  | 'PERFECT'
  | 'PARRY'
  | 'LATE'
  | 'WHIFF'
  | 'BLOCK'
  | 'GUARD_BREAK'
  | 'UNPARRIABLE'
  | 'DODGE_PERFECT'
  | 'DODGE';

export interface ParryResultEvent {
  defender: FighterSide;
  attacker: FighterSide;
  attackType: AttackType;
  outcome: ParryOutcome;
  deltaMs: number;
  label: string;
}

export interface CombatEventMap {
  state_change: { fighter: FighterSide; from: FighterState; to: FighterState };
  attack_telegraph: {
    attacker: FighterSide;
    attackType: AttackType;
    attackId: number;
    windupDuration: number;
    feintPlanned: boolean;
  };
  attack_active: {
    attacker: FighterSide;
    attackType: AttackType;
    attackId: number;
    damage: number;
    postureDamage: number;
  };
  attack_feint: { attacker: FighterSide; attackType: AttackType; attackId: number };
  attack_end: { attacker: FighterSide; attackType: AttackType; attackId: number };
  parry_start: { fighter: FighterSide; remainingCooldown: number };
  parry_result: ParryResultEvent;
  parry_whiff: { fighter: FighterSide; baited: boolean; duration: number; cooldown: number };
  parry_cooldown_end: { fighter: FighterSide };
  block_start: { fighter: FighterSide };
  block_end: { fighter: FighterSide };
  dodge_start: { fighter: FighterSide };
  hit_landed: {
    attacker: FighterSide;
    defender: FighterSide;
    attackType: AttackType;
    damage: number;
    postureDamage: number;
    isCounter: boolean;
    blocked: boolean;
    guardBreak: boolean;
  };
  stun_start: { fighter: FighterSide; duration: number; reason: string };
  counter_window_open: { fighter: FighterSide; duration: number };
  hit_stop: { duration: number; reason: string };
  slow_mo: { timeScale: number; duration: number };
  fighter_defeated: { loser: FighterSide; winner: FighterSide };
  duel_reset: Record<string, never>;
}

type Listener<K extends keyof CombatEventMap> = (payload: CombatEventMap[K]) => void;

export class CombatEventBus {
  private listeners = new Map<keyof CombatEventMap, Set<Listener<never>>>();

  on<K extends keyof CombatEventMap>(event: K, listener: Listener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as Listener<never>);
    return () => this.off(event, listener);
  }

  off<K extends keyof CombatEventMap>(event: K, listener: Listener<K>): void {
    this.listeners.get(event)?.delete(listener as Listener<never>);
  }

  emit<K extends keyof CombatEventMap>(event: K, payload: CombatEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of set) {
      (listener as Listener<K>)(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
