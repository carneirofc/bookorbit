import { ServiceUnavailableException } from '@nestjs/common';
import { compare, hash } from 'bcryptjs';

import { ConcurrencyLimiter } from './concurrency-limiter';

export const MAX_WAITING_PASSWORD_CHECKS = 10;
const RETRY_AFTER_SECONDS = 5;
const BCRYPT_ROUNDS = 12;

const oneCheckAtATime = new ConcurrencyLimiter(1);
let checksInProgress = 0;

export function checkPassword(password: string, passwordHash: string): Promise<boolean> {
  return inPasswordSlot(() => compare(password, passwordHash));
}

export function hashPassword(password: string): Promise<string> {
  return inPasswordSlot(() => hash(password, BCRYPT_ROUNDS));
}

async function inPasswordSlot<T>(work: () => Promise<T>): Promise<T> {
  if (checksInProgress > MAX_WAITING_PASSWORD_CHECKS) {
    throw new ServiceUnavailableException({
      message: 'Too many sign-ins are being checked right now. Try again in a few seconds.',
      errorCode: 'PASSWORD_CHECKS_BUSY',
      retryAfterSeconds: RETRY_AFTER_SECONDS,
    });
  }
  checksInProgress += 1;
  try {
    return await oneCheckAtATime.run(work);
  } finally {
    checksInProgress -= 1;
  }
}
