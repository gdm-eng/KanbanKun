// 本番サーバー向けの配布用 zip を作る。
// 本番サーバーで npm install できなくても動くように、実行に必要な node_modules（exceljs とその依存）を同梱する。
//
//   npm run pack                # ビルドしてから release/ に zip を作る
//   npm run pack -- --no-build  # ビルド済みの dist をそのまま使う
//
// 中身は開発時と同じフォルダ構成（apps/server/dist, apps/web/dist, node_modules）なので、
// README の起動・ユーザー作成・NSSM のコマンドがそのまま使える。
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
cpSync(join(root, 'LICENSE'), join(stage, 'LICENSE'));
writeFileSync(join(stage, 'THIRD-PARTY-NOTICES.txt'), thirdPartyNotices());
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

// zip に入るサードパーティ製ライブラリの著作権表示とライセンス本文をまとめる。
// 対象は (a) 開発環境の本番用依存（dev でないもの。画面とサーバーのバンドルに入る React・Hono・zod など）と
// (b) zip に同梱する node_modules（exceljs とその依存）。バンドルに実際に入らなかったものが混ざっても害はないので、多めに拾う。
function thirdPartyNotices() {
  const pkgs = new Map(); // "name@version" -> パッケージのフォルダ
  for (const base of [root, stage]) {
    const lock = JSON.parse(readFileSync(join(base, 'package-lock.json'), 'utf8')).packages;
    for (const [key, info] of Object.entries(lock)) {
      if (!key.includes('node_modules/') || info.link || info.dev || info.devOptional) continue;
      const dir = join(base, key);
      if (!existsSync(join(dir, 'package.json'))) continue; // 別の OS 向けの optional など、入っていないもの
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      if (pkg.name?.startsWith('@sps/')) continue;
      pkgs.set(`${pkg.name}@${pkg.version}`, dir);
    }
  }

  const sections = [...pkgs.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, dir]) => {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      const license =
        typeof pkg.license === 'string'
          ? pkg.license
          : (pkg.license?.type ?? pkg.licenses?.map((l) => l.type ?? l).join(' OR ') ?? '記載なし');
      const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
      const author = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
      const files = readdirSync(dir)
        .filter((f) => /^(licen[cs]e|copying|notice)/i.test(f) && statSync(join(dir, f)).isFile())
        .sort();
      const head = [`${id}`, `License: ${license}`];
      if (author) head.push(`Author: ${author}`);
      if (repo ?? pkg.homepage) head.push(`Source: ${repo ?? pkg.homepage}`);
      const body = files.length
        ? files.map((f) => readFileSync(join(dir, f), 'utf8').trim()).join('\n\n')
        : '（パッケージにライセンス本文のファイルが含まれていません。上記のライセンス表記のみ記載します）';
      return `${head.join('\n')}\n\n${body}`;
    });

  const rule = '\n\n' + '-'.repeat(78) + '\n\n';
  return (
    'THIRD-PARTY SOFTWARE NOTICES\n\n' +
    'この配布物には、以下のサードパーティ製ソフトウェアが含まれています。\n' +
    'This distribution includes the following third-party software.\n' +
    `(${sections.length} packages)` +
    rule +
    sections.join(rule) +
    '\n'
  );
}
