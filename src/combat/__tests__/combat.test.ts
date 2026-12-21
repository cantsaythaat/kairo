import { describe, expect, it } from 'vitest';
import { COMBAT_CONFIG } from '../CombatConfig';
import { CombatEngine } from '../CombatEngine';
import type { ParryResultEvent } from '../CombatEvents';

function advance(engine: CombatEngine, totalSec: number, stepSec = 0.01): void {
  let remaining = totalSec;
  while (remaining > 1e-9) {
    const dt = Math.min(stepSec, remaining);
    engine.step(dt);
    remaining -= dt;
  }
}

describe('Combat core (Tsushima x Deadlock)', () => {
  it('triggers hitStop (90ms), timeScale (0.25), and COUNTER_WINDOW on Perfect Parry (last 110ms)', () => {
    const engine = new CombatEngine({ autoAI: false });
    const parryResults: ParryResultEvent[] = [];
    engine.events.on('parry_result', (ev) => parryResults.push(ev));

    engine.forceBossAttack('NORMAL');
    const windup = COMBAT_CONFIG.attacks.NORMAL.windup;

    // Advance until 50ms before contact (inside 110ms perfect window)
    advance(engine, windup - 0.05);
    expect(engine.playerParryPress()).toBe(true);
    expect(engine.player.state).toBe('PARRY_ACTIVE');

    // Cross into ACTIVE hit frame (exact contact)
    advance(engine, 0.05);

    expect(engine.loop.hitStopTimer).toBeCloseTo(COMBAT_CONFIG.hitStopPerfectParry, 3);
    expect(engine.loop.hitStopTimer).toBeCloseTo(0.09, 3);
    expect(engine.loop.timeScale).toBeCloseTo(0.25, 3);
    expect(engine.player.state).toBe('COUNTER_WINDOW');
    expect(engine.player.parryCooldown).toBe(0);
    expect(parryResults.at(-1)?.outcome).toBe('PERFECT');
    expect(parryResults.at(-1)?.label).toMatch(/^PERFECT \(-\d+ms\)$/);
  });

  it('gives normal PARRY (not PERFECT) when pressed earlier than 110ms but inside 180ms window', () => {
    const engine = new CombatEngine({ autoAI: false });
    const parryResults: ParryResultEvent[] = [];
    engine.events.on('parry_result', (ev) => parryResults.push(ev));

    engine.forceBossAttack('NORMAL');
    const windup = COMBAT_CONFIG.attacks.NORMAL.windup;

    // Press 150ms before contact (outside 110ms perfect, inside 180ms parry)
    advance(engine, windup - 0.15);
    expect(engine.playerParryPress()).toBe(true);
    advance(engine, 0.16);

    expect(engine.loop.hitStopTimer).toBe(0);
    expect(engine.loop.timeScale).toBe(1);
    expect(parryResults.at(-1)?.outcome).toBe('PARRY');
    expect(engine.player.parryCooldown).toBe(0);
  });

  it('applies Whiff Penalty: PARRY_WHIFF (420ms) and 1500ms parry cooldown locking repeat parry, block, and dodge', () => {
    const engine = new CombatEngine({ autoAI: false });
    expect(engine.playerParryPress()).toBe(true);
    expect(engine.player.state).toBe('PARRY_ACTIVE');

    // Holding button must not bypass whiff penalty
    advance(engine, COMBAT_CONFIG.parryWindow + 0.005);

    expect(engine.player.state).toBe('PARRY_WHIFF');
    expect(engine.player.parryCooldown).toBeCloseTo(1.5, 2);
    expect(engine.player.stateDuration).toBeCloseTo(0.42, 3);

    // Locked out of parry, dodge, and block during PARRY_WHIFF
    expect(engine.playerParryPress()).toBe(false);
    expect(engine.playerDodge()).toBe(false);
    expect(engine.player.state).toBe('PARRY_WHIFF');

    // After 420ms whiff ends, state returns to IDLE but cooldown (~1.08s) still locks parry & block
    advance(engine, 0.42);
    expect(engine.player.state).toBe('IDLE');
    expect(engine.player.parryCooldown).toBeGreaterThan(1.0);
    expect(engine.playerParryPress()).toBe(false);

    // Once remaining cooldown drains to 0, parry is available again
    advance(engine, 1.1);
    expect(engine.player.parryCooldown).toBe(0);
    expect(engine.playerParryPress()).toBe(true);
    expect(engine.player.state).toBe('PARRY_ACTIVE');
  });

  it('catches BLUE glint attack cleanly with parry and punishes unparried hits with stun', () => {
    // Part A: unparried BLUE deals damage and stuns
    const engineHit = new CombatEngine({ autoAI: false });
    const startHp = engineHit.player.hp;
    engineHit.forceBossAttack('BLUE');
    advance(engineHit, COMBAT_CONFIG.attacks.BLUE.windup + 0.02);

    expect(engineHit.player.hp).toBeLessThan(startHp);
    expect(engineHit.player.state).toBe('STUNNED');

    // Part B: parry succeeds
    const engineParry = new CombatEngine({ autoAI: false });
    const parryStartHp = engineParry.player.hp;
    engineParry.forceBossAttack('BLUE');
    advance(engineParry, COMBAT_CONFIG.attacks.BLUE.windup - 0.04);
    expect(engineParry.playerParryPress()).toBe(true);
    advance(engineParry, 0.05);

    expect(engineParry.player.hp).toBe(parryStartHp);
    expect(engineParry.player.state).toBe('COUNTER_WINDOW');
  });

  it('never enters BLOCK when holding parry across whiff or after a successful parry', () => {
    // Case 1: hold parry with no hit -> PARRY_WHIFF -> IDLE (never BLOCK)
    const whiffEngine = new CombatEngine({ autoAI: false });
    expect(whiffEngine.playerParryPress()).toBe(true);
    advance(whiffEngine, COMBAT_CONFIG.parryWindow + 0.01);
    expect(whiffEngine.player.state).toBe('PARRY_WHIFF');
    advance(whiffEngine, COMBAT_CONFIG.parryWhiffDuration + 0.02);
    expect(whiffEngine.player.state).toBe('IDLE');
    advance(whiffEngine, COMBAT_CONFIG.parryCooldown + 0.1);
    expect(whiffEngine.player.state).toBe('IDLE');

    // Case 2: normal (non-perfect) parry without releasing -> IDLE (never BLOCK)
    const parryEngine = new CombatEngine({ autoAI: false });
    parryEngine.forceBossAttack('NORMAL');
    advance(parryEngine, COMBAT_CONFIG.attacks.NORMAL.windup - 0.15);
    expect(parryEngine.playerParryPress()).toBe(true);
    advance(parryEngine, 0.16);
    expect(parryEngine.player.state).toBe('IDLE');
  });

  it('ignores Counter in neutral IDLE, but triggers COUNTER damage in COUNTER_WINDOW and vs STUNNED boss', () => {
    // Neutral IDLE: ignored
    const neutralEngine = new CombatEngine({ autoAI: false });
    const bossHp0 = neutralEngine.boss.hp;
    expect(neutralEngine.playerAttack()).toBe(false);
    expect(neutralEngine.player.state).toBe('IDLE');
    advance(neutralEngine, 0.3);
    expect(neutralEngine.boss.hp).toBe(bossHp0);

    // Inside COUNTER_WINDOW after Perfect Parry: deals COUNTER damage
    const counterEngine = new CombatEngine({ autoAI: false });
    counterEngine.forceBossAttack('NORMAL');
    advance(counterEngine, COMBAT_CONFIG.attacks.NORMAL.windup - 0.04);
    expect(counterEngine.playerParryPress()).toBe(true);
    advance(counterEngine, 0.04); // exact contact -> hitStop + COUNTER_WINDOW
    expect(counterEngine.player.state).toBe('COUNTER_WINDOW');
    advance(counterEngine, 0.12); // clear hitStop
    expect(counterEngine.playerAttack()).toBe(true);
    advance(counterEngine, 0.3);
    expect(counterEngine.boss.hp).toBe(bossHp0 - COMBAT_CONFIG.attacks.COUNTER.damage);

    // Against STUNNED boss even when player is IDLE: deals COUNTER damage
    const stunEngine = new CombatEngine({ autoAI: false });
    stunEngine.boss.enterStun(1.2, 'HEAVY_PARRIED');
    expect(stunEngine.player.state).toBe('IDLE');
    expect(stunEngine.playerAttack()).toBe(true);
    advance(stunEngine, 0.25);
    expect(stunEngine.boss.hp).toBe(bossHp0 - COMBAT_CONFIG.attacks.COUNTER.damage);
  });

  it('makes RED glint unparriable and completely dodgeable within 220ms i-frames', () => {
    // Unparriable: hit lands
    const hp0 = new CombatEngine({ autoAI: false }).player.hp;
    const parryEngine = new CombatEngine({ autoAI: false });
    parryEngine.forceBossAttack('RED');
    advance(parryEngine, COMBAT_CONFIG.attacks.RED.windup - 0.05);
    expect(parryEngine.playerParryPress()).toBe(true);
    advance(parryEngine, 0.07);
    expect(parryEngine.player.hp).toBeLessThan(hp0);

    // Dodge within 220ms i-frames avoids all damage and triggers slow-mo
    const dodgeEngine = new CombatEngine({ autoAI: false });
    dodgeEngine.forceBossAttack('RED');
    advance(dodgeEngine, COMBAT_CONFIG.attacks.RED.windup - 0.08);
    expect(dodgeEngine.playerDodge()).toBe(true);
    expect(dodgeEngine.player.isInvulnerable).toBe(true);
    advance(dodgeEngine, 0.1);
    expect(dodgeEngine.player.hp).toBe(hp0);
    expect(dodgeEngine.loop.timeScale).toBeLessThan(1);
  });

  it('cancels damage on FEINT_CANCEL and baits early parry into PARRY_WHIFF', () => {
    const engine = new CombatEngine({ autoAI: false });
    const hp0 = engine.player.hp;
    let feintEmitted = false;
    let baitedWhiff = false;
    engine.events.on('attack_feint', () => {
      feintEmitted = true;
    });
    engine.events.on('parry_whiff', (ev) => {
      if (ev.baited) baitedWhiff = true;
    });

    engine.forceBossAttack('HEAVY', { feintPlanned: true });
    // Player panics and parries early (320ms into 680ms windup; feint hits at 420ms)
    advance(engine, 0.32);
    expect(engine.playerParryPress()).toBe(true);

    // Pass feint mark (0.42s) and parry window end (0.32 + 0.18 = 0.50s)
    advance(engine, 0.2);

    expect(feintEmitted).toBe(true);
    expect(engine.player.hp).toBe(hp0);
    expect(engine.player.state).toBe('PARRY_WHIFF');
    expect(baitedWhiff).toBe(true);
    expect(engine.player.parryCooldown).toBeGreaterThan(1.3);

    // Advance past original 680ms heavy impact point -> still no heavy damage
    advance(engine, 0.25);
    expect(engine.player.hp).toBe(hp0);
  });

  it('stuns boss for 1800ms when a non-feinted HEAVY attack is parried', () => {
    const engine = new CombatEngine({ autoAI: false });
    engine.forceBossAttack('HEAVY', { feintPlanned: false });
    advance(engine, COMBAT_CONFIG.heavyWindup - 0.05);
    expect(engine.playerParryPress()).toBe(true);
    advance(engine, 0.06);

    expect(engine.boss.state).toBe('STUNNED');
    expect(engine.boss.stateDuration).toBeCloseTo(1.8, 3);
    expect(engine.boss.stateTimer).toBeCloseTo(1.8, 2);

    // Player can land a crushing counterattack while boss is stunned
    const bossHpBefore = engine.boss.hp;
    // Clear hitstop + advance a tick so combat runs again
    advance(engine, 0.15);
    expect(engine.playerAttack()).toBe(true);
    advance(engine, 0.25);
    expect(engine.boss.hp).toBeLessThan(bossHpBefore);
    expect(bossHpBefore - engine.boss.hp).toBeGreaterThanOrEqual(COMBAT_CONFIG.attacks.COUNTER.damage);
  });

  it('freezes attack timers and cooldown timers while hitStopTimer is active', () => {
    const engine = new CombatEngine({ autoAI: false });
    engine.forceBossAttack('NORMAL');
    advance(engine, COMBAT_CONFIG.attacks.NORMAL.windup - 0.04);
    engine.playerParryPress();
    advance(engine, 0.04); // exact contact triggers 90ms hit-stop

    const hitStopStart = engine.loop.hitStopTimer;
    const bossTimerStart = engine.boss.stateTimer;
    const playerTimerStart = engine.player.stateTimer;
    expect(hitStopStart).toBeGreaterThan(0.08);

    // Also test a manual cooldown value doesn't tick down during hit-stop
    engine.player.setParryCooldownForTest(1.2);
    const cdBefore = engine.player.parryCooldown;

    // Step 0.05s inside hit-stop -> combat timers MUST stay frozen
    engine.step(0.05);
    expect(engine.loop.hitStopTimer).toBeCloseTo(hitStopStart - 0.05, 3);
    expect(engine.boss.stateTimer).toBe(bossTimerStart);
    expect(engine.player.stateTimer).toBe(playerTimerStart);
    expect(engine.player.parryCooldown).toBe(cdBefore);

    // Finish hit-stop and step once more -> now timers tick scaled by timeScale (0.25)
    engine.step(0.05);
    expect(engine.loop.hitStopTimer).toBe(0);
    expect(engine.player.parryCooldown).toBe(cdBefore);

    engine.step(0.04);
    expect(engine.player.parryCooldown).toBeCloseTo(cdBefore - 0.04 * 0.25, 3);
  });

  it('scales BossAI feint probability from 35% baseline up to 65% when player spams early parries', () => {
    const engine = new CombatEngine({ autoAI: false });
    expect(engine.bossAI.feintChance).toBeCloseTo(0.35, 2);

    for (let i = 0; i < 8; i++) {
      engine.bossAI.recordPlayerParry(true, i * 0.5);
    }
    expect(engine.bossAI.feintChance).toBeCloseTo(0.65, 2);
  });

  it('clamps huge raw dt spikes to max 0.05s in GameLoop', () => {
    const engine = new CombatEngine({ autoAI: false });
    engine.forceBossAttack('HEAVY', { feintPlanned: false });
    const startTimer = engine.boss.stateTimer;
    engine.step(1.0); // huge tab-switch spike
    expect(startTimer - engine.boss.stateTimer).toBeCloseTo(0.05, 4);
  });
});
