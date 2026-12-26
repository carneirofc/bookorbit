import { clientAddressKey } from './client-address.utils';

export const CREDENTIAL_FAILURE_WINDOW_MS = 60_000;
export const CREDENTIAL_MAX_PAIR_FAILURES = 5;
export const CREDENTIAL_MAX_IP_FAILURES = 20;
export const CREDENTIAL_MAX_TRACKED_KEYS = 10_000;
export const CREDENTIAL_REMEMBER_SUCCESS_MS = 7 * 24 * 60 * 60_000;

const MAX_KEY_PART_LENGTH = 128;

interface FailureWindow {
  startedAt: number;
  failures: number;
}

/**
 * Counts failed sign-ins per `(clientIp, identity)` pair and per client IP. OPDS readers and Kobo
 * devices send their credentials with every request, so `@nestjs/throttler`, which also counts
 * successful requests, would block ordinary use.
 *
 * Behind a proxy that hides client addresses, everybody shares one per-IP count and one attacker
 * could use it up for all. A pair that signed in recently is therefore held to its own limit only.
 */
export class CredentialFailureLimiter {
  private readonly pairWindows = new Map<string, FailureWindow>();
  private readonly ipWindows = new Map<string, FailureWindow>();
  private readonly recentSuccesses = new Map<string, number>();
  private readonly lastTurns = new Map<string, Promise<unknown>>();

  /**
   * Runs one credential check per client IP at a time. Guesses sent in parallel would otherwise all
   * start before the first failure is counted. OPDS password hashing blocks the event loop anyway, so
   * waiting costs a real reader nothing.
   */
  async inTurn<T>(address: string | null, check: () => Promise<T>): Promise<T> {
    const ip = clientAddressKey(address);
    const turn = (this.lastTurns.get(ip) ?? Promise.resolve()).then(check, check);
    this.lastTurns.set(ip, turn);
    try {
      return await turn;
    } finally {
      if (this.lastTurns.get(ip) === turn) this.lastTurns.delete(ip);
    }
  }

  blockedRetryAfterSeconds(address: string | null, identity: string): number | null {
    const now = Date.now();
    const ip = clientAddressKey(address);
    const pair = pairKey(ip, identity);
    const retries = [
      retryAfterSeconds(currentWindow(this.pairWindows, pair, now), CREDENTIAL_MAX_PAIR_FAILURES, now),
      this.signedInRecently(pair, now) ? null : this.ipRetryAfterSeconds(ip, now),
    ].filter((retry) => retry !== null);
    return retries.length > 0 ? Math.max(...retries) : null;
  }

  recordFailure(address: string | null, identity: string): void {
    const now = Date.now();
    const ip = clientAddressKey(address);
    increment(this.pairWindows, pairKey(ip, identity), now);
    increment(this.ipWindows, ip, now);
  }

  /**
   * Leaves the per-IP count alone, so one valid login cannot reset the cap on guessing other names.
   * Once that cap is reached the pair count is all that limits guesses at a remembered name, so the
   * reader's own requests must not reset it either.
   */
  recordSuccess(address: string | null, identity: string): void {
    const now = Date.now();
    const ip = clientAddressKey(address);
    const pair = pairKey(ip, identity);
    if (this.ipRetryAfterSeconds(ip, now) === null) this.pairWindows.delete(pair);
    this.recentSuccesses.delete(pair);
    makeRoom(this.recentSuccesses);
    this.recentSuccesses.set(pair, now);
  }

  private ipRetryAfterSeconds(ip: string, now: number): number | null {
    return retryAfterSeconds(currentWindow(this.ipWindows, ip, now), CREDENTIAL_MAX_IP_FAILURES, now);
  }

  private signedInRecently(pair: string, now: number): boolean {
    const at = this.recentSuccesses.get(pair);
    return at !== undefined && now - at < CREDENTIAL_REMEMBER_SUCCESS_MS;
  }
}

function pairKey(ip: string, identity: string): string {
  return `${ip}\0${identity.trim().toLowerCase().slice(0, MAX_KEY_PART_LENGTH)}`;
}

function currentWindow(windows: Map<string, FailureWindow>, key: string, now: number): FailureWindow | null {
  const window = windows.get(key);
  if (!window) return null;
  if (now - window.startedAt < CREDENTIAL_FAILURE_WINDOW_MS) return window;
  windows.delete(key);
  return null;
}

function increment(windows: Map<string, FailureWindow>, key: string, now: number): void {
  const existing = currentWindow(windows, key, now);
  if (existing) {
    existing.failures += 1;
    return;
  }
  makeRoom(windows);
  windows.set(key, { startedAt: now, failures: 1 });
}

/** Entries are inserted in order of time, so the first one is always expired or the oldest. */
function makeRoom(entries: Map<string, unknown>): void {
  if (entries.size < CREDENTIAL_MAX_TRACKED_KEYS) return;
  const oldest = entries.keys().next().value;
  if (oldest !== undefined) entries.delete(oldest);
}

function retryAfterSeconds(window: FailureWindow | null, limit: number, now: number): number | null {
  if (!window || window.failures < limit) return null;
  return Math.max(1, Math.ceil((window.startedAt + CREDENTIAL_FAILURE_WINDOW_MS - now) / 1000));
}
