import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // アセットを相対パスで参照する。サーバーが index.html に <base href="<BASE_PATH>/"> を入れるので、
  // http://サーバー/ でも http://サーバー/kanbankun/ でも同じビルドのまま動く
  base: './',
  server: {
    port: 5173,
    // 開発中は API をサーバー（3000番）に転送する
    proxy: { '/api': 'http://localhost:3000' },
  },
});
