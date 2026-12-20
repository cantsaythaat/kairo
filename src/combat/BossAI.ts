import { COMBAT_CONFIG, type AttackType } from './CombatConfig';
import type { FighterFSM } from './FighterFSM';

interface QueuedStep {
  attackType: AttackType;
  delay: number;
  feintPlanned?: boolean;
}

export class BossAI {
  private rng: () => number;
  private queue: QueuedStep[] = [];
  private waitTimer = 0.75;
  private recentParries: Array<{ time: number; early: boolean }> = [];
  private lastPattern = '';
  private punishQueued = false;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
  }

  get feintChance(): number {
    const total = this.recentParries.length;
    if (total === 0) return COMBAT_CONFIG.baseFeintChance;
    const earlyCount = this.recentParries.filter((p) => p.early).length;
    const earlyRatio = earlyCount / total;
    const spamFactor = Math.min(1, total / 6);
    const adaptiveBoost = Math.min(1, earlyRatio * 0.75 + spamFactor * 0.35);
    return (
      COMBAT_CONFIG.baseFeintChance +
      (COMBAT_CONFIG.maxFeintChance - COMBAT_CONFIG.baseFeintChance) * adaptiveBoost
    );
  }

  get earlyParryCount(): number {
    return this.recentParries.filter((p) => p.early).length;
  }

  get queuedSteps(): number {
    return this.queue.length;
  }

  reset(): void {
    this.queue = [];
    this.waitTimer = 0.7;
    this.recentParries = [];
    this.lastPattern = '';
    this.punishQueued = false;
  }

  recordPlayerParry(early: boolean, nowSec: number): void {
    this.recentParries.push({ time: nowSec, early });
    this.pruneHistory(nowSec);
  }

  queuePunishStrike(): void {
    if (this.punishQueued) return;
    this.punishQueued = true;
    this.queue = [{ attackType: 'NORMAL', delay: 0.02, feintPlanned: false }];
    this.waitTimer = 0.02;
  }

  update(dt: number, nowSec: number, boss: FighterFSM, player: FighterFSM): void {
    this.pruneHistory(nowSec);

    if (boss.isDefeated || player.isDefeated) return;
    if (boss.state !== 'IDLE') {
      // If boss was stunned during a combo, clear stale follow-ups
      if (boss.state === 'STUNNED') {
        this.queue = [];
        this.punishQueued = false;
      }
      return;
    }

    if (this.waitTimer > 0) {
      this.waitTimer = Math.max(0, this.waitTimer - dt);
      return;
    }

    // Immediate punish if player whiffed after feint
    if (player.state === 'PARRY_WHIFF' && !this.punishQueued && this.queue.length === 0) {
      this.queuePunishStrike();
    }

    if (this.queue.length === 0) {
      this.enqueueNextPattern(boss);
    }

    const next = this.queue.shift();
    if (!next) return;

    this.punishQueued = false;
    boss.startAttack(next.attackType, { feintPlanned: next.feintPlanned });

    if (this.queue.length > 0) {
      this.waitTimer = this.queue[0].delay;
    } else {
      const hpRatio = boss.hp / boss.maxHp;
      const pauseBase =
        COMBAT_CONFIG.neutralPauseMin +
        this.rng() * (COMBAT_CONFIG.neutralPauseMax - COMBAT_CONFIG.neutralPauseMin);
      this.waitTimer =
        hpRatio <= COMBAT_CONFIG.phase2HpRatio
          ? pauseBase * COMBAT_CONFIG.phase2PauseMultiplier
          : pauseBase;
    }
  }

  private enqueueNextPattern(boss: FighterFSM): void {
    const patterns = [
      'single_normal',
      'blue_combo_2',
      'blue_combo_3',
      'red_unparriable',
      'heavy_melee',
      'mixed_pressure',
    ];
    const hpRatio = boss.hp / boss.maxHp;
    const weights =
      hpRatio <= COMBAT_CONFIG.phase2HpRatio
        ? [0.1, 0.16, 0.22, 0.16, 0.24, 0.12]
        : [0.22, 0.18, 0.14, 0.14, 0.2, 0.12];

    let chosen = 'heavy_melee';
    for (let attempt = 0; attempt < 3; attempt++) {
      const roll = this.rng();
      let acc = 0;
      for (let i = 0; i < patterns.length; i++) {
        acc += weights[i];
        if (roll <= acc) {
          chosen = patterns[i];
          break;
        }
      }
      if (chosen !== this.lastPattern) break;
    }
    this.lastPattern = chosen;

    switch (chosen) {
      case 'single_normal':
        this.queue.push({ attackType: 'NORMAL', delay: 0 });
        break;
      case 'blue_combo_2':
        this.queue.push(
          { attackType: 'BLUE', delay: 0 },
          { attackType: 'BLUE', delay: COMBAT_CONFIG.blueComboGaps[0] },
        );
        break;
      case 'blue_combo_3':
        this.queue.push(
          { attackType: 'BLUE', delay: 0 },
          { attackType: 'BLUE', delay: COMBAT_CONFIG.blueComboGaps[0] },
          { attackType: 'BLUE', delay: COMBAT_CONFIG.blueComboGaps[1] },
        );
        break;
      case 'red_unparriable':
        this.queue.push({ attackType: 'RED', delay: 0 });
        break;
      case 'heavy_melee':
        this.queue.push({
          attackType: 'HEAVY',
          delay: 0,
          feintPlanned: this.rng() < this.feintChance,
        });
        break;
      case 'mixed_pressure':
      default:
        this.queue.push(
          { attackType: 'NORMAL', delay: 0 },
          { attackType: 'BLUE', delay: COMBAT_CONFIG.mixedComboGap },
        );
        break;
    }
  }

  private pruneHistory(nowSec: number): void {
    const cutoff = nowSec - COMBAT_CONFIG.earlyParryWindowMemorySec;
    while (this.recentParries.length > 0 && this.recentParries[0].time < cutoff) {
      this.recentParries.shift();
    }
  }
}
