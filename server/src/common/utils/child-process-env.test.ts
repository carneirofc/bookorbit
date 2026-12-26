import { execFile } from 'child_process';
import { promisify } from 'util';

import { localToolEnv, networkToolEnv } from './child-process-env';

const SECRETS = ['JWT_SECRET', 'DATABASE_URL', 'SETUP_TOKEN', 'POSTGRES_PASSWORD', 'NODE_OPTIONS'];

describe('child process environment', () => {
  beforeEach(() => {
    for (const name of SECRETS) vi.stubEnv(name, 'server-only');
    vi.stubEnv('LANG', 'C.UTF-8');
    vi.stubEnv('HTTPS_PROXY', 'http://proxy.example:3128');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('gives a tool what it needs to run and nothing the server alone should know', () => {
    expect(localToolEnv()).toMatchObject({ PATH: process.env.PATH, LANG: 'C.UTF-8' });
    for (const name of [...SECRETS, 'HTTPS_PROXY']) expect(localToolEnv()).not.toHaveProperty(name);
  });

  it('adds only the proxy and certificate settings for a tool that uses the network', () => {
    expect(networkToolEnv()).toMatchObject({ PATH: process.env.PATH, HTTPS_PROXY: 'http://proxy.example:3128' });
    for (const name of SECRETS) expect(networkToolEnv()).not.toHaveProperty(name);
  });

  it('leaves the child without the secrets', async () => {
    const { stdout } = await promisify(execFile)(process.execPath, ['-p', 'JSON.stringify(Object.keys(process.env))'], { env: networkToolEnv() });

    expect(JSON.parse(stdout)).toContain('PATH');
    for (const name of SECRETS) expect(JSON.parse(stdout)).not.toContain(name);
  });
});
