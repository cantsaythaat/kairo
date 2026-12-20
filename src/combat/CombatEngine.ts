import { GameLoop } from '../core/GameLoop';
import { BossAI } from './BossAI';
import { COMBAT_CONFIG, type AttackType } from './CombatConfig';
import { CombatEventBus, type FighterState } from './CombatEvents';
import { FighterFSM, type ActiveAttackInstance } from './FighterFSM';

export interface CombatEngineOptions {
  autoAI?: boolean;
  rng?: () => number;
}

export interface DebugSnapshot {
  elapsedSec: number;
  simTimeSec: number;
  hitStopTimerMs: number;
  timeScale: number;
  playerState: FighterState;
  playerHp: number;
  playerPosture: number;
  playerParryCooldownMs: number;
  bossState: FighterState;
  bossHp: number;
  bossPosture: number;
  bossAttackType: AttackType | 'NONE';
  bossStateTimerMs: number;
  bossFeintChance: number;
  bossEarlyParries: number;
  lastFeedback: string;
}

export class CombatEngine {
  readonly events = new CombatEventBus();
  readonly loop = new GameLoop(COMBAT_CONFIG.maxDt);
  readonly player: FighterFSM;
  readonly boss: FighterFSM;
  readonly bossAI: BossAI;

  private autoAI: boolean;
  private simTime = 0;
  private lastFeintTime = -10;
  private lastPlayerHitTime = -10;
  private lastFeedback = '';
  private parryHeld = false;
  private gameOver = false;

  constructor(options: CombatEngineOptions = {}) {
    this.autoAI = options.autoAI ?? true;
    this.player = new FighterFSM(
      'player',
      COMBAT_CONFIG.playerMaxHp,
      COMBAT_CONFIG.playerMaxPosture,
      this.events,
    );
    this.boss = new FighterFSM(
      'boss',
      COMBAT_CONFIG.bossMaxHp,
      COMBAT_CONFIG.bossMaxPosture,
      this.events,
    );
    this.bossAI = new BossAI(options.rng);
    this.events.on('parry_result', (ev) => {
      this.lastFeedback = ev.label;
    });
    this.events.on('parry_whiff', (ev) => {
      this.lastFeedback = ev.baited ? 'WHIFFED — BAITED!' : 'WHIFFED';
    });
  }

  get isGameOver(): boolean {
    return this.gameOver;
  }

  get simTimeSec(): number {
    return this.simTime;
  }

  step(rawDt: number): number {
    return this.loop.step(rawDt, (scaledDt) => this.stepSimulation(scaledDt));
  }

  playerParryPress(): boolean {
    if (this.gameOver) return false;
    this.parryHeld = true;

    // Detect late parry press right after taking a hit
    const sinceHit = this.simTime - this.lastPlayerHitTime;
    if (sinceHit > 0 && sinceHit <= COMBAT_CONFIG.lateParryWindow && this.player.state === 'STUNNED') {
      const lateMs = Math.round(sinceHit * 1000);
      this.events.emit('parry_result', {
        defender: 'player',
        attacker: 'boss',
        attackType: 'NORMAL',
        outcome: 'LATE',
        deltaMs: lateMs,
        label: `LATE (+${lateMs}ms)`,
      });
      return false;
    }

    const started = this.player.startParry();
    if (!started) return false;

    const early =
      this.boss.state === 'WINDUP' &&
      this.boss.stateTimer > COMBAT_CONFIG.perfectParryWindow;
    this.bossAI.recordPlayerParry(early, this.simTime);
    return true;
  }

  playerParryRelease(): void {
    this.parryHeld = false;
    this.player.setHoldingBlock(false);
  }

  playerAttack(): boolean {
    if (this.gameOver) return false;
    const isCounter =
      this.player.consumePendingCounter() || this.boss.state === 'STUNNED';
    const type: AttackType = isCounter ? 'COUNTER' : 'QUICK';
    return this.player.startAttack(type) !== null;
  }

  playerDodge(): boolean {
    if (this.gameOver) return false;
    return this.player.startDodge();
  }

  forceBossAttack(
    type: AttackType,
    options?: { feintPlanned?: boolean; windup?: number; feintAt?: number },
  ): ActiveAttackInstance | null {
    return this.boss.startAttack(type, options);
  }

  reset(): void {
    this.loop.reset();
    this.player.reset();
    this.boss.reset();
    this.bossAI.reset();
    this.simTime = 0;
    this.lastFeintTime = -10;
    this.lastPlayerHitTime = -10;
    this.lastFeedback = '';
    this.parryHeld = false;
    this.gameOver = false;
    this.events.emit('duel_reset', {});
  }

