import { Injectable } from '@nestjs/common';

import { CredentialFailureLimiter } from '../../common/utils/credential-failure-limiter';

export {
  CREDENTIAL_FAILURE_WINDOW_MS as KOREADER_AUTH_FAILURE_WINDOW_MS,
  CREDENTIAL_MAX_IP_FAILURES as KOREADER_AUTH_MAX_IP_FAILURES,
  CREDENTIAL_MAX_PAIR_FAILURES as KOREADER_AUTH_MAX_PAIR_FAILURES,
  CREDENTIAL_MAX_TRACKED_KEYS as KOREADER_AUTH_MAX_TRACKED_KEYS,
} from '../../common/utils/credential-failure-limiter';

/** Limits failed KOReader sign-ins, with the username as the identity. */
@Injectable()
export class KoreaderAuthFailureLimiter extends CredentialFailureLimiter {}
