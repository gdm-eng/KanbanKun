// 本番サーバー向けの配布用 zip を作る。
// 本番サーバーで npm install できなくても動くように、実行に必要な node_modules（exceljs とその依存）を同梱する。
//
//   npm run pack                # ビルドしてから release/ に zip を作る
//   npm run pack -- --no-build  # ビルド済みの dist をそのまま使う
//
// 中身は開発時と同じフォルダ構成（apps/server/dist, apps/web/dist, node_modules）なので、
// README の起動・ユーザー作成・NSSM のコマンドがそのまま使える。
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, cwd = root) => execSync(cmd, { cwd, stdio: 'inherit' });

if (!process.argv.includes('--no-build')) run('npm run build');

for (const p of ['apps/server/dist/index.js', 'apps/web/dist/index.html']) {
  if (!existsSync(join(root, p))) throw new Error(`${p} がありません。先に npm run build してください`);
}

// 名前: some-projects-scheduling-YYYYMMDD-<コミット>
const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const commit = execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim();
const dirty = execSync('git status --porcelain', { cwd: root }).toString().trim() !== '';
const name = `some-projects-scheduling-${date}-${commit}${dirty ? '-dirty' : ''}`;

const outDir = join(root, 'release');
const stage = join(outDir, name);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

// 1. ビルド成果物
cpSync(join(root, 'apps/server/dist'), join(stage, 'apps/server/dist'), { recursive: true });
cpSync(join(root, 'apps/web/dist'), join(stage, 'apps/web/dist'), { recursive: true });
// dist/index.js は ESM なので、"type": "module" の package.json が必要
writeFileSync(join(stage, 'apps/server/package.json'), JSON.stringify({ type: 'module' }, null, 2) + '\n');

// 2. 実行時の依存（バンドルから外している exceljs だけ）。開発で使っているのと同じバージョンを入れる
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const exceljsVersion = JSON.parse(readFileSync(join(root, 'node_modules/exceljs/package.json'), 'utf8')).version;
writeFileSync(
  join(stage, 'package.json'),
  JSON.stringify(
    {
      name: 'some-projects-scheduling',
      private: true,
      type: 'module',
      engines: rootPkg.engines,
      scripts: { start: 'node apps/server/dist/index.js' },
      dependencies: { exceljs: exceljsVersion },
    },
    null,
    2,
  ) + '\n',
);
run('npm install --omit=dev --no-audit --no-fund', stage);

// 3. ドキュメント
cpSync(join(root, 'README.md'), join(stage, 'README.md'));
writeFileSync(
  join(stage, 'VERSION.txt'),
  `${name}\ncommit: ${execSync('git rev-parse HEAD', { cwd: root }).toString().trim()}\nbuilt: ${new Date().toISOString()}\nnode (build): ${process.version}\n`,
);

// 4. zip（Windows 10 以降に入っている bsdtar は zip を作れる。Git Bash の GNU tar は作れないので、パスを明示する）
const zip = join(outDir, `${name}.zip`);
rmSync(zip, { force: true });
const tar = process.platform === 'win32' ? `"${join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')}"` : 'bsdtar';
run(`${tar} -a -c -f "${name}.zip" "${name}"`, outDir);
console.log(`\n作成しました: ${zip}`);
