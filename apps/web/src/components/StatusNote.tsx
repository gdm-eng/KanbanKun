import { useEffect, useRef } from 'react';
import { clearBlue, parseStatusNote, wrapBlue } from '@kanbankun/shared';
import { fmtDate } from './ui.tsx';

/** 進捗状況の説明を表示する。[[ ]] で囲んだところは青字 */
export function StatusNote({ note, className = '' }: { note: string; className?: string }) {
  return (
    <div className={`whitespace-pre-wrap break-words ${className}`}>
      {parseStatusNote(note).map((s, i) =>
        s.blue ? (
          <span key={i} className="font-medium text-blue-600">
            {s.text}
          </span>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </div>
  );
}

/** 「12/07 更新」のような更新日 */
export function StatusNoteDate({ at }: { at: string | null }) {
  if (!at) return null;
  return <span className="text-xs text-slate-400">{fmtDate(at.slice(0, 10))} 更新</span>;
}

/**
 * 進捗状況の説明の入力欄。選んだ部分を青字（[[ ]] で囲む）にするボタンと、青字をすべて戻すボタン付き。
 * 下に表示の見本を出す。autoFocus なら、開いたときに文章の末尾から書き始められるようにする。
 */
export function StatusNoteEditor({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!autoFocus || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollTop = el.scrollHeight;
  }, [autoFocus]);
  const markBlue = () => {
    const el = ref.current;
    if (!el) return;
    const r = wrapBlue(value, el.selectionStart, el.selectionEnd);
    onChange(r.note);
    // 書き換えたあとも、同じ文字を選んだままにする
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(r.start, r.end);
    });
  };
  const hasBlue = parseStatusNote(value).some((s) => s.blue);
  return (
    <div className="space-y-1">
      <textarea
        ref={ref}
        className="input min-h-28 font-mono text-sm"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={'例）\n・試作機の組立が完了。評価を開始\n・部品の納入が1週間遅れる見込み'}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-sm" onClick={markBlue} title="選んだ部分を [[ ]] で囲み、青字で表示します">
          <span className="font-medium text-blue-600">選んだ部分を青字に</span>
        </button>
        <button type="button" className="btn btn-sm" onClick={() => onChange(clearBlue(value))} disabled={!hasBlue}>
          青字をすべて戻す
        </button>
        <span className="text-xs text-slate-500">更新したところを青字にしておくと、変わった点が分かりやすくなります</span>
      </div>
      {hasBlue && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-2 text-sm">
          <div className="mb-1 text-xs text-slate-500">表示の見本</div>
          <StatusNote note={value} />
        </div>
      )}
    </div>
  );
}
