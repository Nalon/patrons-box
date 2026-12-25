import { useEffect, useState } from 'react';
import type { SourceTransform } from '@/api/types';
import { clampTransform, isStretched, normalizeTransform, withSide, type Transform } from '@/studio/geometry';

const FIELDS = [['X', 'x'], ['Y', 'y'], ['W', 'width'], ['H', 'height']] as const;

/** Exact position of the selected layer. Typing is a draft: Enter or leaving the field applies it, Esc drops it. */
export function PositionCard({ board, title, hint, transform, native, locked, onChange, onDraft, onReset }: {
  board: 'preview' | 'program';
  title: string;
  hint: string;
  transform: SourceTransform;
  native?: { width?: number; height?: number };
  locked: boolean;
  onChange: (t: Transform) => void;
  /** Show a value on the canvas while the opacity slider moves; null drops it. */
  onDraft: (t: Transform | null) => void;
  onReset: () => void;
}) {
  const t = normalizeTransform(transform, native);
  return (
    <section className="position" data-board={board}>
      <header className="panel-head">
        <div>
          <h2>{title}</h2>
          <p>{hint}</p>
        </div>
        <button type="button" className="text-button" disabled={locked} onClick={onReset}>Reset</button>
      </header>
      <div className="position-grid">
        {FIELDS.map(([label, key]) => (
          <label key={key}>
            <span className="legend">{label}</span>
            <NumberField
              value={t[key]}
              disabled={locked}
              onCommit={(value) => onChange(key === 'width' || key === 'height'
                ? withSide(t, key, value, native) : clampTransform({ ...t, [key]: value }, native))}
            />
          </label>
        ))}
      </div>
      <OpacityField
        value={t.opacity ?? 1}
        disabled={locked}
        onDraft={(opacity) => onDraft(opacity === null ? null : { ...t, opacity })}
        onCommit={(opacity) => onChange({ ...t, opacity })}
      />
      {isStretched(t, native) ? (
        <p className="notice warning">
          This graphic is stretched.{' '}
          <button type="button" className="text-button" disabled={locked} onClick={() => onChange(withSide(t, 'height', t.height, native))}>Fix shape</button>
        </p>
      ) : null}
    </section>
  );
}

/** Moving the slider shows on the canvas at once; letting go applies it. */
function OpacityField({ value, disabled, onDraft, onCommit }: {
  value: number;
  disabled: boolean;
  onDraft: (value: number | null) => void;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const percent = Math.round((draft ?? value) * 100);

  const commit = () => {
    if (draft === null) return;
    onDraft(null);
    onCommit(draft); // `value` already follows the draft here, so it can't tell whether anything changed
    setDraft(null);
  };

  return (
    <label className="opacity-field">
      <span className="legend">Opacity</span>
      <input
        type="range"
        min={10}
        max={100}
        step={1}
        value={percent}
        disabled={disabled}
        onChange={(event) => {
          const next = Number(event.target.value) / 100;
          setDraft(next);
          onDraft(next);
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <output>{percent}%</output>
    </label>
  );
}

function NumberField({ value, disabled, onCommit }: { value: number; disabled: boolean; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => { setDraft(null); }, [value]);

  const commit = () => {
    const next = Number(draft);
    if (draft !== null && draft.trim() !== '' && Number.isFinite(next) && next !== value) onCommit(next);
    setDraft(null);
  };

  return (
    <input
      type="number"
      value={draft ?? value}
      disabled={disabled}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
        else if (event.key === 'Escape') setDraft(null);
      }}
    />
  );
}
