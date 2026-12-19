/**
 * Client-side rate limiting for a model deployment's per-minute quotas.
 * Azure charges each request against the token quota when it arrives,
 * estimating the prompt plus max_output_tokens, so the limiter admits a
 * request only when the last 60 seconds' charges plus its estimate fit the
 * target, and corrects the charge once the real usage is known. Server
 * feedback tightens it: a 429 pauses everyone for the server's retry-after and
 * then allows one request at a time for a while; a low remaining-tokens header
 * pauses briefly.
 */

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export interface LimiterOptions {
  /** Token budget per minute: the target, below the deployment's quota. */
  readonly tokensPerMinute: number;
  readonly requestsPerMinute: number;
  readonly clock?: Clock;
  /** How long to allow only one request at a time after a 429; default 30 s. */
  readonly cautiousMs?: number;
}

export interface Permit {
  /** Replaces the estimated charge with the actual one. */
  settle(tokens: number): void;
  /** Ends the request, whether it succeeded or not. */
  release(): void;
}

export interface LimiterStats {
  waits: number;
  waitedMs: number;
  throttles: number;
}

const windowMs = 60_000;

export class RateLimiter {
  readonly stats: LimiterStats = { waits: 0, waitedMs: 0, throttles: 0 };
  readonly #options: Required<Omit<LimiterOptions, 'clock'>>;
  readonly #clock: Clock;
  readonly #window: { time: number; tokens: number }[] = [];
  #tail: Promise<unknown> = Promise.resolve();
  #pausedUntil = 0;
  #cautiousUntil = 0;
  #inFlight = 0;

  constructor(options: LimiterOptions) {
    this.#options = { cautiousMs: 30_000, ...options };
    this.#clock = options.clock ?? systemClock;
  }

  /** Waits until a request costing `estimate` tokens fits; requests are admitted in arrival order. */
  acquire(estimate: number): Promise<Permit> {
    const turn = this.#tail.then(() => this.#admit(estimate));
    this.#tail = turn.catch(() => undefined);
    return turn.then((entry) => {
      this.#inFlight++;
      let released = false;
      return {
        settle: (tokens) => { entry.tokens = tokens; },
        release: () => {
          if (!released) this.#inFlight--;
          released = true;
        },
      };
    });
  }

  /** The server returned 429: pause for its retry-after, then admit one request at a time for a while. */
  throttled(retryAfterMs: number): void {
    const now = this.#clock.now();
    this.stats.throttles++;
    this.#pausedUntil = Math.max(this.#pausedUntil, now + retryAfterMs);
    this.#cautiousUntil = Math.max(this.#cautiousUntil, now + retryAfterMs + this.#options.cautiousMs);
  }

  /** The server's remaining quota, from response headers; when nearly spent, pause briefly. */
  observe(remainingTokens: number | undefined): void {
    if (remainingTokens !== undefined && remainingTokens < this.#options.tokensPerMinute * 0.1) {
      this.#pausedUntil = Math.max(this.#pausedUntil, this.#clock.now() + 5_000);
    }
  }

  async #admit(estimate: number): Promise<{ time: number; tokens: number }> {
    const started = this.#clock.now();
    for (;;) {
      const now = this.#clock.now();
      while (this.#window.length && this.#window[0]!.time <= now - windowMs) this.#window.shift();
      const used = this.#window.reduce((sum, entry) => sum + entry.tokens, 0);
      let wait = 0;
      if (now < this.#pausedUntil) wait = this.#pausedUntil - now;
      else if (now < this.#cautiousUntil && this.#inFlight > 0) wait = 250;
      else if (this.#window.length >= this.#options.requestsPerMinute
        || (this.#window.length && used + estimate > this.#options.tokensPerMinute)) {
        wait = this.#window[0]!.time + windowMs - now;
      }
      if (wait <= 0) {
        const entry = { time: now, tokens: estimate };
        this.#window.push(entry);
        if (now > started) {
          this.stats.waits++;
          this.stats.waitedMs += now - started;
        }
        return entry;
      }
      await this.#clock.sleep(wait);
    }
  }
}
