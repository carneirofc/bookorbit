import ms from 'ms';

type Duration = `${number}${'s' | 'm' | 'h' | 'd'}`;

export function isDuration(value: string): value is Duration {
  return /^[1-9]\d*[smhd]$/.test(value);
}

export function parseOptionalDurationMs(value: string | undefined): number | undefined {
  const duration = value?.trim();
  return duration && isDuration(duration) ? ms(duration) : undefined;
}
