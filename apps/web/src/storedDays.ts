import { useState } from 'react';

/** 日数の選択をブラウザに覚えておく（カンバンの完了列・未着手列の期間、マイガントの完了の期間） */
export function useStoredDays(key: string, options: readonly number[], defaultDays: number) {
  const [days, setDays] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem(key) ?? defaultDays);
      return options.includes(v) ? v : defaultDays;
    } catch {
      return defaultDays;
    }
  });
  const change = (v: number) => {
    setDays(v);
    try {
      localStorage.setItem(key, String(v));
    } catch {
      /* 保存できなくても動作に影響しない */
    }
  };
  return [days, change] as const;
}
