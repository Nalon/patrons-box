import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

export type InspectorTab<Id extends string> = {
  id: Id;
  label: string;
  count?: number;
  /** Something in this tab needs the producer: lights its lamp, and says why. */
  alert?: string;
  body: ReactNode;
};

/** Studio's docked side panel: one tab at a time, with the position controls fixed under every tab. */
export function Inspector<Id extends string>({ tabs, tab, onTab, foot }: {
  tabs: Array<InspectorTab<Id>>;
  tab: Id;
  onTab: (id: Id) => void;
  foot: ReactNode;
}) {
  const baseId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent) => {
    const from = tabs.findIndex((item) => item.id === tab);
    const to = ({
      ArrowRight: (from + 1) % tabs.length,
      ArrowLeft: (from - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    } as Record<string, number>)[event.key];
    if (to === undefined) return;
    event.preventDefault();
    onTab(tabs[to].id);
    listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };

  return (
    <aside className="inspector" aria-label="Inspector">
      <div ref={listRef} className="inspector-tabs" role="tablist" aria-label="Inspector" onKeyDown={onKeyDown}>
        {tabs.map(({ id, label, count, alert }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`${baseId}-tab-${id}`}
            data-tab={id}
            aria-selected={id === tab}
            aria-controls={`${baseId}-panel-${id}`}
            tabIndex={id === tab ? 0 : -1}
            title={alert}
            onClick={() => onTab(id)}
          >
            {label}
            {count ? <span className="nav-count">{count}</span> : null}
            {alert ? <span className="tab-alert"><span className="visually-hidden">{alert}</span></span> : null}
          </button>
        ))}
      </div>
      {/* Every panel stays mounted: unsaved options and half-typed names survive a look at another tab. */}
      {tabs.map(({ id, body }) => (
        <div
          key={id}
          role="tabpanel"
          id={`${baseId}-panel-${id}`}
          aria-labelledby={`${baseId}-tab-${id}`}
          className="inspector-panel"
          data-panel={id}
          hidden={id !== tab}
        >
          {body}
        </div>
      ))}
      <div className="inspector-foot">{foot}</div>
    </aside>
  );
}
