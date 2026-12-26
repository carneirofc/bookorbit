import { clientAddressKey } from './client-address.utils';

export class AddressTurns {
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
}
