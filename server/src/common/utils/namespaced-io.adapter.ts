import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions } from 'socket.io';

import { WS_UNAUTHORIZED_EVENT } from './ws-auth.utils';

export const MAX_CLIENT_MESSAGE_BYTES = 64 * 1024;

const JOIN_TIMEOUT_MS = 10_000;

export class NamespacedIoAdapter extends IoAdapter {
  private readonly joinTimeoutMs: number;

  constructor(app: INestApplicationContext, { joinTimeoutMs = JOIN_TIMEOUT_MS }: { joinTimeoutMs?: number } = {}) {
    super(app);
    this.joinTimeoutMs = joinTimeoutMs;
  }

  override createIOServer(port: number | undefined, options?: ServerOptions): Server {
    const server = super.createIOServer(port, {
      ...options,
      connectTimeout: this.joinTimeoutMs,
      maxHttpBufferSize: MAX_CLIENT_MESSAGE_BYTES,
    } as ServerOptions);
    server.of('/').use((_client, next) => next(new Error(WS_UNAUTHORIZED_EVENT)));
    return server;
  }
}
