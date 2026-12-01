import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // 開発中は API をサーバー（3000番）に転送する
    proxy: { '/api': 'http://localhost:3000' },
  },
});
