import { BadRequestException } from '@nestjs/common';
import { isSameUrlOrigin, type RequestCredentialErrorCode } from '@bookorbit/types';

const ADDRESS_CHANGED: RequestCredentialErrorCode = 'REQUEST_CREDENTIAL_ADDRESS_CHANGED';

export function assertSecretStaysOnServer(savedUrl: string, url: string): void {
  if (!isSameUrlOrigin(savedUrl, url)) throw secretWouldMove();
}

export function assertSecretStaysOnHost(savedHost: string, host: string): void {
  if (normalizeHost(savedHost) !== normalizeHost(host)) throw secretWouldMove();
}

function normalizeHost(host: string): string {
  return host.trim().toLowerCase();
}

function secretWouldMove(): BadRequestException {
  return new BadRequestException({
    message: 'The saved credential is only sent to the server it was entered for. Enter it again to use it with this address, or remove it.',
    errorCode: ADDRESS_CHANGED,
  });
}
