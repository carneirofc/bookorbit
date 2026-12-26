let currentReader: ((line: string) => void) | null = null;

export function forwardSevenZipOutput(line: string): void {
  currentReader?.(line);
}

export function readSevenZipOutput(run: () => void, onLine: (line: string) => void): void {
  currentReader = onLine;
  try {
    run();
  } finally {
    currentReader = null;
  }
}
