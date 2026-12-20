export const DEFAULT_MAX_DT = 0.05;

export class GameLoop {
  private _maxDt: number;
  private _hitStopTimer = 0;
  private _timeScale = 1;
  private _targetTimeScale = 1;
  private _slowMoTimer = 0;
  private _elapsed = 0;
  private _rafId: number | null = null;
  private _lastTimestamp: number | null = null;
  private _running = false;
  private _onHitStopEnd: (() => void) | null = null;

  constructor(maxDt = DEFAULT_MAX_DT) {
    this._maxDt = maxDt;
  }

  get hitStopTimer(): number {
    return this._hitStopTimer;
  }

  get timeScale(): number {
    return this._timeScale;
  }

  get inHitStop(): boolean {
    return this._hitStopTimer > 0;
  }

  get elapsed(): number {
    return this._elapsed;
  }

  get running(): boolean {
    return this._running;
  }

  setOnHitStopEnd(cb: (() => void) | null): void {
    this._onHitStopEnd = cb;
  }

  triggerHitStop(duration: number): void {
    this._hitStopTimer = Math.max(this._hitStopTimer, duration);
  }

  setTimeScale(scale: number, duration = 0): void {
    this._timeScale = scale;
    this._targetTimeScale = scale;
    this._slowMoTimer = duration;
  }

  reset(): void {
    this._hitStopTimer = 0;
    this._timeScale = 1;
    this._targetTimeScale = 1;
    this._slowMoTimer = 0;
    this._elapsed = 0;
    this._lastTimestamp = null;
  }

  /**
   * Advances simulation by clamped rawDt.
   * While hitStopTimer > 0, combat logic is fully frozen (onSimTick is skipped).
   * Returns the scaled delta time passed to onSimTick (0 during hit-stop).
   */
  step(rawDt: number, onSimTick: (scaledDt: number) => void): number {
    const dt = Math.min(Math.max(rawDt, 0), this._maxDt);
    this._elapsed += dt;

    if (this._hitStopTimer > 0) {
      this._hitStopTimer = Math.max(0, this._hitStopTimer - dt);
      if (this._hitStopTimer === 0 && this._onHitStopEnd) {
        this._onHitStopEnd();
      }
      return 0;
    }

    const activeScale = this._timeScale;
    const scaledDt = dt * activeScale;
    onSimTick(scaledDt);

    if (this._slowMoTimer > 0) {
      this._slowMoTimer = Math.max(0, this._slowMoTimer - dt);
      if (this._slowMoTimer === 0) {
        this._targetTimeScale = 1;
      }
    }

    if (this._targetTimeScale === 1 && this._timeScale < 1) {
      // Smooth ease back to 1.0 over ~120ms real time
      this._timeScale = Math.min(1, this._timeScale + dt * 6.5);
    }

    return scaledDt;
  }

  start(
    onSimTick: (scaledDt: number) => void,
    onRender?: (rawDt: number, hitStop: boolean, timeScale: number) => void,
  ): void {
    if (this._running) return;
    this._running = true;
    this._lastTimestamp = null;

    const tick = (now: number): void => {
      if (!this._running) return;
      const rawDt = this._lastTimestamp === null ? 0.016 : (now - this._lastTimestamp) / 1000;
      this._lastTimestamp = now;
      const clampedDt = Math.min(Math.max(rawDt, 0), this._maxDt);

      this.step(clampedDt, onSimTick);
      onRender?.(clampedDt, this.inHitStop, this._timeScale);
      this._rafId = requestAnimationFrame(tick);
    };

    this._rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    this._running = false;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this._lastTimestamp = null;
  }
}
