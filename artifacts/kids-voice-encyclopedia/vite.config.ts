import fs from 'node:fs';
import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

import runtimeErrorOverlay from '@replit/vite-plugin-runtime-error-modal';

const rawPort = process.env.PORT;

if (!rawPort) {
  throw new Error(
    'PORT environment variable is required but was not provided.',
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH;

if (!basePath) {
  throw new Error(
    'BASE_PATH environment variable is required but was not provided.',
  );
}

/** ビルド成果物に version.json を置く（アプリ側の自動更新チェック用）。 */
function appVersionFile() {
  let outDir = 'dist';
  let root = process.cwd();
  return {
    name: 'app-version-file',
    configResolved(config: { build: { outDir: string }; root: string }) {
      outDir = config.build.outDir;
      root = config.root;
    },
    closeBundle() {
      try {
        const source = fs.readFileSync(path.join(root, 'src/lib/version.ts'), 'utf8');
        const match = source.match(/APP_VERSION\s*=\s*'([^']+)'/);
        if (!match) return;
        fs.writeFileSync(path.join(outDir, 'version.json'), `${JSON.stringify({ version: match[1] })}\n`);
      } catch {
        // バージョンファイルは自動更新の補助なので、失敗してもビルドは止めない。
      }
    },
  };
}

export default defineConfig({
  base: basePath,
  plugins: [
    appVersionFile(),
    react(),
    tailwindcss(),
    runtimeErrorOverlay(),
    ...(process.env.NODE_ENV !== 'production' &&
    process.env.REPL_ID !== undefined
      ? [
          await import('@replit/vite-plugin-cartographer').then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, '..'),
            }),
          ),
          await import('@replit/vite-plugin-dev-banner').then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@assets': path.resolve(
        import.meta.dirname,
        '..',
        '..',
        'attached_assets',
      ),
    },
    dedupe: ['react', 'react-dom'],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  worker: { format: 'es' },
  server: {
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    fs: {
      strict: true,
    },
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
