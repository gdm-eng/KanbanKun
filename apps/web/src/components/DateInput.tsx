import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { composeDate, parseLooseDate, typeDigit, typeSeparator, type DateSegment } from '@kanbankun/shared';

const SEGS: DateSegment[] = ['y', 'm', 'd'];
const PLACEHOLDER: Record<DateSegment, string> = { y: '年', m: '月', d: '日' };
const WIDTH: Record<DateSegment, string> = { y: 'w-[4.5ch]', m: 'w-[2.5ch]', d: 'w-[2.5ch]' };

type Parts = Record<DateSegment, string>;

function split(value: string): Parts {
  const [y = '', m = '', d = ''] = value ? value.split('-') : [];
  return { y, m, d };
}

/** 欄を離れたときの見た目にそろえる（1桁の月・日は0を付け、2桁の年は20xx年に） */
function tidy(p: Parts): Parts {
  return {
    y: p.y.length === 2 ? `20${p.y}` : p.y,
    m: p.m.length === 1 && p.m !== '0' ? `0${p.m}` : p.m,
    d: p.d.length === 1 && p.d !== '0' ? `0${p.d}` : p.d,
  };
}

const toHalf = (s: string) => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

/**
 * 日付の入力欄。ブラウザ標準の日付欄の代わりに使う（値は 'YYYY-MM-DD'、日付になっていなければ ''）。
 * 年は4桁、月・日はこれ以上入らないと決まったら次の欄へ自動で移り、「/」でも次へ移る。
 * 右のボタンでカレンダーから選べる。必須・最小値の確認は、裏に置いた標準の日付欄にさせる。
 */
