import type { AttackType } from '../combat/CombatConfig';
import type { CombatEventBus } from '../combat/CombatEvents';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windStarted = false;
  private noiseBuffer: AudioBuffer | null = null;
  private activeChargeNodes: { stop: () => void } | null = null;
  private unsubscribers: Array<() => void> = [];

  unlock(): void {
    if (!this.ctx) {
      const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      this.ctx = new AudioCtor();

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.ratio.value = 6;
      compressor.connect(this.ctx.destination);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.72;
      this.masterGain.connect(compressor);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 2.5);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    if (!this.windStarted) {
      this.startAmbientWind();
      this.windStarted = true;
    }
  }

  bind(events: CombatEventBus): void {
    this.unbind();
    this.unsubscribers = [
      events.on('attack_telegraph', (ev) => {
        if (ev.attacker === 'boss') {
          this.playTelegraph(ev.attackType, ev.windupDuration);
        }
      }),
      events.on('attack_feint', () => {
        this.stopHeavyCharge();
        this.playFeint();
      }),
      events.on('attack_active', (ev) => {
        if (ev.attacker === 'boss') this.stopHeavyCharge();
        this.playSwingWhoosh(ev.attackType === 'COUNTER' ? 1.35 : ev.attackType === 'HEAVY' ? 0.75 : 1.0);
      }),
      events.on('parry_result', (ev) => {
        switch (ev.outcome) {
          case 'PERFECT':
            this.stopHeavyCharge();
            this.playPerfectParry();
            break;
          case 'PARRY':
            this.stopHeavyCharge();
            this.playNormalParry();
            break;
          case 'BLOCK':
            this.playBlock();
            break;
          case 'GUARD_BREAK':
          case 'UNPARRIABLE':
            this.playGuardBreak();
            break;
          case 'DODGE_PERFECT':
            this.playPerfectDodge();
            break;
          default:
            break;
        }
      }),
      events.on('parry_whiff', (ev) => {
        this.playWhiff(ev.baited);
      }),
      events.on('dodge_start', () => {
        this.playSwingWhoosh(1.45, 0.14);
      }),
      events.on('hit_landed', (ev) => {
        if (ev.blocked) return;
        this.playHitImpact(ev.isCounter, ev.defender === 'player');
      }),
      events.on('stun_start', (ev) => {
        if (ev.fighter === 'boss' && ev.reason === 'HEAVY_PARRIED') {
          this.stopHeavyCharge();
          this.playHeavyStunBell();
        }
      }),
      events.on('fighter_defeated', (ev) => {
        this.stopHeavyCharge();
        this.playGong(ev.winner === 'player' ? 110 : 72);
      }),
      events.on('duel_reset', () => {
        this.stopHeavyCharge();
      }),
    ];
  }

  unbind(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    this.stopHeavyCharge();
  }

  dispose(): void {
    this.unbind();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
      this.windStarted = false;
    }
  }

  private getReadyCtx(): { ctx: AudioContext; out: GainNode } | null {
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return null;
    return { ctx: this.ctx, out: this.masterGain };
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.08 * white) / 1.08;
      data[i] = white * 0.55 + last * 0.9;
    }
    return buffer;
  }

  private startAmbientWind(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const ctx = this.ctx;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 260;
    filter.Q.value = 2.2;

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.13;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 140;
    lfo.connect(lfoGain).connect(filter.frequency);

    const windGain = ctx.createGain();
    windGain.gain.value = 0.055;

    const volLfo = ctx.createOscillator();
    volLfo.type = 'sine';
    volLfo.frequency.value = 0.07;
    const volGain = ctx.createGain();
    volGain.gain.value = 0.025;
    volLfo.connect(volGain).connect(windGain.gain);

    src.connect(filter).connect(windGain).connect(this.masterGain);
    src.start();
    lfo.start();
    volLfo.start();
  }

  private playPerfectParry(): void {
    const ready = this.getReadyCtx();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // 1. Inharmonic FM steel ring (authentic katana clang)
    const carrier = ctx.createOscillator();
    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(1690, now);
    carrier.frequency.exponentialRampToValueAtTime(1580, now + 0.95);

    const mod = ctx.createOscillator();
    mod.type = 'sine';
    mod.frequency.setValueAtTime(1690 * 1.414, now);
    const modGain = ctx.createGain();
    modGain.gain.setValueAtTime(2400, now);
    modGain.gain.exponentialRampToValueAtTime(45, now + 0.45);
    mod.connect(modGain).connect(carrier.frequency);

    const ringGain = ctx.createGain();
    ringGain.gain.setValueAtTime(0.001, now);
    ringGain.gain.linearRampToValueAtTime(0.5, now + 0.004);
    ringGain.gain.exponentialRampToValueAtTime(0.001, now + 1.15);

    carrier.connect(ringGain).connect(out);
    carrier.start(now);
    mod.start(now);
    carrier.stop(now + 1.2);
    mod.stop(now + 1.2);

    // 2. High resonant metallic overtones (shimmering tail)
    for (const [freq, amp, dur] of [
      [2740, 0.22, 0.9],
      [4120, 0.14, 0.55],
      [1180, 0.16, 1.3],
    ]) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(amp, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(g).connect(out);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    // 3. Sharp bandpass noise burst (steel spark scrape)
    if (this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(4200, now);
      bp.Q.value = 3.2;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.55, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      n.connect(bp).connect(ng).connect(out);
      n.start(now);
      n.stop(now + 0.1);
    }

    // 4. Tactile sub-thump
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(145, now);
    sub.frequency.exponentialRampToValueAtTime(42, now + 0.18);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.45, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    sub.connect(sg).connect(out);
    sub.start(now);
    sub.stop(now + 0.24);
  }

  private playNormalParry(): void {
    const ready = this.getReadyCtx();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const c = ctx.createOscillator();
    c.type = 'sine';
    c.frequency.setValueAtTime(1120, now);
    const m = ctx.createOscillator();
    m.type = 'sine';
    m.frequency.setValueAtTime(1120 * 1.53, now);
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(1100, now);
    mg.gain.exponentialRampToValueAtTime(20, now + 0.2);
    m.connect(mg).connect(c.frequency);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    c.connect(g).connect(out);
    c.start(now);
    m.start(now);
    c.stop(now + 0.38);
    m.stop(now + 0.38);

    if (this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2900, now);
      bp.Q.value = 2.6;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.32, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      n.connect(bp).connect(ng).connect(out);
      n.start(now);
      n.stop(now + 0.08);
    }
  }

  private playBlock(): void {
    const ready = this.getReadyCtx();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(120, now + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(g).connect(out);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  private playWhiff(baited: boolean): void {
    const ready = this.getReadyCtx();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Deep muted sub-bass drop
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(baited ? 115 : 92, now);
    sub.frequency.exponentialRampToValueAtTime(31, now + (baited ? 0.36 : 0.24));
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(baited ? 0.5 : 0.36, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    sub.connect(sg).connect(out);
    sub.start(now);
    sub.stop(now + 0.4);

    // "Broken" dissonant metallic clack
    for (const freq of baited ? [580, 643, 912] : [610, 678]) {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.62, now + 0.12);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1400;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.11, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(lp).connect(g).connect(out);
      osc.start(now);
      osc.stop(now + 0.15);
    }
  }

  private playGuardBreak(): void {
    this.playWhiff(true);
    const ready = this.getReadyCtx();
    if (!ready || !this.noiseBuffer) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, now);
    lp.frequency.exponentialRampToValueAtTime(220, now + 0.28);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.42, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    n.connect(lp).connect(g).connect(out);
    n.start(now);
    n.stop(now + 0.32);
  }

  private playTelegraph(type: AttackType, windupDuration: number): void {
    const ready = this.getReadyCtx();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    if (type === 'NORMAL') {
      this.playSwingWhoosh(1.6, 0.08);
      return;
    }

    if (type === 'BLUE') {
      // Sharp koto/bell harmonic chime
      for (const [freq, delay, amp] of [
        [1046.5, 0, 0.18],
        [1568, 0.025, 0.14],
        [2093, 0.045, 0.1],
      ]) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + delay);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now + delay);
        g.gain.linearRampToValueAtTime(amp, now + delay + 0.006);
        g.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.36);
        osc.connect(g).connect(out);
        osc.start(now + delay);
        osc.stop(now + delay + 0.38);
      }
      return;
    }

    if (type === 'RED') {
      // Low taiko boom + ominous horn
      const taiko = ctx.createOscillator();
      taiko.type = 'sine';
      taiko.frequency.setValueAtTime(84, now);
      taiko.frequency.exponentialRampToValueAtTime(36, now + 0.42);
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.55, now);
      tg.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
      taiko.connect(tg).connect(out);
      taiko.start(now);
      taiko.stop(now + 0.48);

      const horn = ctx.createOscillator();
      horn.type = 'sawtooth';
      horn.frequency.setValueAtTime(112, now);
      horn.frequency.linearRampToValueAtTime(98, now + 0.45);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(420, now);
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(0.001, now);
      hg.gain.linearRampToValueAtTime(0.19, now + 0.06);
      hg.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      horn.connect(lp).connect(hg).connect(out);
      horn.start(now);
      horn.stop(now + 0.5);
      return;
    }

    if (type === 'HEAVY') {
      // Rising Deadlock-style charge synth (stoppable on feint/parry)
      this.stopHeavyCharge();
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.exponentialRampToValueAtTime(560, now + windupDuration);

      const sub = ctx.createOscillator();
      sub.type = 'triangle';
      sub.frequency.setValueAtTime(75, now);
      sub.frequency.exponentialRampToValueAtTime(220, now + windupDuration);

      const bp = ctx.createBiquadFilter();
      bp.type = 'lowpass';
      bp.frequency.setValueAtTime(480, now);
      bp.frequency.exponentialRampToValueAtTime(2200, now + windupDuration);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.24, now + windupDuration * 0.85);
      g.gain.exponentialRampToValueAtTime(0.001, now + windupDuration + 0.06);

      osc.connect(bp);
      sub.connect(bp);
      bp.connect(g).connect(out);
      osc.start(now);
      sub.start(now);
      osc.stop(now + windupDuration + 0.08);
      sub.stop(now + windupDuration + 0.08);

      this.activeChargeNodes = {
        stop: () => {
          try {
            const t = ctx.currentTime;
            g.gain.cancelScheduledValues(t);
            g.gain.setTargetAtTime(0.0001, t, 0.015);
            osc.stop(t + 0.06);
            sub.stop(t + 0.06);
          } catch {
            // Already stopped
          }
        },
      };
    }
  }

  private stopHeavyCharge(): void {
    if (this.activeChargeNodes) {
      this.activeChargeNodes.stop();
      this.activeChargeNodes = null;
    }
  }

  private playFeint(): void {
    const ready = this.getReadyCtx();
    if (!ready || !this.noiseBuffer) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Sharp air exhale / pull-back whistle
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(3400, now);
    hp.frequency.exponentialRampToValueAtTime(860, now + 0.16);
    hp.Q.value = 3.5;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.36, now + 0.018);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    n.connect(hp).connect(g).connect(out);
    n.start(now);
    n.stop(now + 0.2);
  }

  private playSwingWhoosh(pitchMul = 1.0, dur = 0.16): void {
    const ready = this.getReadyCtx();
    if (!ready || !this.noiseBuffer) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(900 * pitchMul, now);
    bp.frequency.exponentialRampToValueAtTime(280 * pitchMul, now + dur);
    bp.Q.value = 2.0;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    n.connect(bp).connect(g).connect(out);
    n.start(now);
    n.stop(now + dur + 0.02);
  }

  private playPerfectDodge(): void {
    const ready = this.getReadyCtx();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(g).connect(out);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  private playHitImpact(isCounter: boolean, hurtPlayer: boolean): void {
    const ready = this.getReadyCtx();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(isCounter ? 170 : hurtPlayer ? 105 : 135, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + (isCounter ? 0.28 : 0.16));
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(isCounter ? 0.58 : 0.34, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + (isCounter ? 0.3 : 0.18));
    sub.connect(sg).connect(out);
    sub.start(now);
    sub.stop(now + 0.32);

    if (isCounter) {
      const slice = ctx.createOscillator();
      slice.type = 'triangle';
      slice.frequency.setValueAtTime(1320, now);
      slice.frequency.exponentialRampToValueAtTime(420, now + 0.22);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.26, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      slice.connect(g).connect(out);
      slice.start(now);
      slice.stop(now + 0.25);
    }
  }

  private playHeavyStunBell(): void {
    const ready = this.getReadyCtx();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;
    for (const [f, amp] of [
      [293.66, 0.26],
      [587.33, 0.18],
      [880, 0.1],
    ]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(amp, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
      osc.connect(g).connect(out);
      osc.start(now);
      osc.stop(now + 1.15);
    }
  }

  private playGong(baseFreq: number): void {
    const ready = this.getReadyCtx();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;
    for (const [ratio, amp, dur] of [
      [1, 0.42, 2.2],
      [1.41, 0.2, 1.8],
      [2.13, 0.14, 1.4],
    ]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq * ratio, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * ratio * 0.96, now + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(amp, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(g).connect(out);
      osc.start(now);
      osc.stop(now + dur + 0.05);
    }
  }
}
