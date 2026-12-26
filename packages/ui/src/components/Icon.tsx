const PATHS = {
  studio: 'M1.5 3.5h6v5h-6zM8.5 3.5h6v5h-6zM1.5 11.5h13M4 10v3M10 10v3',
  matches: 'M1.5 3.5h13M1.5 8h13M1.5 12.5h13M5 1.5v13',
  modules: 'M2.5 1.5h11v13h-11zM2.5 6h11M2.5 10.5h11M5 3.75h1M5 8.25h1M5 12.75h1',
  search: 'M7 2.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 0 1 0-9zM10.2 10.2l3.8 3.8',
} as const;

/** Line icons on a 16px grid. Decorative: the control they sit in carries the name. */
export function Icon({ name, className }: { name: keyof typeof PATHS; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