export function DateInput({
  value,
  onChange,
  onBlur,
  min,
  required,
  disabled,
  className = '',
  'aria-label': ariaLabel,
}: {
  value: string;
  onChange?: (value: string) => void;
  /** 欄全体から離れたとき。その時点の値を渡す */
  onBlur?: (value: string) => void;
  min?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}) {
  const [parts, setParts] = useState<Parts>(() => split(value));
  const refs = { y: useRef<HTMLInputElement>(null), m: useRef<HTMLInputElement>(null), d: useRef<HTMLInputElement>(null) };
  const native = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  // 最後に親へ渡した値。入力の途中（親には '' を渡している）で、親の値に合わせて消してしまわないように使う
  const emitted = useRef(value);

  useEffect(() => {
    if (value === emitted.current) return;
    emitted.current = value;
    setParts(split(value));
  }, [value]);

  const current = composeDate(parts.y, parts.m, parts.d) ?? '';

  const update = (next: Parts) => {
    setParts(next);
    // 年は4桁そろうまで日付にしない（打っている途中の「20」を2020年として扱わないように）
    const v = (next.y.length === 4 || (!next.y && !next.m && !next.d) ? composeDate(next.y, next.m, next.d) : null) ?? '';
    if (v !== emitted.current) {
      emitted.current = v;
      onChange?.(v);
    }
  };

  const focus = (seg: DateSegment) => {
    const el = refs[seg].current;
    if (!el) return;
    el.focus();
    el.select();
  };
  const neighbor = (seg: DateSegment, step: 1 | -1) => SEGS[SEGS.indexOf(seg) + step];

  const apply = (seg: DateSegment, r: { value: string; next: boolean } | null, base = parts) => {
    if (!r) return;
    update({ ...base, [seg]: r.value });
    const n = neighbor(seg, 1);
    if (r.next && n) focus(n);
  };

  const onKeyDown = (seg: DateSegment) => (e: KeyboardEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const cur = parts[seg];
    // 選んだ状態で打つと、選んだ分を消してから入れる（標準の欄と同じ）
    const selectedAll = el.selectionStart === 0 && el.selectionEnd === el.value.length && el.value.length > 0;
    const k = toHalf(e.key);
    if (/^\d$/.test(k)) {
      e.preventDefault();
      apply(seg, typeDigit(seg, selectedAll ? '' : cur, k, parts.y, parts.m));
    } else if (['/', '-', '.', ' ', '／'].includes(e.key) || e.code === 'Slash' || e.code === 'NumpadDivide') {
      e.preventDefault();
      const r = typeSeparator(seg, cur);
      if (r) apply(seg, r);
    } else if (e.key === 'Backspace' && (cur === '' || selectedAll)) {
      e.preventDefault();
      if (cur) update({ ...parts, [seg]: '' });
      else {
        const p = neighbor(seg, -1);
        if (p) focus(p);
      }
    } else if (e.key === 'ArrowLeft' && el.selectionStart === 0) {
      const p = neighbor(seg, -1);
      if (p) {
        e.preventDefault();
        focus(p);
      }
    } else if (e.key === 'ArrowRight' && el.selectionEnd === el.value.length) {
      const n = neighbor(seg, 1);
      if (n) {
        e.preventDefault();
        focus(n);
      }
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      // 上下の矢印で1つずつ増減する（標準の欄と同じ）
      e.preventDefault();
      const step = e.key === 'ArrowUp' ? 1 : -1;
      const n = Number(cur);
      const v =
        seg === 'y'
          ? String(cur.length === 4 ? n + step : new Date().getFullYear())
          : String(cur ? ((n - 1 + step + (seg === 'm' ? 12 : 31)) % (seg === 'm' ? 12 : 31)) + 1 : 1).padStart(2, '0');
      update({ ...parts, [seg]: v });
      setTimeout(() => refs[seg].current?.select());
    } else if (e.key === 'Enter') {
      el.blur();
    }
  };

  /**
   * キーで拾えなかった入力（日本語入力の確定・自動入力など）。何文字かまとめて来ることがあるので、
   * 打ったときと同じ決まりで1文字ずつ入れ、あふれた分は次の欄へ回す
   */
  const onInput = (seg: DateSegment) => (text: string) => {
    const t = toHalf(text);
    const whole = parseLooseDate(t);
    if (whole) {
      update(split(whole));
      return;
    }
    const next = { ...parts, [seg]: '' };
    let at: DateSegment = seg;
    for (const ch of t) {
      const r = /\d/.test(ch) ? typeDigit(at, next[at], ch, next.y, next.m) : /[/\-. ]/.test(ch) ? typeSeparator(at, next[at]) : null;
      if (!r) continue;
      next[at] = r.value;
      const n = neighbor(at, 1);
      if (r.next && n) {
        at = n;
        next[at] = '';
      }
    }
    // 数字以外を打っただけなら何もしない
    if (at === seg && next[seg] === parts[seg]) return;
    // 移った先の欄は、打ち始めるまで元の値を残す
    if (at !== seg && next[at] === '') next[at] = parts[at];
    update(next);
    if (at !== seg) focus(at);
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const v = parseLooseDate(e.clipboardData.getData('text'));
    if (!v) return;
    e.preventDefault();
    update(split(v));
  };

  const onWrapBlur = () => {
    // フォーカスが欄の中で移っただけなら何もしない
    setTimeout(() => {
      if (wrap.current?.contains(document.activeElement)) return;
      // 2桁の年はここで20xx年にする
      const t = tidy(parts);
      update(t);
      onBlur?.(composeDate(t.y, t.m, t.d) ?? '');
    });
  };

  return (
    <div
      ref={wrap}
      role="group"
      aria-label={ariaLabel}
      onBlur={onWrapBlur}
      className={`input relative flex items-center tabular-nums focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500 ${disabled ? 'bg-slate-100 text-slate-400' : ''} ${className}`}
      onMouseDown={(e) => {
        // 欄の余白を押したら、空いている最初の欄へ
        if (e.target === e.currentTarget && !disabled) {
          e.preventDefault();
          focus(SEGS.find((s) => !parts[s]) ?? 'y');
        }
      }}
    >
      {SEGS.map((seg, i) => (
        <span key={seg} className="flex items-center">
          {i > 0 && <span className="px-0.5 text-slate-400">/</span>}
          <input
            ref={refs[seg]}
            className={`${WIDTH[seg]} bg-transparent text-center outline-none placeholder:text-slate-400`}
            inputMode="numeric"
            autoComplete="off"
            placeholder={PLACEHOLDER[seg]}
            value={parts[seg]}
            disabled={disabled}
            aria-label={PLACEHOLDER[seg]}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={onKeyDown(seg)}
            onChange={(e) => onInput(seg)(e.target.value)}
            onPaste={onPaste}
          />
        </span>
      ))}
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        className="ml-auto shrink-0 rounded p-0.5 pl-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
        title="カレンダーから選ぶ"
        aria-label="カレンダーから選ぶ"
        onClick={() => {
          try {
            native.current?.showPicker();
          } catch {
            native.current?.focus();
          }
        }}
      >
        <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
          <rect x="2" y="3" width="12" height="11" rx="1.5" />
          <path d="M2 6.5h12M5 1.5v3M11 1.5v3" />
        </svg>
      </button>
      {/* カレンダーの表示と、フォームの必須・最小値の確認だけに使う標準の日付欄 */}
      <input
        ref={native}
        type="date"
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
        value={current}
        min={min}
        required={required}
        disabled={disabled}
        onChange={(e) => {
          update(split(e.target.value));
          onBlur?.(e.target.value);
        }}
        onInvalid={() => focus(SEGS.find((s) => !parts[s]) ?? 'y')}
      />
    </div>
  );
}
