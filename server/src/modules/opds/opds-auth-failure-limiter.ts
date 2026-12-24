import { Injectable } from '@nestjs/common';

import { CredentialFailureLimiter } from '../../common/utils/credential-failure-limiter';

export {
  CREDENTIAL_FAILURE_WINDOW_MS as OPDS_AUTH_FAILURE_WINDOW_MS,
  CREDENTIAL_MAX_IP_FAILURES as OPDS_AUTH_MAX_IP_FAILURES,
  CREDENTIAL_MAX_PAIR_FAILURES as OPDS_AUTH_MAX_PAIR_FAILURES,
  CREDENTIAL_MAX_TRACKED_KEYS as OPDS_AUTH_MAX_TRACKED_KEYS,
  CREDENTIAL_REMEMBER_SUCCESS_MS as OPDS_AUTH_REMEMBER_SUCCESS_MS,
} from '../../common/utils/credential-failure-limiter';

/** Limits failed OPDS sign-ins, with the username as the identity. */
@Injectable()
export class OpdsAuthFailureLimiter extends CredentialFailureLimiter {}
