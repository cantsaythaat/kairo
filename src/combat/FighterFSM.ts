import { COMBAT_CONFIG, type AttackSpec, type AttackType } from './CombatConfig';
import type { CombatEventBus, FighterSide, FighterState } from './CombatEvents';

export interface ActiveAttackInstance {
  id: number;
  spec: AttackSpec;
  windupDuration: number;
  feintPlanned: boolean;
  feintAt: number;
  hasHit: boolean;
}

export interface FighterUpdateResult {
  enteredActive: ActiveAttackInstance | null;
  triggeredFeint: ActiveAttackInstance | null;
  parryWhiffed: boolean;
  cooldownEnded: boolean;
  attackEnded: ActiveAttackInstance | null;
}

export class FighterFSM {
  readonly side: FighterSide;
  readonly maxHp: number;
  readonly maxPosture: number;

  private events: CombatEventBus;
  private _state: FighterState = 'IDLE';
  private _stateTimer = 0;
  private _stateDuration = 0;
  private _stateElapsed = 0;
  private _parryCooldown = 0;
  private _hp: number;
  private _posture = 0;
  private _postureRegenDelay = 0;
  private _activeAttack: ActiveAttackInstance | null = null;
  private _nextAttackId = 1;
  private _holdingBlock = false;
  private _pendingCounter = false;

  constructor(side: FighterSide, maxHp: number, maxPosture: number, events: CombatEventBus) {
    this.side = side;
    this.maxHp = maxHp;
    this.maxPosture = maxPosture;
    this._hp = maxHp;
    this.events = events;
  }

  get state(): FighterState {
    return this._state;
  }

  get stateTimer(): number {
    return this._stateTimer;
  }

  get stateDuration(): number {
    return this._stateDuration;
  }

  get stateElapsed(): number {
    return this._stateElapsed;
  }

  get parryCooldown(): number {
    return this._parryCooldown;
  }

  get hp(): number {
    return this._hp;
  }

  get posture(): number {
    return this._posture;
  }

  get activeAttack(): ActiveAttackInstance | null {
    return this._activeAttack;
  }

  get holdingBlock(): boolean {
    return this._holdingBlock;
  }

  get isDefeated(): boolean {
    return this._hp <= 0;
  }

  get isParryActive(): boolean {
    return this._state === 'PARRY_ACTIVE';
  }

  get isPerfectParryActive(): boolean {
    return (
      this._state === 'PARRY_ACTIVE' &&
      this._stateElapsed <= COMBAT_CONFIG.perfectParryWindow + 1e-6
    );
  }

  get isInvulnerable(): boolean {
    return this._state === 'DODGE' && this._stateElapsed <= COMBAT_CONFIG.dodgeIFrames + 1e-6;
  }

  get stateProgress(): number {
    if (this._stateDuration <= 0) return 0;
    return Math.min(1, Math.max(0, this._stateElapsed / this._stateDuration));
  }

  reset(): void {
    const prev = this._state;
    this._state = 'IDLE';
    this._stateTimer = 0;
    this._stateDuration = 0;
    this._stateElapsed = 0;
    this._parryCooldown = 0;
    this._hp = this.maxHp;
    this._posture = 0;
    this._postureRegenDelay = 0;
    this._activeAttack = null;
    this._holdingBlock = false;
    this._pendingCounter = false;
    if (prev !== 'IDLE') {
      this.events.emit('state_change', { fighter: this.side, from: prev, to: 'IDLE' });
    }
  }

  setHoldingBlock(holding: boolean): void {
    this._holdingBlock = holding;
    if (!holding && this._state === 'BLOCK') {
      this.transition('IDLE', 0);
      this.events.emit('block_end', { fighter: this.side });
    }
  }

  setParryCooldownForTest(value: number): void {
    this._parryCooldown = Math.max(0, value);
  }

  startParry(): boolean {
    if (this._parryCooldown > 0 || this.isDefeated) return false;
    if (
      this._state !== 'IDLE' &&
      this._state !== 'BLOCK' &&
      this._state !== 'COUNTER_WINDOW'
    ) {
      return false;
    }

    this._holdingBlock = true;
    this._pendingCounter = false;
    this.transition('PARRY_ACTIVE', COMBAT_CONFIG.parryWindow);
    this.events.emit('parry_start', { fighter: this.side, remainingCooldown: 0 });
    return true;
  }

