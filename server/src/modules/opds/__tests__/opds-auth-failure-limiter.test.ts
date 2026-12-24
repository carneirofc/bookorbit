import {
  OPDS_AUTH_FAILURE_WINDOW_MS,
  OPDS_AUTH_MAX_IP_FAILURES,
  OPDS_AUTH_MAX_PAIR_FAILURES,
  OPDS_AUTH_MAX_TRACKED_KEYS,
  OPDS_AUTH_REMEMBER_SUCCESS_MS,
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
    limiter.recordSuccess('1.1.1.1', 'user-0');
    expect(limiter.blockedRetryAfterSeconds('1.1.1.1', 'someone-else')).not.toBeNull();
  });

  it('clears the pair on success', () => {
    fail(OPDS_AUTH_MAX_PAIR_FAILURES - 1);
    limiter.recordSuccess('1.1.1.1', 'reader');
    fail(1);
    expect(limiter.blockedRetryAfterSeconds('1.1.1.1', 'reader')).toBeNull();
  });

  describe('when every client shares the address of a proxy', () => {
    function blockAddress() {
      for (let i = 0; i < OPDS_AUTH_MAX_IP_FAILURES; i++) fail(1, '10.0.0.1', `guess-${i}`);
    }

    it('lets a name that signed in from there recently past the limit of the address', () => {
      limiter.recordSuccess('10.0.0.1', 'reader');
      blockAddress();
      expect(limiter.blockedRetryAfterSeconds('10.0.0.1', ' READER ')).toBeNull();
      expect(limiter.blockedRetryAfterSeconds('10.0.0.1', 'stranger')).toBe(60);
    });

    it('still limits guesses at that name', () => {
      limiter.recordSuccess('10.0.0.1', 'reader');
      blockAddress();
      fail(OPDS_AUTH_MAX_PAIR_FAILURES, '10.0.0.1');
      expect(limiter.blockedRetryAfterSeconds('10.0.0.1', 'reader')).toBe(60);
    });

    it('does not let the requests of the real reader refill the guesses of an attacker', () => {
      limiter.recordSuccess('10.0.0.1', 'reader');
      blockAddress();
      let guesses = 0;
      while (guesses < 100 && limiter.blockedRetryAfterSeconds('10.0.0.1', 'reader') === null) {
        fail(1, '10.0.0.1');
        guesses += 1;
        limiter.recordSuccess('10.0.0.1', 'reader');
      }
      expect(guesses).toBe(OPDS_AUTH_MAX_PAIR_FAILURES);
    });

    it('counts guesses at that name against the address', () => {
      limiter.recordSuccess('10.0.0.1', 'reader');
      for (let i = 0; i < OPDS_AUTH_MAX_IP_FAILURES; i++) fail(1, '10.0.0.1');
      expect(limiter.blockedRetryAfterSeconds('10.0.0.1', 'stranger')).toBe(60);
    });

    it('does not extend the exception to another address, or past its time', () => {
      limiter.recordSuccess('10.0.0.2', 'reader');
      blockAddress();
      expect(limiter.blockedRetryAfterSeconds('10.0.0.1', 'reader')).toBe(60);

      limiter.recordSuccess('10.0.0.1', 'reader');
      vi.advanceTimersByTime(OPDS_AUTH_REMEMBER_SUCCESS_MS);
      blockAddress();
      expect(limiter.blockedRetryAfterSeconds('10.0.0.1', 'reader')).toBe(60);
    });

    it('remembers a bounded number of names and forgets the one unused for longest', () => {
      limiter.recordSuccess('10.0.0.1', 'idle');
      limiter.recordSuccess('10.0.0.1', 'reader');
      for (let i = 0; i < OPDS_AUTH_MAX_TRACKED_KEYS - 2; i++) limiter.recordSuccess('10.0.0.1', `user-${i}`);
      limiter.recordSuccess('10.0.0.1', 'reader');
      limiter.recordSuccess('10.0.0.1', 'newcomer');
      blockAddress();
      expect(limiter.blockedRetryAfterSeconds('10.0.0.1', 'idle')).toBe(60);
      expect(limiter.blockedRetryAfterSeconds('10.0.0.1', 'reader')).toBeNull();
    });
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
