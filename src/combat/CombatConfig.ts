export type AttackType = 'NORMAL' | 'BLUE' | 'RED' | 'HEAVY' | 'QUICK' | 'COUNTER';

export interface AttackSpec {
  readonly type: AttackType;
  readonly windup: number;
  readonly active: number;
  readonly recovery: number;
  readonly damage: number;
  readonly postureDamage: number;
  readonly blockable: boolean;
  readonly parriable: boolean;
  readonly feintAt?: number;
}

export const COMBAT_CONFIG = {
  maxDt: 0.05,

  // Fighter vitals
  playerMaxHp: 100,
  playerMaxPosture: 100,
  bossMaxHp: 320,
  bossMaxPosture: 120,
  postureRegenPerSec: 12,
  postureRegenDelay: 1.0,

  // Parry & Whiff penalty (Deadlock x Tsushima)
  parryWindow: 0.18,
  perfectParryWindow: 0.11,
  lateParryWindow: 0.09,
  parryWhiffDuration: 0.42,
  parryCooldown: 1.5,

  // Dodge
  dodgeDuration: 0.34,
  dodgeIFrames: 0.22,
  dodgePerfectSlowMoScale: 0.4,
  dodgePerfectSlowMoDuration: 0.32,

  // Hit-stop & slow-mo (Perfect Parry)
  hitStopPerfectParry: 0.09,
  slowMoScale: 0.25,
  slowMoDuration: 0.45,
  counterWindowDuration: 0.9,

  // Stun & feint timings
  heavyWindup: 0.68,
  heavyFeintAt: 0.42,
  feintCancelDuration: 0.14,
  heavyStunDuration: 1.8,
  guardBreakStunDuration: 0.85,
  hitStunDuration: 0.22,

  // Boss AI adaptive feint & patterns
  baseFeintChance: 0.35,
  maxFeintChance: 0.65,
  earlyParryWindowMemorySec: 10,
  blueComboGaps: [0.3, 0.52] as readonly number[],
  mixedComboGap: 0.34,
  neutralPauseMin: 0.65,
  neutralPauseMax: 1.05,
  phase2HpRatio: 0.5,
  phase2PauseMultiplier: 0.78,

  // Attacks
  attacks: {
    NORMAL: {
      type: 'NORMAL',
      windup: 0.48,
      active: 0.09,
      recovery: 0.38,
      damage: 18,
      postureDamage: 28,
      blockable: true,
      parriable: true,
    },
    BLUE: {
      type: 'BLUE',
      windup: 0.44,
      active: 0.09,
      recovery: 0.26,
      damage: 24,
      postureDamage: 52,
      blockable: false,
      parriable: true,
    },
    RED: {
      type: 'RED',
      windup: 0.62,
      active: 0.1,
      recovery: 0.48,
      damage: 34,
      postureDamage: 70,
      blockable: false,
      parriable: false,
    },
    HEAVY: {
      type: 'HEAVY',
      windup: 0.68,
      active: 0.12,
      recovery: 0.56,
      damage: 42,
      postureDamage: 90,
      blockable: false,
      parriable: true,
      feintAt: 0.42,
    },
    QUICK: {
      type: 'QUICK',
      windup: 0.12,
      active: 0.08,
      recovery: 0.24,
      damage: 22,
      postureDamage: 20,
      blockable: true,
      parriable: true,
    },
    COUNTER: {
      type: 'COUNTER',
      windup: 0.05,
      active: 0.09,
      recovery: 0.22,
      damage: 55,
      postureDamage: 45,
      blockable: true,
      parriable: true,
    },
  } satisfies Record<AttackType, AttackSpec>,
} as const;
