// Shared 7z-wasm singleton - one WASM instance for the server lifetime.
// The comic reader, metadata extraction and release archives all use this.

import { randomUUID } from 'crypto';

import { loadArchiveWasm } from './archive/archive-wasm';
import { forwardSevenZipOutput } from './sevenzip-output';

export interface SevenZipFS {
  filesystems: { NODEFS: unknown };
  mount(type: unknown, opts: { root: string }, mountpoint: string): unknown;
  unmount(mountpoint: string): void;
  open(path: string, flags: string): number;
  write(fd: number, buf: Uint8Array, offset: number, length: number): number;
  close(fd: number): void;
  mkdir(path: string): void;
  readdir(path: string): string[];
  readFile(path: string): Uint8Array;
  /** An entry's size and kind without reading it, which is what bounds an extraction. */
  stat(path: string): { mode: number; size: number };
  /** Like `stat`, but describes a symbolic link itself rather than what it points at. */
  lstat(path: string): { mode: number; size: number };
  /** Resolves a path; with `follow`, the returned path is the final target of any links. */
  lookupPath(path: string, opts?: { follow?: boolean }): { path: string };
  isDir(mode: number): boolean;
  isFile(mode: number): boolean;
  isLink(mode: number): boolean;
  unlink(path: string): void;
  rmdir(path: string): void;
}

export interface SevenZipModule {
  FS: SevenZipFS;
  callMain(args: string[]): void;
}

type SevenZipFactory = (options: {
  print: (line: string) => void;
  instantiateWasm: (imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) => void;
}) => Promise<SevenZipModule>;

interface SevenZipStack {
  emscripten_stack_get_current(): number;
  _emscripten_stack_restore(pointer: number): void;
}

function hasSevenZipStack(exports: object | undefined): exports is SevenZipStack {
  return exports !== undefined && 'emscripten_stack_get_current' in exports && '_emscripten_stack_restore' in exports;
}

let compiledWasm: WebAssembly.Module | null = null;

async function loadSevenZip(factory: SevenZipFactory): Promise<SevenZipModule> {
  const wasm = (compiledWasm ??= await WebAssembly.compile(await loadArchiveWasm('7z-wasm/7zz.wasm')));
  let stack: WebAssembly.Exports | undefined;
  const sevenZip = await factory({
    print: forwardSevenZipOutput,
    instantiateWasm: (imports, receive) => {
      const instance = new WebAssembly.Instance(wasm, imports);
      stack = instance.exports;
      receive(instance, wasm);
    },
  });
  if (!hasSevenZipStack(stack)) throw new Error('The 7z module does not export its stack');
  const freedStack = stack;
  const shared: SevenZipModule = {
    FS: sevenZip.FS,
    callMain: (args) => {
      try {
        runOnFreedStack(freedStack, () => sevenZip.callMain(args));
      } catch (error) {
        retire(shared);
        throw error;
      }
    },
  };
  return shared;
}

function retire(module: SevenZipModule): void {
  if (_instance !== module) return;
  _instance = null;
  _instancePromise = null;
}

function runOnFreedStack(stack: SevenZipStack, run: () => void): void {
  const pointer = stack.emscripten_stack_get_current();
  try {
    run();
  } finally {
    stack._emscripten_stack_restore(pointer);
  }
}

let _instance: SevenZipModule | null = null;
let _instancePromise: Promise<SevenZipModule> | null = null;

export async function getSevenZip(): Promise<SevenZipModule> {
  if (_instance) return _instance;

  if (!_instancePromise) {
    _instancePromise = import('7z-wasm')
      .then((mod) => loadSevenZip((mod.default ?? mod) as unknown as SevenZipFactory))
      .then((module) => {
        _instance = module;
        return module;
      })
      .catch((error) => {
        _instancePromise = null;
        throw error;
      });
  }
  return _instancePromise;
}

/**
 * A name for one caller's scratch directory in the shared WASM filesystem.
 *
 * There is one instance for the whole server, so two extractions running at once share a
 * filesystem: anything derived from the clock collides, and a collision means one of them removes
 * the other's tree while it is still being read.
 */
export function createSevenZipTempId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}
