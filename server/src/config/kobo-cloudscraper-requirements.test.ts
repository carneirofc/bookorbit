import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

const requirements = readFileSync(join(__dirname, '../../requirements/kobo-cloudscraper.txt'), 'utf8');
const packages = requirements
  .replace(/\\\n/g, ' ')
  .split('\n')
  .filter((line) => line.trim() !== '');

function installCommand(file: string): string {
  return readFileSync(join(__dirname, '../../..', file), 'utf8');
}

describe('Kobo cloudscraper requirements', () => {
  it('pins every package to one version and its checksums', () => {
    expect(packages.length).toBeGreaterThan(1);
    for (const line of packages) {
      expect(line).toMatch(/^[a-z0-9-]+==[\w.]+ .*--hash=sha256:[0-9a-f]{64}/);
    }
  });

  it('leaves out js2py, which lets the script it runs take over the process (CVE-2024-28397)', () => {
    expect(packages.filter((line) => /^(js2py|pyjsparser)\b/i.test(line))).toEqual([]);
  });

  it.each(['Dockerfile', 'server/src/scripts/setup-kobo-cloudscraper.ts'])('makes %s install nothing beyond the list', (file) => {
    expect(installCommand(file)).toContain('--no-deps');
    expect(installCommand(file)).toContain('--require-hashes');
  });
});