  getDebugState(): DebugSnapshot {
    return {
      elapsedSec: this.loop.elapsed,
      simTimeSec: this.simTime,
      hitStopTimerMs: Math.round(this.loop.hitStopTimer * 1000),
      timeScale: Number(this.loop.timeScale.toFixed(2)),
      playerState: this.player.state,
      playerHp: Math.round(this.player.hp),
      playerPosture: Math.round(this.player.posture),
      playerParryCooldownMs: Math.round(this.player.parryCooldown * 1000),
      bossState: this.boss.state,
      bossHp: Math.round(this.boss.hp),
      bossPosture: Math.round(this.boss.posture),
      bossAttackType: this.boss.activeAttack?.spec.type ?? 'NONE',
      bossStateTimerMs: Math.round(this.boss.stateTimer * 1000),
      bossFeintChance: Number(this.bossAI.feintChance.toFixed(2)),
      bossEarlyParries: this.bossAI.earlyParryCount,
      lastFeedback: this.lastFeedback,
    };
  }

  private stepSimulation(dt: number): void {
    if (dt <= 0 || this.gameOver) return;
    this.simTime += dt;

    // Allow holding parry button to enter block only once idle & off cooldown
    if (this.parryHeld && this.player.state === 'IDLE' && this.player.parryCooldown === 0) {
      this.player.enterBlock();
    }

    const recentlyFeinted = this.simTime - this.lastFeintTime <= 0.65;
    const playerResult = this.player.update(dt, recentlyFeinted);
    const bossResult = this.boss.update(dt);

    if (bossResult.triggeredFeint) {
      this.lastFeintTime = this.simTime;
      // If player already whiffed earlier in the feint window, punish immediately
      if (this.player.state === 'PARRY_WHIFF') {
        this.bossAI.queuePunishStrike();
      }
    }

    if (playerResult.parryWhiffed && recentlyFeinted) {
      this.bossAI.queuePunishStrike();
    }

    // Resolve boss attack hitting player
    if (bossResult.enteredActive && !bossResult.enteredActive.hasHit) {
      this.resolveBossStrike(bossResult.enteredActive);
    } else if (
      this.boss.state === 'ACTIVE' &&
      this.boss.activeAttack &&
      !this.boss.activeAttack.hasHit
    ) {
      this.resolveBossStrike(this.boss.activeAttack);
    }

    // Resolve player attack hitting boss
    if (playerResult.enteredActive && !playerResult.enteredActive.hasHit) {
      this.resolvePlayerStrike(playerResult.enteredActive);
    } else if (
      this.player.state === 'ACTIVE' &&
      this.player.activeAttack &&
      !this.player.activeAttack.hasHit
    ) {
      this.resolvePlayerStrike(this.player.activeAttack);
    }

    if (this.autoAI && !this.gameOver) {
      this.bossAI.update(dt, this.simTime, this.boss, this.player);
    }
  }

