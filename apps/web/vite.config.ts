import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react()],
    server: {
      port: 5173,
      // Proxy /api cùng origin cho local và Docker; bật xfwd để chuyển tiếp X-Forwarded-For
      // giúp API áp dụng giới hạn đăng nhập riêng theo IP từng client sau proxy tin cậy.
      proxy: {
        '/api': {
          target: env.API_PROXY_TARGET ?? 'http://localhost:3000',
          xfwd: true,
        },
      },
    },
  };
});
