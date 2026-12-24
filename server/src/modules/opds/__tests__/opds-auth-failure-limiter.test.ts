import {
  OPDS_AUTH_FAILURE_WINDOW_MS,
  OPDS_AUTH_MAX_IP_FAILURES,
  OPDS_AUTH_MAX_PAIR_FAILURES,
  OPDS_AUTH_MAX_TRACKED_KEYS,
  OpdsAuthFailureLimiter,
} from '../opds-auth-failure-limiter';

describe('OpdsAuthFailureLimiter', () => {
  let limiter: OpdsAuthFailureLimiter;

  beforeEach(() => {
    vi.useFakeTimers();
    limiter = new OpdsAuthFailureLimiter();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function fail(times: number, address: string | null = '1.1.1.1', username = 'reader') {
    for (let i = 0; i < times; i++) limiter.recordFailure(address, username);
  }

  it('blocks a name from one address at the limit, whatever its case, and says how long to wait', () => {
    fail(OPDS_AUTH_MAX_PAIR_FAILURES - 1);
    expect(limiter.blockedRetryAfterSeconds('1.1.1.1', 'reader')).toBeNull();
    fail(1);
    expect(limiter.blockedRetryAfterSeconds('1.1.1.1', ' READER ')).toBe(60);
  });

  it('does not let one address lock the name out for another', () => {
    fail(OPDS_AUTH_MAX_PAIR_FAILURES);
    expect(limiter.blockedRetryAfterSeconds('2.2.2.2', 'reader')).toBeNull();
  });

  it('blocks an address that spreads guesses over many names, and a success does not reset it', () => {
    for (let i = 0; i < OPDS_AUTH_MAX_IP_FAILURES; i++) limiter.recordFailure('1.1.1.1', `user-${i}`);
    limiter.clearSuccess('1.1.1.1', 'user-0');
    expect(limiter.blockedRetryAfterSeconds('1.1.1.1', 'someone-else')).not.toBeNull();
  });

  it('clears the pair on success', () => {
    fail(OPDS_AUTH_MAX_PAIR_FAILURES - 1);
    limiter.clearSuccess('1.1.1.1', 'reader');
    fail(1);
    expect(limiter.blockedRetryAfterSeconds('1.1.1.1', 'reader')).toBeNull();
  });

  it('unblocks when the window ends', () => {
    fail(OPDS_AUTH_MAX_PAIR_FAILURES);
    vi.advanceTimersByTime(OPDS_AUTH_FAILURE_WINDOW_MS);
    expect(limiter.blockedRetryAfterSeconds('1.1.1.1', 'reader')).toBeNull();
  });

  it('counts an IPv6 network as one address, since one client can use all of it', () => {
    for (let i = 1; i <= OPDS_AUTH_MAX_PAIR_FAILURES; i++) fail(1, `2001:db8:1:2::${i.toString(16)}`);
    expect(limiter.blockedRetryAfterSeconds('2001:db8:1:2:aaaa:bbbb:cccc:dddd', 'reader')).not.toBeNull();
    expect(limiter.blockedRetryAfterSeconds('2001:db8:1:3::1', 'reader')).toBeNull();
  });

  it.each([
    ['::ffff:1.1.1.1', '::ffff:2.2.2.2'],
    ['::ffff:101:101', '::ffff:202:202'],
  ])('keeps IPv4 clients written as IPv6 apart: %s and %s', (blocked, other) => {
    fail(OPDS_AUTH_MAX_PAIR_FAILURES, blocked);
    expect(limiter.blockedRetryAfterSeconds(blocked, 'reader')).not.toBeNull();
    expect(limiter.blockedRetryAfterSeconds(other, 'reader')).toBeNull();
  });

  it('still counts requests without a known address', () => {
    fail(OPDS_AUTH_MAX_PAIR_FAILURES, null);
    expect(limiter.blockedRetryAfterSeconds(null, 'reader')).not.toBeNull();
  });

  it('drops the oldest entry once the tracking cap is reached', () => {
    fail(OPDS_AUTH_MAX_PAIR_FAILURES, '9.9.9.9');
    for (let i = 0; i < OPDS_AUTH_MAX_TRACKED_KEYS; i++) limiter.recordFailure(`ip-${i}`, 'x');
    expect(limiter.blockedRetryAfterSeconds('9.9.9.9', 'reader')).toBeNull();
  });
});
