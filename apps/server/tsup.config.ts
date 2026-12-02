import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  // 共有パッケージ・依存は1ファイルにまとめる。exceljs だけは内部で動的に require するため
  // まとめずに node_modules から読み込む（本番用 zip には scripts/pack.mjs が同梱する）
  noExternal: [/^(?!exceljs$)/],
  external: ['node:sqlite', 'exceljs'],
  // node:sqlite は 'node:' 接頭辞なしでは読み込めないので、接頭辞を外さない
  removeNodeProtocol: false,
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  clean: true,
});
