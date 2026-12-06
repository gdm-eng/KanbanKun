/**
 * 画面を置いているパスの頭（例: '/kanbankun'。一番上に置いているときは ''）。
 * サーバーが index.html に入れる <base href> から読む（環境変数 BASE_PATH で決まる）。
 * 開発中（Vite）は <base> がないので ''。
 */
export const BASE_PATH = (document.querySelector('base')?.getAttribute('href') ?? '/').replace(/\/+$/, '');

/** API の URL。location.origin を基準にする（URL に ID:パスワード@ が含まれていると相対パスの fetch が失敗するため） */
export const apiUrl = (path: string) => `${location.origin}${BASE_PATH}/api${path}`;
