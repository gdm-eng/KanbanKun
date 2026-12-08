/** 最近開いたプロジェクト（新しい順の ID）。ブラウザに保存し、上のメニューの一覧で使う */
const KEY = 'recentProjects';
// 削除・完了したものを除いても足りるように、表示する数より多めに残す
const KEEP = 20;

export function recentProjectIds(): number[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : [];
  } catch {
    return [];
  }
}

export function rememberProject(id: number) {
  try {
    localStorage.setItem(KEY, JSON.stringify([id, ...recentProjectIds().filter((x) => x !== id)].slice(0, KEEP)));
  } catch {
    /* 保存できなくても動作に影響しない */
  }
}
