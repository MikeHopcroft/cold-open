import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Serves the core-in-the-browser harness for tests/browser/core.spec.ts.
export default defineConfig({
  root: fileURLToPath(new URL('./harness', import.meta.url)),
  server: {
    host: '127.0.0.1',
    // The worker imports core/ and fixtures/ from the repository root.
    fs: { allow: [fileURLToPath(new URL('../../', import.meta.url))] },
  },
  worker: { format: 'es' },
});
