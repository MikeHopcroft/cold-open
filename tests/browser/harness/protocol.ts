/** Messages between the harness page and its worker. */

export interface Request {
  readonly id: number;
  readonly op: 'create' | 'open' | 'invoke' | 'crashedEdit' | 'inspect' | 'hash' | 'flush';
  readonly args: Record<string, unknown>;
}

export type Response =
  | { readonly id: number; readonly result: unknown }
  | { readonly id: number; readonly error: { readonly message: string; readonly code?: string } };
