import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  // 共有パッケージ・依存はすべて1ファイルにまとめ、サーバーには dist と web/dist を置くだけで動くようにする
  noExternal: [/.*/],
  external: ['node:sqlite'],
  // node:sqlite は 'node:' 接頭辞なしでは読み込めないので、接頭辞を外さない
  removeNodeProtocol: false,
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  clean: true,
});
