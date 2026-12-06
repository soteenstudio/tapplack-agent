/*
 * Copyright 2025-2026 SoTeen Studio
 *
 * Licensed under the Apache License, Version 2.0 (the "License")
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Small throttling primitive for terminal rendering.
 *
 * Long or fast command output can produce hundreds of updates per second. We
 * coalesce them so the screen is repainted at most once per `intervalMs`
 * (default ~80 ms), which prevents flicker and keeps the event loop free for
 * the agent/tool work.
 *
 * The clock/timer are injectable so the behaviour is deterministic in tests.
 */

export type TimerHandle = ReturnType<typeof setTimeout>;

export interface Clock {
  now(): number;
  setTimeout(handler: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (handler, ms) => setTimeout(handler, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

export class Throttler {
  private timer: TimerHandle | null = null;
  private lastRun = Number.NEGATIVE_INFINITY;
  private first = true;
  private readonly clock: Clock;

  constructor(
    private readonly fn: () => void,
    private readonly intervalMs = 80,
    clock?: Clock,
  ) {
    this.clock = clock ?? realClock;
  }

  /** Request a repaint. Repeated calls inside the window collapse into one. */
  schedule(): void {
    if (this.timer !== null) return;
    const elapsed = this.clock.now() - this.lastRun;
    const wait = this.first ? 0 : Math.max(0, this.intervalMs - elapsed);
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      this.run();
    }, wait);
  }

  /** Repaint immediately (used to close a status box / flush final state). */
  flush(): void {
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer);
      this.timer = null;
    }
    this.run();
  }

  cancel(): void {
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  get scheduled(): boolean {
    return this.timer !== null;
  }

  private run(): void {
    this.first = false;
    this.lastRun = this.clock.now();
    this.fn();
  }
}
