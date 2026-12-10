/**
 * ユーザーの表示順。どの画面でもログイン ID の順にそろえる。
 * サーバーの SQL（ORDER BY login_id）と同じく、文字コードの順で比べる。
 */
export function compareLoginId(a: { login_id: string }, b: { login_id: string }): number {
  return a.login_id < b.login_id ? -1 : a.login_id > b.login_id ? 1 : 0;
}
