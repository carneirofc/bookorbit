import { Module } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type { AddressInfo } from 'net';
import { io, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MAX_CLIENT_MESSAGE_BYTES, NamespacedIoAdapter } from './namespaced-io.adapter';

@WebSocketGateway({ namespace: '/echo' })
class EchoGateway {
  @SubscribeMessage('size')
  size(@ConnectedSocket() _client: unknown, @MessageBody() text: string): number {
    return text.length;
  }
}

@Module({ providers: [EchoGateway] })
class EchoModule {}

describe('NamespacedIoAdapter', () => {
  let app: NestFastifyApplication;
  let origin: string;
  const sockets: Socket[] = [];

  function connect(namespace: string): Socket {
    const socket = io(`${origin}${namespace}`, { transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(socket);
    return socket;
  }

  function outcome(socket: Socket): Promise<string> {
    return new Promise((resolve) => {
      socket.once('connect', () => resolve('connected'));
      socket.once('connect_error', (error) => resolve(error.message));
    });
  }

  function closed(socket: Socket): Promise<void> {
    return new Promise((resolve) => socket.io.engine.once('close', () => resolve()));
  }

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [EchoModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useWebSocketAdapter(new NamespacedIoAdapter(app, { joinTimeoutMs: 100 }));
    await app.listen(0, '127.0.0.1');
    origin = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.disconnect();
    await app.close();
  });

  it('lets a client join the namespace of a gateway and use it', async () => {
    const socket = connect('/echo');
    expect(await outcome(socket)).toBe('connected');
    expect(await socket.emitWithAck('size', 'four')).toBe(4);
  });

  it('refuses the root namespace, which no gateway guards, and drops a client that stays anyway', async () => {
    const received: string[] = [];
    const client = new WebSocket(`${origin.replace('http', 'ws')}/socket.io/?EIO=4&transport=websocket`);
    client.addEventListener('message', ({ data }) => {
      received.push(String(data));
      if (String(data).startsWith('0')) client.send('40');
    });
    await new Promise((resolve) => client.addEventListener('close', resolve));
    expect(received.at(-1)).toBe('44{"message":"unauthorized"}');
  });

  it('drops a client that sends more than any page of the app does', async () => {
    const socket = connect('/echo');
    expect(await outcome(socket)).toBe('connected');
    const dropped = closed(socket);
    socket.emit('size', 'x'.repeat(MAX_CLIENT_MESSAGE_BYTES + 1));
    await dropped;
    expect(socket.connected).toBe(false);
  });
});
