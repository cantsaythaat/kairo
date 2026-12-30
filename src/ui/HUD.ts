import { COMBAT_CONFIG } from '../combat/CombatConfig';
import type { CombatEngine } from '../combat/CombatEngine';

export type DuelTheme = 'sumie' | 'snow';

const STAR_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0L9.8 6.2L16 8L9.8 9.8L8 16L6.2 9.8L0 8L6.2 6.2Z"/></svg>';

export class HUD {
  private root: HTMLElement;
  private startOverlay!: HTMLElement;
  private endOverlay!: HTMLElement;
  private endCard!: HTMLElement;
  private endTitle!: HTMLElement;
  private endSub!: HTMLElement;
  private endCaption!: HTMLElement;
  private startSubtitle!: HTMLElement;
  private startBtnLabel!: HTMLElement;
  private startBtnJp!: HTMLElement;

  private themeSumieBtn!: HTMLButtonElement;
  private themeSnowBtn!: HTMLButtonElement;

  private bossHpFill!: HTMLElement;
  private bossPostureFill!: HTMLElement;
  private bossPosturePct!: HTMLElement;
  private playerHpFill!: HTMLElement;
  private playerHpText!: HTMLElement;
  private playerPostureFill!: HTMLElement;
  private playerPosturePct!: HTMLElement;

  private parryMedallion!: HTMLElement;
  private parrySweep!: HTMLElement;
  private parryKanji!: HTMLElement;
  private parryMini!: HTMLElement;
  private parryStatusTag!: HTMLElement;

  private timingPopup!: HTMLElement;
  private timingKanji!: HTMLElement;
  private timingText!: HTMLElement;
  private timingSub!: HTMLElement;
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

