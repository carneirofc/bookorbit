import { Test, type TestingModule } from '@nestjs/testing';
import type { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import type { AddressInfo } from 'node:net';

vi.mock('./app.module', () => ({ AppModule: class {} }));

describe('server bootstrap', () => {
  let app: NestFastifyApplication | undefined;
  let moduleFixture: TestingModule;

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('PORT', '0');
    vi.stubEnv('JWT_SECRET', 'bind-address-test-secret');
    vi.stubEnv('SWAGGER_ENABLED', 'false');
  });

  afterEach(async () => {
    await app?.close();
    if (!app) await moduleFixture?.close();
    app = undefined;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  async function startServer() {
    const { NestFactory } = await import('@nestjs/core');
    const { ConfigModule } = await import('@nestjs/config');
    const { Logger } = await import('nestjs-pino');
    const { appConfig, authConfig } = await import('./config/config');
    const { validateEnv } = await import('./config/env.validation');

    moduleFixture = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, validate: validateEnv, load: [appConfig, authConfig] })],
      providers: [{ provide: Logger, useValue: { log: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(), verbose: vi.fn() } }],
    }).compile();
    const create = vi.spyOn(NestFactory, 'create').mockImplementation((_module, adapter) => {
      const fastifyAdapter = adapter as FastifyAdapter;
      fastifyAdapter.getInstance().get('/bind-probe', () => ({ ok: true }));
      fastifyAdapter.getInstance().post('/bind-probe', () => ({ changed: true }));
      app = moduleFixture.createNestApplication<NestFastifyApplication>(fastifyAdapter, { logger: false });
      vi.spyOn(app, 'listen');
      return Promise.resolve(app);
    });

    await import('./main');
    await vi.waitFor(() => {
      expect(create).toHaveBeenCalledOnce();
      expect(app?.getHttpServer().listening).toBe(true);
    });
    return app!;
  }

  it.each([
    { host: undefined, expected: '0.0.0.0' },
    { host: '', expected: '0.0.0.0' },
    { host: '127.0.0.1', expected: '127.0.0.1' },
    { host: ' 127.0.0.1 ', expected: '127.0.0.1' },
    { host: '::1', expected: '::1' },
  ])('starts the real bootstrap with HOST=$host on $expected', async ({ host, expected }) => {
    vi.stubEnv('HOST', host);
    const server = await startServer();

    const address = server.getHttpServer().address() as AddressInfo;
    expect(address.address).toBe(expected);
    expect(server.listen).toHaveBeenCalledWith('0', expected);
    const requestHost = expected === '::1' ? '[::1]' : '127.0.0.1';
    const response = await fetch(`http://${requestHost}:${address.port}/bind-probe`, { signal: AbortSignal.timeout(3000) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it.each([
    { nodeEnv: 'production', page: 'a sibling subdomain', origin: 'https://portal.example.com', site: 'same-site', status: 403 },
    { nodeEnv: 'production', page: 'APP_URL', origin: 'https://books.example.com', site: 'same-origin', status: 200 },
    { nodeEnv: 'production', page: 'CLIENT_URL', origin: 'https://reader.example.com', site: 'same-site', status: 200 },
    { nodeEnv: 'development', page: 'the separate development client', origin: 'http://localhost:6263', site: 'same-site', status: 200 },
  ])('answers a change sent from $page with $status in $nodeEnv', async ({ nodeEnv, origin, site, status }) => {
    vi.stubEnv('NODE_ENV', nodeEnv);
    vi.stubEnv('HOST', '127.0.0.1');
    vi.stubEnv('SETUP_BOOTSTRAP_TOKEN', 'bootstrap-test-token');
    vi.stubEnv('APP_URL', 'https://books.example.com/');
    vi.stubEnv('CLIENT_URL', 'https://reader.example.com/');
    const server = await startServer();

    const response = await server.inject({ method: 'POST', url: '/bind-probe', headers: { origin, 'sec-fetch-site': site } });

    expect(response.statusCode).toBe(status);
  });
});