  private resolveBossStrike(attack: ActiveAttackInstance): void {
    attack.hasHit = true;
    const spec = attack.spec;

    // 1. Dodge i-frames avoid everything (including RED)
    if (this.player.isInvulnerable) {
      const isRed = spec.type === 'RED';
      const outcome = isRed ? 'DODGE_PERFECT' : 'DODGE';
      const label = isRed ? 'DODGE — PERFECT' : 'DODGED';
      this.events.emit('parry_result', {
        defender: 'player',
        attacker: 'boss',
        attackType: spec.type,
        outcome,
        deltaMs: 0,
        label,
      });
      if (isRed) {
        this.loop.setTimeScale(
          COMBAT_CONFIG.dodgePerfectSlowMoScale,
          COMBAT_CONFIG.dodgePerfectSlowMoDuration,
        );
        this.events.emit('slow_mo', {
          timeScale: COMBAT_CONFIG.dodgePerfectSlowMoScale,
          duration: COMBAT_CONFIG.dodgePerfectSlowMoDuration,
        });
      }
      return;
    }

    // 2. RED glint is neither parriable nor blockable
    if (!spec.parriable) {
      if (this.player.state === 'PARRY_ACTIVE' || this.player.state === 'BLOCK') {
        this.events.emit('parry_result', {
          defender: 'player',
          attacker: 'boss',
          attackType: spec.type,
          outcome: 'UNPARRIABLE',
          deltaMs: 0,
          label: 'UNPARRIABLE — DODGE!',
        });
      }
      this.inflictHitOnPlayer(spec.type, spec.damage, spec.postureDamage, true);
      return;
    }

    // 3. Active parry catches NORMAL, BLUE, and HEAVY
    if (this.player.isParryActive) {
      const elapsedMs = Math.round(this.player.stateElapsed * 1000);
      const isPerfect = this.player.isPerfectParryActive;
      const isHeavy = spec.type === 'HEAVY';

      if (isPerfect) {
        this.player.resolveSuccessfulParry(true);
        this.player.reducePosture(25);
        this.boss.applyPostureDamage(spec.type === 'HEAVY' ? 75 : 32);

        this.loop.triggerHitStop(COMBAT_CONFIG.hitStopPerfectParry);
        this.loop.setTimeScale(COMBAT_CONFIG.slowMoScale, COMBAT_CONFIG.slowMoDuration);
        this.events.emit('hit_stop', {
          duration: COMBAT_CONFIG.hitStopPerfectParry,
          reason: 'PERFECT_PARRY',
        });
        this.events.emit('slow_mo', {
          timeScale: COMBAT_CONFIG.slowMoScale,
          duration: COMBAT_CONFIG.slowMoDuration,
        });
        this.events.emit('parry_result', {
          defender: 'player',
          attacker: 'boss',
          attackType: spec.type,
          outcome: 'PERFECT',
          deltaMs: -elapsedMs,
          label: `PERFECT (-${elapsedMs}ms)`,
        });
      } else {
        this.player.resolveSuccessfulParry(isHeavy);
        this.player.applyPostureDamage(10);
        this.boss.applyPostureDamage(spec.type === 'HEAVY' ? 60 : 18);
        this.events.emit('parry_result', {
          defender: 'player',
          attacker: 'boss',
          attackType: spec.type,
          outcome: 'PARRY',
          deltaMs: -elapsedMs,
          label: `PARRY (-${elapsedMs}ms)`,
        });
      }

      if (isHeavy) {
        this.boss.enterStun(COMBAT_CONFIG.heavyStunDuration, 'HEAVY_PARRIED');
      }
      return;
    }

    // 4. Holding block
    if (this.player.state === 'BLOCK') {
      if (!spec.blockable) {
        this.events.emit('parry_result', {
          defender: 'player',
          attacker: 'boss',
          attackType: spec.type,
          outcome: 'GUARD_BREAK',
          deltaMs: 0,
          label: 'GUARD BROKEN!',
        });
        this.inflictHitOnPlayer(spec.type, spec.damage, spec.postureDamage, true);
        return;
      }

      const broken = this.player.applyPostureDamage(spec.postureDamage);
      this.events.emit('parry_result', {
        defender: 'player',
        attacker: 'boss',
        attackType: spec.type,
        outcome: broken ? 'GUARD_BREAK' : 'BLOCK',
        deltaMs: 0,
        label: broken ? 'POSTURE BROKEN!' : 'BLOCKED',
      });
      this.events.emit('hit_landed', {
        attacker: 'boss',
        defender: 'player',
        attackType: spec.type,
        damage: 0,
        postureDamage: spec.postureDamage,
        isCounter: false,
        blocked: true,
        guardBreak: broken,
      });
      if (broken) {
        this.player.enterStun(COMBAT_CONFIG.guardBreakStunDuration, 'GUARD_BREAK');
      }
      return;
    }

    // 5. Clean hit
    this.inflictHitOnPlayer(spec.type, spec.damage, spec.postureDamage, false);
  }

  private inflictHitOnPlayer(
    attackType: AttackType,
    damage: number,
    postureDamage: number,
    guardBreak: boolean,
  ): void {
    this.lastPlayerHitTime = this.simTime;
    const dealt = this.player.applyDamage(damage);
    this.player.applyPostureDamage(postureDamage * 0.5);
    this.events.emit('hit_landed', {
      attacker: 'boss',
      defender: 'player',
      attackType,
      damage: dealt,
      postureDamage,
      isCounter: false,
      blocked: false,
      guardBreak,
    });
    this.player.enterStun(
      guardBreak ? COMBAT_CONFIG.guardBreakStunDuration : COMBAT_CONFIG.hitStunDuration,
      guardBreak ? 'GUARD_BREAK' : 'HIT',
    );
    if (this.player.isDefeated) {
      this.gameOver = true;
      this.events.emit('fighter_defeated', { loser: 'player', winner: 'boss' });
    }
  }

  private resolvePlayerStrike(attack: ActiveAttackInstance): void {
    attack.hasHit = true;
    const isCounter = attack.spec.type === 'COUNTER';
    const dealt = this.boss.applyDamage(attack.spec.damage);
    const broken = this.boss.applyPostureDamage(attack.spec.postureDamage);

    if (isCounter) {
      this.loop.triggerHitStop(0.06);
      this.events.emit('hit_stop', { duration: 0.06, reason: 'COUNTER' });
    }

    this.events.emit('hit_landed', {
      attacker: 'player',
      defender: 'boss',
      attackType: attack.spec.type,
      damage: dealt,
      postureDamage: attack.spec.postureDamage,
      isCounter,
      blocked: false,
      guardBreak: broken,
    });

    if (broken && this.boss.state !== 'STUNNED') {
      this.boss.enterStun(1.4, 'POSTURE_BREAK');
    }

    if (this.boss.isDefeated) {
      this.gameOver = true;
      this.events.emit('fighter_defeated', { loser: 'boss', winner: 'player' });
    }
  }
}
