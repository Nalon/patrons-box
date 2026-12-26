import { useEffect, useRef, type ReactNode } from 'react';

/** A button that opens a small list of actions. It closes after a choice, on Esc, and on a click elsewhere. */
export function Menu({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      const menu = ref.current;
      if (!menu?.open) return;
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !menu.contains(event.target as Node)) menu.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);
  const choose = () => {
    if (!ref.current) return;
    ref.current.querySelector('summary')?.focus(); // so a dialog the choice opens can give the focus back
    ref.current.open = false;
  };
  return (
    <details className="menu" ref={ref}>
      <summary className="button-link">{label} <span aria-hidden="true">▾</span></summary>
      <div className="menu-items" onClick={choose}>{children}</div>
    </details>
  );
}
