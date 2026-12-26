function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Whether a stored credential for one address may still be sent to the other. An unreadable address never matches. */
export function isSameUrlOrigin(left: string | null | undefined, right: string | null | undefined): boolean {
  const origin = originOf(left);
  return origin !== null && origin === originOf(right);
}
