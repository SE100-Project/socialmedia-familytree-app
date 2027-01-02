import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const DEMO_FAMILY_DIR = resolve(__dirname, 'demo-assets/family');
const DEMO_MIME_TYPES: Record<string, string> = {
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Chỉ phục vụ / đóng gói ảnh mẫu `demo-assets/family/*.webp` khi chạy ở chế độ mock (`VITE_USE_MOCK=true`
 * hoặc `--mode mock`). Bản build production chỉ copy `public/` (gồm `family/mark.svg`).
 */
function demoFamilyAssetsPlugin(enabled: boolean): Plugin {
  let outDir = resolve(__dirname, 'dist');
  return {
    name: 'demo-family-assets',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      if (!enabled) return;
      server.middlewares.use('/family', (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        const cleanPath = (req.url ?? '').split('?')[0];
        const fileName = basename(cleanPath);
        if (!fileName || cleanPath !== `/${fileName}`) return next();
        const filePath = resolve(DEMO_FAMILY_DIR, fileName);
        if (!existsSync(filePath) || !statSync(filePath).isFile()) return next();
        const contentType = DEMO_MIME_TYPES[extname(fileName).toLowerCase()];
        if (contentType) res.setHeader('Content-Type', contentType);
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        res.end(readFileSync(filePath));
      });
    },
    closeBundle() {
      if (!enabled || !existsSync(DEMO_FAMILY_DIR)) return;
      const targetDir = resolve(outDir, 'family');
      mkdirSync(targetDir, { recursive: true });
      for (const fileName of readdirSync(DEMO_FAMILY_DIR)) {
        copyFileSync(resolve(DEMO_FAMILY_DIR, fileName), resolve(targetDir, fileName));
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const includeDemoAssets = mode === 'mock' || env.VITE_USE_MOCK === 'true';
  return {
    plugins: [react(), demoFamilyAssetsPlugin(includeDemoAssets)],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            const normalized = id.replace(/\\/g, '/');
            if (!normalized.includes('/node_modules/')) return undefined;
            if (
              normalized.includes('/node_modules/@xyflow/') ||
              normalized.includes('/node_modules/dagre') ||
              normalized.includes('/node_modules/@dagrejs/') ||
              normalized.includes('/node_modules/d3-')
            ) {
              return 'vendor-flow';
            }
            if (
              normalized.includes('/node_modules/react/') ||
              normalized.includes('/node_modules/react-dom/') ||
              normalized.includes('/node_modules/react-router/') ||
              normalized.includes('/node_modules/react-router-dom/') ||
              normalized.includes('/node_modules/scheduler/')
            ) {
              return 'vendor-react';
            }
            if (normalized.includes('/node_modules/@tanstack/')) return 'vendor-query';
            if (
              normalized.includes('/node_modules/socket.io-client/') ||
              normalized.includes('/node_modules/engine.io-client/')
            ) {
              return 'vendor-socket';
            }
            if (normalized.includes('/node_modules/lucide-react/')) return 'vendor-icons';
            return undefined;
          },
        },
      },
    },
    server: {
      port: 5173,
      // Proxy /api cùng origin cho local và Docker; bật xfwd để chuyển tiếp X-Forwarded-For
      // giúp API áp dụng giới hạn đăng nhập riêng theo IP từng client sau proxy tin cậy.
      proxy: {
        '/api': {
          target: env.API_PROXY_TARGET ?? 'http://localhost:3000',
          xfwd: true,
        },
        '/socket.io': {
          target: env.API_PROXY_TARGET ?? 'http://localhost:3000',
          ws: true,
          xfwd: true,
        },
      },
    },
    test: {
      environment: 'happy-dom',
      include: ['src/**/*.test.{ts,tsx}'],
      setupFiles: ['./src/test-setup.ts'],
    },
  };
});
