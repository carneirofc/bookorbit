import { compare } from 'bcryptjs';

import { ConcurrencyLimiter } from './concurrency-limiter';

const oneCheckAtATime = new ConcurrencyLimiter(1);

export function checkPassword(password: string, passwordHash: string): Promise<boolean> {
  return oneCheckAtATime.run(() => compare(password, passwordHash));
}