  constructor(
    container: HTMLElement,
    initialTheme: DuelTheme,
    onStart: () => void,
    onRestart: () => void,
    onThemeChange: (theme: DuelTheme) => void,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'hud-root';
    this.root.innerHTML = `
      <div class="vignette" data-ref="vignette"></div>
      <div class="screen-flash" data-ref="flash"></div>

      <div class="theme-toggle" role="group" aria-label="Arena visual theme">
        <button type="button" class="theme-btn" data-ref="themeSumie" aria-pressed="true">
          <span class="jp">墨絵</span><span>Sumi-e</span>
        </button>
        <button type="button" class="theme-btn" data-ref="themeSnow" aria-pressed="false">
          <span class="jp">白磁</span><span>Snow</span>
        </button>
      </div>

      <div class="hud-top hidden" data-ref="hudTop">
        <div class="boss-bezel">
          <div class="boss-header">
            <div class="boss-identity">
              <span class="boss-seal" aria-hidden="true">黒</span>
              <span class="fighter-name">Kurokaze Ronin</span>
            </div>
            <span class="boss-jp">黒風浪人</span>
          </div>
          <div class="bar-track boss-hp"><div class="bar-fill boss-hp-fill" data-ref="bossHp"></div></div>
          <div class="posture-row">
            <span class="posture-label">Posture</span>
            <div class="bar-track posture-track"><div class="bar-fill posture-fill" data-ref="bossPosture"></div></div>
            <span class="meter-num" data-ref="bossPosturePct">0%</span>
          </div>
        </div>
      </div>

      <div class="timing-popup" data-ref="timing">
        <div class="timing-main">
          <span class="timing-kanji" data-ref="timingKanji">一閃</span>
          <span class="timing-text" data-ref="timingText"></span>
        </div>
        <span class="timing-sub" data-ref="timingSub"></span>
      </div>

      <div class="hud-bottom hidden" data-ref="hudBottom">
        <div class="player-cluster">
          <div class="parry-medallion" data-ref="parryMedallion">
            <div class="parry-ring-sweep" data-ref="parrySweep"></div>
            <span class="parry-kanji" data-ref="parryKanji">構</span>
            <span class="parry-state-mini" data-ref="parryMini">READY</span>
          </div>
          <div class="player-vitals">
            <div class="player-header">
              <span class="fighter-name">Ronin</span>
              <span class="parry-status-tag" data-ref="parryStatusTag">PARRY READY</span>
            </div>
            <div class="bar-track player-hp"><div class="bar-fill player-hp-fill" data-ref="playerHp"></div></div>
            <div class="bar-track player-posture"><div class="bar-fill posture-fill" data-ref="playerPosture"></div></div>
            <div class="player-meta-row">
              <span class="meter-num" data-ref="playerHpText">HP 100 / 100</span>
              <span class="meter-num" data-ref="playerPosturePct">Posture 0%</span>
            </div>
          </div>
        </div>

        <div class="key-strip">
          <span class="key-item"><kbd>RMB / F</kbd>Parry</span>
          <span class="key-item"><kbd>SPACE</kbd>Dash</span>
          <span class="key-item key-counter"><kbd>LMB / J</kbd>Counter</span>
          <span class="key-item"><kbd>R</kbd>Reset</span>
          <span class="key-item"><kbd>T</kbd>Theme</span>
          <span class="key-item"><kbd>H</kbd>Debug</span>
        </div>
      </div>

      <pre class="debug-panel hidden" data-ref="debug"></pre>
      <div class="render-error hidden" data-ref="renderError" role="alert"></div>

      <div class="start-overlay" data-ref="start">
        <div class="start-card">
          <div class="title-head">
            <div class="hanko-seal" aria-hidden="true">黒風</div>
            <div class="title-stack">
              <div class="title-jp-row">
                <span class="title-jp">黒風</span>
                <span class="title-subtitle" data-ref="startSubtitle">Night Duel</span>
              </div>
              <h1>KUROKAZE</h1>
            </div>
          </div>

          <p class="tagline">Steel, breath, silence. Read the blade glint — mistimed steel leaves you open.</p>

          <div class="glint-codex">
            <div class="glint-item glint-silver">
              <span class="glint-icon">${STAR_SVG}</span>
              <div class="glint-copy">
                <span class="glint-name">Silver</span>
                <span class="glint-rule">Parry</span>
              </div>
            </div>
            <div class="glint-item glint-blue">
              <span class="glint-icon">${STAR_SVG}</span>
              <div class="glint-copy">
                <span class="glint-name">Blue</span>
                <span class="glint-rule">Parry only</span>
              </div>
            </div>
            <div class="glint-item glint-red">
              <span class="glint-icon">${STAR_SVG}</span>
              <div class="glint-copy">
                <span class="glint-name">Red</span>
                <span class="glint-rule">Dash only</span>
              </div>
            </div>
            <div class="glint-item glint-amber">
              <span class="glint-icon">${STAR_SVG}</span>
              <div class="glint-copy">
                <span class="glint-name">Amber</span>
                <span class="glint-rule">Heavy / Feint</span>
              </div>
            </div>
          </div>

          <div class="cta-row">
            <button type="button" class="duel-btn" data-ref="startBtn">
              <span data-ref="startBtnLabel">Begin Duel</span>
              <span class="btn-jp" data-ref="startBtnJp">抜刀</span>
            </button>
            <span class="cta-hint">RMB Parry · SPACE Dash</span>
          </div>
        </div>
      </div>

      <div class="end-overlay hidden" data-ref="end">
        <div class="end-card" data-ref="endCard">
          <div class="end-seal" data-ref="endSub">勝敗</div>
          <h2 data-ref="endTitle">DEFEATED</h2>
          <p class="end-caption" data-ref="endCaption">Wait for the glint. Never rush steel.</p>
          <button type="button" class="duel-btn" data-ref="restartBtn">
            <span>Rematch [R]</span>
            <span class="btn-jp">再戦</span>
          </button>
        </div>
      </div>
    `;
    container.appendChild(this.root);

    const q = (ref: string) => this.root.querySelector(`[data-ref="${ref}"]`) as HTMLElement;
    const hudTop = q('hudTop');
    const hudBottom = q('hudBottom');
    this.startOverlay = q('start');
    this.endOverlay = q('end');
    this.endCard = q('endCard');
    this.endTitle = q('endTitle');
    this.endSub = q('endSub');
    this.endCaption = q('endCaption');
    this.startSubtitle = q('startSubtitle');
    this.startBtnLabel = q('startBtnLabel');
    this.startBtnJp = q('startBtnJp');

    this.themeSumieBtn = q('themeSumie') as HTMLButtonElement;
    this.themeSnowBtn = q('themeSnow') as HTMLButtonElement;

    this.bossHpFill = q('bossHp');
    this.bossPostureFill = q('bossPosture');
    this.bossPosturePct = q('bossPosturePct');
    this.playerHpFill = q('playerHp');
    this.playerHpText = q('playerHpText');
    this.playerPostureFill = q('playerPosture');
    this.playerPosturePct = q('playerPosturePct');

    this.parryMedallion = q('parryMedallion');
    this.parrySweep = q('parrySweep');
    this.parryKanji = q('parryKanji');
    this.parryMini = q('parryMini');
    this.parryStatusTag = q('parryStatusTag');

    this.timingPopup = q('timing');
    this.timingKanji = q('timingKanji');
    this.timingText = q('timingText');
    this.timingSub = q('timingSub');

    this.flashOverlay = q('flash');
    this.vignette = q('vignette');
    this.debugPanel = q('debug');
    this.renderErrorBanner = q('renderError');

    this.setTheme(initialTheme);

    this.themeSumieBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onThemeChange('sumie');
    });
    this.themeSnowBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onThemeChange('snow');
    });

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

  setTheme(theme: DuelTheme): void {
    const isSnow = theme === 'snow';
    this.themeSumieBtn.setAttribute('aria-pressed', String(!isSnow));
    this.themeSnowBtn.setAttribute('aria-pressed', String(isSnow));
    this.startSubtitle.textContent = isSnow ? 'Snow Shrine Duel' : 'Night Duel';
    this.startBtnLabel.textContent = isSnow ? 'Enter Courtyard' : 'Begin Duel';
    this.startBtnJp.textContent = isSnow ? '参る' : '抜刀';
  }

  bind(engine: CombatEngine): void {
    this.unbind();
    this.unsubscribers = [
      engine.events.on('parry_result', (ev) => {
        if (ev.outcome === 'PERFECT') {
          this.showTimingFeedback(ev.label, 'perfect', '一閃', 'Counter open — LMB');
        } else if (ev.outcome === 'DODGE_PERFECT') {
          this.showTimingFeedback(ev.label, 'good', '見切り', 'Counter open — LMB');
        } else if (ev.outcome === 'PARRY') {
          this.showTimingFeedback(ev.label, 'good', '受け', '');
        } else if (ev.outcome === 'BLOCK' || ev.outcome === 'DODGE') {
          this.showTimingFeedback(ev.label, 'neutral', '防', '');
        } else {
          this.showTimingFeedback(ev.label, 'bad', '崩', '');
        }
      }),
      engine.events.on('parry_whiff', (ev) => {
        this.showTimingFeedback(
          ev.baited ? 'WHIFFED — BAITED' : 'WHIFFED',
          'bad',
          '隙',
          'Parry on cooldown',
        );
      }),
      engine.events.on('fighter_defeated', (ev) => {
        const won = ev.winner === 'player';
        this.endCard.classList.toggle('victory', won);
        this.endSub.textContent = won ? '勝利' : '敗北';
        this.endTitle.textContent = won ? 'VICTORY' : 'DEFEATED';
        this.endTitle.className = won ? 'victory-text' : 'defeat-text';
        this.endCaption.textContent = won
          ? 'Kurokaze Ronin felled in stillness.'
          : 'Wait for the glint. Never rush steel.';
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

    const pHp = Math.max(0, (engine.player.hp / engine.player.maxHp) * 100);
    const bHp = Math.max(0, (engine.boss.hp / engine.boss.maxHp) * 100);
    const pPos = Math.max(0, Math.min(100, (engine.player.posture / engine.player.maxPosture) * 100));
    const bPos = Math.max(0, Math.min(100, (engine.boss.posture / engine.boss.maxPosture) * 100));

    this.playerHpFill.style.width = `${pHp}%`;
    this.bossHpFill.style.width = `${bHp}%`;
    this.playerPostureFill.style.width = `${pPos}%`;
    this.bossPostureFill.style.width = `${bPos}%`;
    this.bossPosturePct.textContent = `${Math.round(bPos)}%`;
    this.playerHpText.textContent = `HP ${Math.ceil(engine.player.hp)} / ${engine.player.maxHp}`;
    this.playerPosturePct.textContent = `Posture ${Math.round(pPos)}%`;

    const cd = engine.player.parryCooldown;
    if (cd > 0) {
      const ratio = Math.min(1, cd / COMBAT_CONFIG.parryCooldown);
      this.parryMedallion.classList.add('cooldown');
      this.parryMedallion.classList.remove('counter');
      this.parrySweep.style.setProperty('--cd-deg', `${Math.round(ratio * 360)}deg`);
      this.parryKanji.textContent = '隙';
      this.parryMini.textContent = `${cd.toFixed(1)}s`;
      this.parryStatusTag.className = 'parry-status-tag cooldown';
      this.parryStatusTag.textContent =
        engine.player.state === 'PARRY_WHIFF'
          ? `WHIFFED · ${Math.ceil(cd * 1000)}ms`
          : `PARRY CD · ${cd.toFixed(2)}s`;
    } else if (engine.player.state === 'COUNTER_WINDOW') {
      this.parryMedallion.classList.remove('cooldown');
      this.parryMedallion.classList.add('counter');
      this.parryKanji.textContent = '反';
      this.parryMini.textContent = 'COUNTER';
      this.parryStatusTag.className = 'parry-status-tag counter';
      this.parryStatusTag.textContent = 'COUNTER READY [LMB]';
    } else {
      this.parryMedallion.classList.remove('cooldown', 'counter');
      this.parryKanji.textContent = '構';
      this.parryMini.textContent = 'READY';
      this.parryStatusTag.className = 'parry-status-tag';
      this.parryStatusTag.textContent = 'PARRY READY';
    }

    this.vignette.classList.toggle('whiff', engine.player.state === 'PARRY_WHIFF' || cd > 0);
    this.vignette.classList.toggle('slowmo', timeScale < 0.8);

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

  private showTimingFeedback(label: string, tone: string, kanji: string, sub: string): void {
    this.timingKanji.textContent = kanji;
    this.timingText.textContent = label;
    this.timingSub.textContent = sub;
    this.timingPopup.className = `timing-popup visible tone-${tone}`;
    this.timingTimeout = 1.05;
  }

  dispose(): void {
    this.unbind();
    this.root.remove();
  }
}
