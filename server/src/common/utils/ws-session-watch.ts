import { Logger, UnauthorizedException } from '@nestjs/common';
import type { Socket } from 'socket.io';

import type { RequestUser } from '../types/request-user';
import { sanitizeLogValue } from './log-sanitize.utils';
import { rejectSocketConnection } from './ws-auth.utils';

export const SOCKET_RECHECK_INTERVAL_MS = 60_000;

export type SocketAccessCheck = (current: RequestUser) => Promise<boolean>;

export interface SocketSession {
  key: string;
  resolveUser: () => Promise<RequestUser>;
}

interface WatchedSocket {
  access: string;
  stillAllowed?: SocketAccessCheck;
}

interface WatchedSession extends SocketSession {
  sockets: Map<Socket, WatchedSocket>;
  timer: NodeJS.Timeout | null;
}

function accessFingerprint({ isSuperuser, permissions, contentFilters }: RequestUser): string {
  return JSON.stringify({ isSuperuser, permissions, contentFilters }, (_key, value: unknown) =>
    Array.isArray(value) ? value.map(String).toSorted() : value,
  );
}

/**
 * A handshake is checked once, so without this an open socket would outlive the session, permissions
 * and content filters it was opened with. Checks run per session rather than per socket: a tab holds
 * a socket in several namespaces, and all of them stand on the same answer.
 */
export class SocketSessionWatch {
  private readonly logger = new Logger(SocketSessionWatch.name);
  private readonly sessions = new Map<string, WatchedSession>();

  constructor(private readonly intervalMs = SOCKET_RECHECK_INTERVAL_MS) {}

  add(client: Socket, user: RequestUser, session: SocketSession, stillAllowed?: SocketAccessCheck): void {
    if (!client.connected) return;
    const watched = this.sessions.get(session.key) ?? this.open(session);
    watched.sockets.set(client, { access: accessFingerprint(user), stillAllowed });
    client.once('disconnect', () => this.remove(watched, client));
  }

  private open(session: SocketSession): WatchedSession {
    const watched: WatchedSession = { ...session, sockets: new Map(), timer: null };
    this.sessions.set(session.key, watched);
    this.schedule(watched);
    return watched;
  }

  private remove(watched: WatchedSession, client: Socket): void {
    watched.sockets.delete(client);
    if (watched.sockets.size > 0) return;
    if (watched.timer) clearTimeout(watched.timer);
    watched.timer = null;
    if (this.sessions.get(watched.key) === watched) this.sessions.delete(watched.key);
  }

  private schedule(watched: WatchedSession): void {
    watched.timer = setTimeout(() => void this.recheck(watched), this.intervalMs);
    watched.timer.unref();
  }

  private async recheck(watched: WatchedSession): Promise<void> {
    try {
      const user = await this.resolveLiveUser(watched);
      const access = user && accessFingerprint(user);
      for (const [client, socket] of [...watched.sockets]) {
        const keeps = user !== null && socket.access === access && (await (socket.stillAllowed?.(user) ?? true));
        if (!keeps) this.drop(watched, client);
      }
    } catch (err) {
      const errorClass = err instanceof Error ? err.name : 'Error';
      const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.warn(`[auth.ws_recheck] [fail] errorClass=${errorClass} error="${error}" - sockets kept until the next check`);
    }
    if (watched.sockets.size > 0) this.schedule(watched);
  }

  private async resolveLiveUser(watched: WatchedSession): Promise<RequestUser | null> {
    try {
      return await watched.resolveUser();
    } catch (err) {
      if (err instanceof UnauthorizedException) return null;
      throw err;
    }
  }

  private drop(watched: WatchedSession, client: Socket): void {
    this.logger.debug(`[auth.ws_recheck] [end] socketId=${client.id} - session or access changed, socket closed`);
    rejectSocketConnection(client, new UnauthorizedException('Session or access changed'));
    this.remove(watched, client);
  }
}
