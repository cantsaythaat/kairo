import './style.css';
import { SoundEngine } from './audio/SoundEngine';
import { CombatEngine } from './combat/CombatEngine';
import { ArenaScene } from './scene/ArenaScene';
import { HUD, type DuelTheme } from './ui/HUD';

const THEME_STORAGE_KEY = 'kurokaze:theme';

function loadInitialTheme(): DuelTheme {
  try {
    const param = new URLSearchParams(window.location.search).get('theme');
    if (param === 'sumie' || param === 'snow') return param;
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'sumie' || saved === 'snow') return saved;
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return 'sumie';
}

const app = document.getElementById('app') as HTMLElement;
let activeTheme: DuelTheme = loadInitialTheme();
app.dataset.theme = activeTheme;

const engine = new CombatEngine({ autoAI: true });
const sound = new SoundEngine();
sound.bind(engine.events);

let started = false;
let rafId: number | null = null;
let lastTs: number | null = null;
let arena: ArenaScene | null = null;

const applyTheme = (next: DuelTheme): void => {
  activeTheme = next;
  app.dataset.theme = next;
  hud.setTheme(next);
  arena?.setTheme(next);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Ignore storage errors
  }
};

const hud = new HUD(
  app,
  activeTheme,
  () => {
    sound.unlock();
    engine.reset();
    started = true;
  },
  () => {
    sound.unlock();
    engine.reset();
    started = true;
  },
  applyTheme,
);
hud.bind(engine);

try {
  arena = new ArenaScene(app, () => hud.triggerPerfectFlash(), activeTheme);
  arena.bind(engine);
  arena.update(engine, 0.016, false, 1);
} catch (err) {
  const detail = err instanceof Error ? err.message : String(err);
  console.error('ArenaScene initialization failed:', err);
  hud.showRenderError(`3D renderer unavailable (${detail}). Combat logic and controls remain active.`);
}

// Controls
window.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('mousedown', (e) => {
  if (!started || (e.target as HTMLElement | null)?.closest('button')) return;
  if (e.button === 0) {
    engine.playerAttack();
  } else if (e.button === 2) {
    engine.playerParryPress();
  }
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyH') {
    if (!e.repeat) hud.toggleDebug();
    return;
  }

  if (e.code === 'KeyT' && !e.repeat) {
    applyTheme(activeTheme === 'sumie' ? 'snow' : 'sumie');
    return;
  }

  if (e.code === 'KeyR' && !e.repeat) {
    if (started) {
      sound.unlock();
      engine.reset();
    }
    return;
  }

  if (!started || e.repeat) return;

  if (e.code === 'KeyF') {
    engine.playerParryPress();
  } else if (e.code === 'KeyJ') {
    engine.playerAttack();
  } else if (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
    e.preventDefault();
    engine.playerDodge();
  }
});

// Single clean rAF loop driving decoupled CombatEngine + Three.js scene + HUD
const frame = (now: number): void => {
  const rawDt = lastTs === null ? 0.016 : (now - lastTs) / 1000;
  lastTs = now;
  const clampedDt = Math.min(Math.max(rawDt, 0), 0.05);

  if (started) {
    engine.step(clampedDt);
  }

  arena?.update(engine, clampedDt, engine.loop.inHitStop, engine.loop.timeScale);
  hud.update(engine, clampedDt, engine.loop.timeScale);

  rafId = requestAnimationFrame(frame);
};
rafId = requestAnimationFrame(frame);

window.addEventListener('beforeunload', () => {
  if (rafId !== null) cancelAnimationFrame(rafId);
  arena?.dispose();
  hud.dispose();
  sound.dispose();
});
