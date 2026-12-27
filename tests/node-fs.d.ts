// Minimal declaration so tests can read fixture files without adding @types/node.
declare module 'node:fs' {
  export function readFileSync(path: string | URL): Uint8Array;
}
