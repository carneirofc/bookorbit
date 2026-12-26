import { statfs } from 'fs/promises';

const RESERVE_MAX_BYTES = 1024 * 1024 * 1024;
const RESERVE_RATIO = 0.05;

export async function spendableBytes(folder: string): Promise<number> {
  const volume = await statfs(folder, { bigint: true }).catch(() => null);
  if (!volume?.blocks) return Number.POSITIVE_INFINITY;
  const reserve = Math.min(Number(volume.blocks * volume.bsize) * RESERVE_RATIO, RESERVE_MAX_BYTES);
  return Math.max(0, Number(volume.bavail * volume.bsize) - reserve);
}
