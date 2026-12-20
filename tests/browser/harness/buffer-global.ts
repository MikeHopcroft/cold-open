import { Buffer } from 'buffer';

// isomorphic-git's browser build uses Node's Buffer as a global. Import this
// module before isomorphic-git, so the global exists when it loads.
(globalThis as { Buffer?: unknown }).Buffer ??= Buffer;
