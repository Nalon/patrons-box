import { useRef } from 'react';
import { Icon } from '@/components/Icon';

export function SearchBar({
  id,
  value,
  onChange,
  placeholder,
  label,
  resultLabel,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  label: string;
  resultLabel?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="search-bar" role="search">
      <Icon name="search" className="search-icon" />
      <input
        ref={inputRef}
        id={id}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && value) {
            event.preventDefault();
            onChange('');
          }
        }}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
      />
      {value ? (
        <button
          type="button"
          className="search-clear"
          aria-label="Clear search"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
        >
          ×
        </button>
      ) : null}
      {resultLabel ? <span className="search-count" aria-live="polite">{resultLabel}</span> : null}
    </div>
  );
}
