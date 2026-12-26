import { Injectable } from '@nestjs/common';

import { CredentialFailureLimiter } from '../../../common/utils/credential-failure-limiter';

/** Limits guesses at the device ID, the only credential on the routes that carry no device token. */
@Injectable()
export class KoboDeviceIdFailureLimiter extends CredentialFailureLimiter {}
