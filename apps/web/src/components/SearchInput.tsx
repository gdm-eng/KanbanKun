import { useEffect, useRef, useState } from 'react';

/** 打つ手が止まってから、検索するまでの時間（ミリ秒） */
const DELAY = 300;

/**
 * 検索の入力欄。打っている文字はこの中で持ち、打ち終わってから onChange で伝える。
 * 1字ごとに伝えて value で書き戻すと、日本語の変換中に文字が確定したり消えたりするため。
 * 変換中は伝えない。変換を確定するか、手が止まるか、Enter を押すか、欄を離れたときに伝える。
 */
export function SearchInput({
  value,
  onChange,
  placeholder,
  className = '',
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const [text, setText] = useState(value);
  const composing = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  // 待っている間にほかの絞り込みが変わっても、それを消さないよう、伝えるときは最新の onChange を呼ぶ
  const latest = useRef({ value, onChange });
  useEffect(() => {
    latest.current = { value, onChange };
  });

  const cancel = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  const commit = (v: string) => {
    cancel();
    if (v !== latest.current.value) latest.current.onChange(v);
  };
  const schedule = (v: string) => {
    cancel();
    timer.current = window.setTimeout(() => commit(v), DELAY);
  };

  // 外から条件が変わったら（戻る、リンクなど）合わせる。打っている途中なら、打っているほうを残す
  useEffect(() => {
    if (!composing.current && timer.current === undefined) setText(value);
  }, [value]);
  // 画面を離れたら、待っている検索はやめる（移った先の URL を書き換えないように）
  useEffect(() => cancel, []);

  return (
    <input
      className={`input ${className}`}
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        if (!composing.current) schedule(e.target.value);
      }}
      onCompositionStart={() => {
        composing.current = true;
        cancel();
      }}
      onCompositionEnd={(e) => {
        composing.current = false;
        setText(e.currentTarget.value);
        schedule(e.currentTarget.value);
      }}
      onKeyDown={(e) => {
        // 変換を確定する Enter では検索しない（確定のあとの schedule に任せる）
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) commit(e.currentTarget.value);
      }}
      onBlur={(e) => {
        composing.current = false;
        commit(e.currentTarget.value);
      }}
    />
  );
}