  enterBlock(): boolean {
    if (this._parryCooldown > 0 || this.isDefeated) return false;
    if (this._state !== 'IDLE' && this._state !== 'COUNTER_WINDOW') return false;
    this._holdingBlock = true;
    this.transition('BLOCK', 0);
    this.events.emit('block_start', { fighter: this.side });
    return true;
  }

  startDodge(): boolean {
    if (this.isDefeated) return false;
    if (
      this._state !== 'IDLE' &&
      this._state !== 'BLOCK' &&
      this._state !== 'RECOVERY' &&
      this._state !== 'COUNTER_WINDOW'
    ) {
      return false;
    }
    this._activeAttack = null;
    this._pendingCounter = false;
    this.transition('DODGE', COMBAT_CONFIG.dodgeDuration);
    this.events.emit('dodge_start', { fighter: this.side });
    return true;
  }

  startAttack(
    type: AttackType,
    options?: { feintPlanned?: boolean; windup?: number; feintAt?: number },
  ): ActiveAttackInstance | null {
    if (this.isDefeated) return null;
    const isCounter = type === 'COUNTER';
    if (
      this._state !== 'IDLE' &&
      this._state !== 'BLOCK' &&
      this._state !== 'COUNTER_WINDOW' &&
      !(isCounter && this._state === 'PARRY_ACTIVE')
    ) {
      return null;
    }

    const spec: AttackSpec = COMBAT_CONFIG.attacks[type];
    const windupDuration = options?.windup ?? spec.windup;
    const feintAt = options?.feintAt ?? spec.feintAt ?? 0;
    const feintPlanned = Boolean(options?.feintPlanned && feintAt > 0 && feintAt < windupDuration);

    const instance: ActiveAttackInstance = {
      id: this._nextAttackId++,
      spec,
      windupDuration,
      feintPlanned,
      feintAt,
      hasHit: false,
    };

    this._activeAttack = instance;
    this._pendingCounter = false;
    this.transition('WINDUP', windupDuration);
    this.events.emit('attack_telegraph', {
      attacker: this.side,
      attackType: type,
      attackId: instance.id,
      windupDuration,
      feintPlanned,
    });
    return instance;
  }

  resolveSuccessfulParry(grantCounterWindow: boolean): void {
    this._parryCooldown = 0;
    if (grantCounterWindow) {
      this._pendingCounter = true;
      this.transition('COUNTER_WINDOW', COMBAT_CONFIG.counterWindowDuration);
      this.events.emit('counter_window_open', {
        fighter: this.side,
        duration: COMBAT_CONFIG.counterWindowDuration,
      });
    } else if (this._holdingBlock) {
      this.transition('BLOCK', 0);
      this.events.emit('block_start', { fighter: this.side });
    } else {
      this.transition('IDLE', 0);
    }
  }

  consumePendingCounter(): boolean {
    if (this._state === 'COUNTER_WINDOW' || this._pendingCounter) {
      this._pendingCounter = false;
      return true;
    }
    return false;
  }

  triggerWhiff(baited: boolean): void {
    this._holdingBlock = false;
    this._parryCooldown = COMBAT_CONFIG.parryCooldown;
    this.transition('PARRY_WHIFF', COMBAT_CONFIG.parryWhiffDuration);
    this.events.emit('parry_whiff', {
      fighter: this.side,
      baited,
      duration: COMBAT_CONFIG.parryWhiffDuration,
      cooldown: COMBAT_CONFIG.parryCooldown,
    });
  }

  enterStun(duration: number, reason: string): void {
    this._activeAttack = null;
    this._holdingBlock = false;
    this._pendingCounter = false;
    this.transition('STUNNED', duration);
    this.events.emit('stun_start', { fighter: this.side, duration, reason });
  }

  applyDamage(amount: number): number {
    const prev = this._hp;
    this._hp = Math.max(0, this._hp - Math.max(0, amount));
    return prev - this._hp;
  }

