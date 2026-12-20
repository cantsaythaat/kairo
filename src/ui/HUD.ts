import { COMBAT_CONFIG } from '../combat/CombatConfig';
import type { CombatEngine } from '../combat/CombatEngine';

export class HUD {
  private root: HTMLElement;
  private startOverlay!: HTMLElement;
  private endOverlay!: HTMLElement;
  private endTitle!: HTMLElement;
  private endSub!: HTMLElement;

  private bossHpFill!: HTMLElement;
  private bossPostureFill!: HTMLElement;
  private playerHpFill!: HTMLElement;
  private playerPostureFill!: HTMLElement;
  private parryCdBar!: HTMLElement;
  private parryCdFill!: HTMLElement;
  private parryCdLabel!: HTMLElement;

  private timingPopup!: HTMLElement;
  private timingTimeout = 0;

  private flashOverlay!: HTMLElement;
  private flashFrames = 0;
  private vignette!: HTMLElement;

  private debugPanel!: HTMLElement;
  private renderErrorBanner!: HTMLElement;
  private debugVisible = false;
  private fpsSamples: number[] = [];
  private currentFps = 60;
  private unsubscribers: Array<() => void> = [];

  constructor(container: HTMLElement, onStart: () => void, onRestart: () => void) {
    this.root = document.createElement('div');
    this.root.className = 'hud-root';
    this.root.innerHTML = `
      <div class="vignette" data-ref="vignette"></div>
      <div class="screen-flash" data-ref="flash"></div>

      <div class="hud-top hidden" data-ref="hudTop">
        <div class="fighter-label boss-label">KUROKAZE RONIN</div>
        <div class="bar-track boss-hp"><div class="bar-fill boss-hp-fill" data-ref="bossHp"></div></div>
        <div class="bar-track boss-posture"><div class="bar-fill posture-fill" data-ref="bossPosture"></div></div>
      </div>

      <div class="timing-popup" data-ref="timing"></div>

      <div class="hud-bottom hidden" data-ref="hudBottom">
        <div class="player-cluster">
          <div class="fighter-label player-label">RONIN</div>
          <div class="bar-track player-hp"><div class="bar-fill player-hp-fill" data-ref="playerHp"></div></div>
          <div class="bar-track player-posture"><div class="bar-fill posture-fill" data-ref="playerPosture"></div></div>
          <div class="parry-cd-wrap" data-ref="parryCdBar">
            <span class="parry-cd-text" data-ref="parryCdLabel">PARRY READY</span>
            <div class="bar-track parry-cd-track"><div class="bar-fill parry-cd-fill" data-ref="parryCdFill"></div></div>
          </div>
        </div>
        <div class="key-strip">
          <span><b>LMB / J</b> Slash · Counter</span>
          <span><b>RMB / F</b> Parry · Hold Block</span>
          <span><b>SPACE</b> Dodge</span>
          <span><b>R</b> Restart</span>
          <span><b>H</b> Debug</span>
        </div>
      </div>

      <pre class="debug-panel hidden" data-ref="debug"></pre>
      <div class="render-error hidden" data-ref="renderError" role="alert"></div>

      <div class="overlay start-overlay" data-ref="start">
        <div class="jp-sub">黒風</div>
        <h1>NIGHT DUEL</h1>
        <p class="tagline">Steel, breath, silence. Wait for the glint.</p>
        <div class="glint-legend">
          <span><i class="dot dot-silver"></i>Silver — Block / Parry</span>
          <span><i class="dot dot-blue"></i>Blue — Parry Only</span>
          <span><i class="dot dot-red"></i>Red — Dodge Only</span>
          <span><i class="dot dot-amber"></i>Amber — Heavy / Feint</span>
        </div>
        <button class="duel-btn" data-ref="startBtn">START DUEL</button>
      </div>

      <div class="overlay end-overlay hidden" data-ref="end">
        <div class="jp-sub" data-ref="endSub">勝敗</div>
        <h2 data-ref="endTitle">DEFEATED</h2>
        <button class="duel-btn" data-ref="restartBtn">REMATCH [R]</button>
      </div>
    `;
    container.appendChild(this.root);

    const q = (ref: string) => this.root.querySelector(`[data-ref="${ref}"]`) as HTMLElement;
    const hudTop = q('hudTop');
    const hudBottom = q('hudBottom');
    this.startOverlay = q('start');
    this.endOverlay = q('end');
    this.endTitle = q('endTitle');
    this.endSub = q('endSub');
    this.bossHpFill = q('bossHp');
    this.bossPostureFill = q('bossPosture');
    this.playerHpFill = q('playerHp');
    this.playerPostureFill = q('playerPosture');
    this.parryCdBar = q('parryCdBar');
    this.parryCdFill = q('parryCdFill');
    this.parryCdLabel = q('parryCdLabel');
    this.timingPopup = q('timing');
    this.flashOverlay = q('flash');
    this.vignette = q('vignette');
    this.debugPanel = q('debug');
    this.renderErrorBanner = q('renderError');

    q('startBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.startOverlay.classList.add('hidden');
      hudTop.classList.remove('hidden');
      hudBottom.classList.remove('hidden');
      onStart();
    });
    q('restartBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.endOverlay.classList.add('hidden');
      onRestart();
    });
  }

  bind(engine: CombatEngine): void {
    this.unbind();
    this.unsubscribers = [
      engine.events.on('parry_result', (ev) => {
        const cls =
          ev.outcome === 'PERFECT'
            ? 'perfect'
            : ev.outcome === 'PARRY' || ev.outcome === 'DODGE_PERFECT'
              ? 'good'
              : ev.outcome === 'BLOCK' || ev.outcome === 'DODGE'
                ? 'neutral'
                : 'bad';
        this.showTimingFeedback(ev.label, cls);
      }),
      engine.events.on('parry_whiff', (ev) => {
        this.showTimingFeedback(ev.baited ? 'WHIFFED — BAITED!' : 'WHIFFED', 'bad');
      }),
      engine.events.on('fighter_defeated', (ev) => {
        const won = ev.winner === 'player';
        this.endSub.textContent = won ? '勝利' : '敗北';
        this.endTitle.textContent = won ? 'VICTORY' : 'DEFEATED';
        this.endTitle.className = won ? 'victory-text' : 'defeat-text';
        this.endOverlay.classList.remove('hidden');
      }),
      engine.events.on('duel_reset', () => {
        this.endOverlay.classList.add('hidden');
        this.timingPopup.classList.remove('visible');
        this.timingTimeout = 0;
      }),
    ];
  }

  unbind(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
  }

  triggerPerfectFlash(): void {
    // Sharp 2-frame translucent flash/invert on Perfect Parry
    this.flashFrames = 2;
    this.flashOverlay.classList.add('active');
  }

  showRenderError(message: string): void {
    this.renderErrorBanner.textContent = message;
    this.renderErrorBanner.classList.remove('hidden');
  }

  toggleDebug(): void {
    this.debugVisible = !this.debugVisible;
    this.debugPanel.classList.toggle('hidden', !this.debugVisible);
  }

  update(engine: CombatEngine, rawDt: number, timeScale: number): void {
    if (this.flashFrames > 0) {
      this.flashFrames--;
      if (this.flashFrames === 0) {
        this.flashOverlay.classList.remove('active');
      }
    }

    if (this.timingTimeout > 0) {
      this.timingTimeout -= rawDt;
      if (this.timingTimeout <= 0) {
        this.timingPopup.classList.remove('visible');
      }
    }

    const pHp = (engine.player.hp / engine.player.maxHp) * 100;
    const bHp = (engine.boss.hp / engine.boss.maxHp) * 100;
    const pPos = (engine.player.posture / engine.player.maxPosture) * 100;
    const bPos = (engine.boss.posture / engine.boss.maxPosture) * 100;

    this.playerHpFill.style.width = `${pHp}%`;
    this.bossHpFill.style.width = `${bHp}%`;
    this.playerPostureFill.style.width = `${pPos}%`;
    this.bossPostureFill.style.width = `${bPos}%`;

    const cd = engine.player.parryCooldown;
    if (cd > 0) {
      const ratio = Math.min(1, cd / COMBAT_CONFIG.parryCooldown);
      this.parryCdBar.classList.add('cooldown');
      this.parryCdBar.classList.remove('counter');
      this.parryCdFill.style.width = `${ratio * 100}%`;
      this.parryCdLabel.textContent =
        engine.player.state === 'PARRY_WHIFF'
          ? `WHIFFED · ${Math.ceil(cd * 1000)}ms`
          : `PARRY CD · ${(cd).toFixed(2)}s`;
    } else if (engine.player.state === 'COUNTER_WINDOW') {
      this.parryCdBar.classList.remove('cooldown');
      this.parryCdBar.classList.add('counter');
      this.parryCdFill.style.width = '100%';
      this.parryCdLabel.textContent = 'COUNTER [LMB]';
    } else {
      this.parryCdBar.classList.remove('cooldown', 'counter');
      this.parryCdFill.style.width = '100%';
      this.parryCdLabel.textContent = 'PARRY READY';
    }

    // Vignette pulse on whiff/cooldown or slow-mo
    this.vignette.classList.toggle('whiff', engine.player.state === 'PARRY_WHIFF' || cd > 0);
    this.vignette.classList.toggle('slowmo', timeScale < 0.8);

    // FPS rolling average
    if (rawDt > 0.0001) {
      this.fpsSamples.push(1 / rawDt);
      if (this.fpsSamples.length > 24) this.fpsSamples.shift();
      this.currentFps = Math.round(
        this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length,
      );
    }

    if (this.debugVisible) {
      const dbg = engine.getDebugState();
      this.debugPanel.textContent = [
        `FPS:            ${this.currentFps}`,
        `timeScale:      ${dbg.timeScale.toFixed(2)}x   hitStop: ${dbg.hitStopTimerMs}ms`,
        `player.state:   ${dbg.playerState}`,
        `player.hp/pos:  ${dbg.playerHp} / ${dbg.playerPosture}`,
        `parry.cd:       ${dbg.playerParryCooldownMs}ms`,
        `boss.state:     ${dbg.bossState} (${dbg.bossStateTimerMs}ms)`,
        `boss.attack:    ${dbg.bossAttackType}`,
        `boss.hp/pos:    ${dbg.bossHp} / ${dbg.bossPosture}`,
        `ai.feintChance: ${Math.round(dbg.bossFeintChance * 100)}% (early: ${dbg.bossEarlyParries})`,
        `lastFeedback:   ${dbg.lastFeedback || '—'}`,
      ].join('\n');
    }
  }

  private showTimingFeedback(label: string, tone: string): void {
    this.timingPopup.textContent = label;
    this.timingPopup.className = `timing-popup visible tone-${tone}`;
    this.timingTimeout = 1.0;
  }

  dispose(): void {
    this.unbind();
    this.root.remove();
  }
}
