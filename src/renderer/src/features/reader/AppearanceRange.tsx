import { useEffect, useRef, useState } from "react";
type Props = { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange(value: number): void };

export function AppearanceRange({ label, value, min, max, step, unit = "", onChange }: Props) {
  const [draft, setDraft] = useState(String(value));
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setDraft(String(Number(value.toFixed(2)))); }, [value]);
  const change = (raw: string) => {
    if (!raw.trim()) return;
    const next = Number(raw);
    if (Number.isFinite(next) && next >= min && next <= max) onChange(next);
  };
  return <div className="range-setting">
    <div className="range-setting__heading"><span>{label}</span><label className="appearance-number">
      <input aria-label={`${label}数值`} type="number" min={min} max={max} step={step} value={draft}
        onFocus={() => { editing.current = true; }} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
        onBlur={() => {
          editing.current = false;
          const next = draft.trim() && Number.isFinite(Number(draft)) ? Math.min(max, Math.max(min, Number(draft))) : value;
          setDraft(String(next)); onChange(next);
        }}
        onChange={event => { setDraft(event.target.value); change(event.target.value); }} /><span>{unit}</span>
    </label></div>
    <input aria-label={label} type="range" min={min} max={max} step={step} value={value} onChange={event => change(event.target.value)} />
  </div>;
}