  applyPostureDamage(amount: number): boolean {
    this._posture = Math.min(this.maxPosture, this._posture + Math.max(0, amount));
    this._postureRegenDelay = COMBAT_CONFIG.postureRegenDelay;
    if (this._posture >= this.maxPosture) {
      this._posture = 0;
      return true;
    }
    return false;
  }

  reducePosture(amount: number): void {
    this._posture = Math.max(0, this._posture - amount);
  }

  update(dt: number, recentlyFeinted = false): FighterUpdateResult {
    const result: FighterUpdateResult = {
      enteredActive: null,
      triggeredFeint: null,
      parryWhiffed: false,
      cooldownEnded: false,
      attackEnded: null,
    };

    if (dt <= 0) return result;

    if (this._parryCooldown > 0) {
      this._parryCooldown = Math.max(0, this._parryCooldown - dt);
      if (this._parryCooldown === 0) {
        result.cooldownEnded = true;
        this.events.emit('parry_cooldown_end', { fighter: this.side });
      }
    }

    if (this._postureRegenDelay > 0) {
      this._postureRegenDelay = Math.max(0, this._postureRegenDelay - dt);
    } else if (
      this._posture > 0 &&
      (this._state === 'IDLE' || this._state === 'RECOVERY' || this._state === 'COUNTER_WINDOW')
    ) {
      this._posture = Math.max(0, this._posture - COMBAT_CONFIG.postureRegenPerSec * dt);
    }

    if (this._state === 'IDLE' || this._state === 'BLOCK') {
      return result;
    }

    this._stateElapsed += dt;
    this._stateTimer = Math.max(0, this._stateDuration - this._stateElapsed);

    // Check planned feint inside WINDUP
    if (
      this._state === 'WINDUP' &&
      this._activeAttack &&
      this._activeAttack.feintPlanned &&
      this._stateElapsed >= this._activeAttack.feintAt
    ) {
      const feinted = this._activeAttack;
      feinted.feintPlanned = false;
      this._activeAttack = null;
      this.transition('FEINT_CANCEL', COMBAT_CONFIG.feintCancelDuration);
      result.triggeredFeint = feinted;
      this.events.emit('attack_feint', {
        attacker: this.side,
        attackType: feinted.spec.type,
        attackId: feinted.id,
      });
      return result;
    }

    if (this._stateElapsed < this._stateDuration - 1e-9) {
      return result;
    }

    // State completed — advance FSM
    switch (this._state) {
      case 'WINDUP': {
        if (!this._activeAttack) {
          this.transition('IDLE', 0);
          break;
        }
        const atk = this._activeAttack;
        this.transition('ACTIVE', atk.spec.active);
        result.enteredActive = atk;
        this.events.emit('attack_active', {
          attacker: this.side,
          attackType: atk.spec.type,
          attackId: atk.id,
          damage: atk.spec.damage,
          postureDamage: atk.spec.postureDamage,
        });
        break;
      }
      case 'ACTIVE': {
        const atk = this._activeAttack;
        const recovery = atk ? atk.spec.recovery : 0.2;
        this.transition('RECOVERY', recovery);
        break;
      }
      case 'RECOVERY': {
        const ended = this._activeAttack;
        this._activeAttack = null;
        if (ended) {
          result.attackEnded = ended;
          this.events.emit('attack_end', {
            attacker: this.side,
            attackType: ended.spec.type,
            attackId: ended.id,
          });
        }
        this.transition('IDLE', 0);
        break;
      }
      case 'PARRY_ACTIVE': {
        result.parryWhiffed = true;
        this.triggerWhiff(recentlyFeinted);
        break;
      }
      case 'PARRY_WHIFF':
      case 'DODGE':
      case 'STUNNED':
      case 'FEINT_CANCEL':
      case 'COUNTER_WINDOW': {
        this._pendingCounter = false;
        this.transition('IDLE', 0);
        break;
      }
      default:
        break;
    }

    return result;
  }

  private transition(next: FighterState, duration: number): void {
    const prev = this._state;
    this._state = next;
    this._stateDuration = duration;
    this._stateTimer = duration;
    this._stateElapsed = 0;
    if (prev !== next) {
      this.events.emit('state_change', { fighter: this.side, from: prev, to: next });
    }
  }
}
