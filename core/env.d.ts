// Globals that both browsers and Node provide, beyond ES2023. The core and the
// shared agent code are type-checked without DOM or Node types (tsconfig.core.json),
// so each global they use must be declared here deliberately, with only the parts
// they use. Add to this file only for APIs that browsers and Node both support.

declare function structuredClone<T>(value: T): T;

declare function setTimeout(callback: (...args: never[]) => void, milliseconds?: number): unknown;
declare function clearTimeout(timer: unknown): void;

declare const crypto: {
  randomUUID(): `${string}-${string}-${string}-${string}-${string}`;
};

declare class TextEncoder {
  encode(input?: string): Uint8Array;
}

declare class TextDecoder {
  constructor(label?: string, options?: { fatal?: boolean });
  decode(input?: Uint8Array): string;
}
