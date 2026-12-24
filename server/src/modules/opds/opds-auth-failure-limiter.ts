import { Injectable } from '@nestjs/common';

import { clientAddressKey } from '../../common/utils/client-address.utils';

export const OPDS_AUTH_FAILURE_WINDOW_MS = 60_000;
export const OPDS_AUTH_MAX_PAIR_FAILURES = 5;
export const OPDS_AUTH_MAX_IP_FAILURES = 20;
export const OPDS_AUTH_MAX_TRACKED_KEYS = 10_000;

const MAX_KEY_PART_LENGTH = 128;

interface FailureWindow {
  startedAt: number;
  failures: number;
}

/**
 * Counts failed OPDS sign-ins per `(clientIp, username)` pair and per client IP. Readers send Basic
 * credentials with every request, so `@nestjs/throttler`, which also counts successful requests,
 * would block ordinary catalog browsing.
 */
@Injectable()
export class OpdsAuthFailureLimiter {
  private readonly pairWindows = new Map<string, FailureWindow>();
  private readonly ipWindows = new Map<string, FailureWindow>();
  private readonly lastTurns = new Map<string, Promise<unknown>>();

  /**
   * Runs one password check per client IP at a time. Guesses sent in parallel would otherwise all
   * start their hash before the first failure is counted. Hashing blocks the event loop anyway, so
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

  blockedRetryAfterSeconds(address: string | null, username: string): number | null {
    const now = Date.now();
    const ip = clientAddressKey(address);
    const retries = [
      retryAfterSeconds(currentWindow(this.pairWindows, pairKey(ip, username), now), OPDS_AUTH_MAX_PAIR_FAILURES, now),
      retryAfterSeconds(currentWindow(this.ipWindows, ip, now), OPDS_AUTH_MAX_IP_FAILURES, now),
    ].filter((retry) => retry !== null);
    return retries.length > 0 ? Math.max(...retries) : null;
  }

  recordFailure(address: string | null, username: string): void {
    const now = Date.now();
    const ip = clientAddressKey(address);
    increment(this.pairWindows, pairKey(ip, username), now);
    increment(this.ipWindows, ip, now);
  }

  /** Leaves the per-IP count alone, so one valid login cannot reset the cap on guessing other names. */
  clearSuccess(address: string | null, username: string): void {
    this.pairWindows.delete(pairKey(clientAddressKey(address), username));
  }
}

function pairKey(ip: string, username: string): string {
  return `${ip}\0${username.trim().toLowerCase().slice(0, MAX_KEY_PART_LENGTH)}`;
}

function currentWindow(windows: Map<string, FailureWindow>, key: string, now: number): FailureWindow | null {
  const window = windows.get(key);
  if (!window) return null;
  if (now - window.startedAt < OPDS_AUTH_FAILURE_WINDOW_MS) return window;
  windows.delete(key);
  return null;
}

function increment(windows: Map<string, FailureWindow>, key: string, now: number): void {
  const existing = currentWindow(windows, key, now);
  if (existing) {
    existing.failures += 1;
    return;
  }
  // Insertion order matches ascending startedAt, so the head is always expired or the oldest.
  if (windows.size >= OPDS_AUTH_MAX_TRACKED_KEYS) {
    const oldest = windows.keys().next().value;
    if (oldest !== undefined) windows.delete(oldest);
  }
  windows.set(key, { startedAt: now, failures: 1 });
}

function retryAfterSeconds(window: FailureWindow | null, limit: number, now: number): number | null {
  if (!window || window.failures < limit) return null;
  return Math.max(1, Math.ceil((window.startedAt + OPDS_AUTH_FAILURE_WINDOW_MS - now) / 1000));
}
