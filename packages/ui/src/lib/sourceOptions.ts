/** Pure helpers for a browser source's page options. Free of runtime imports so `node --test` can load it. */

type Option = { key: string; type?: string; values?: Array<[string, string]>; default?: unknown };

export type OptionField =
  | { control: 'select'; choices: Array<[string, string]> }
  | { control: 'number' | 'text'; placeholder: string };

/**
 * A number option stays typeable even when the manifest labels its default with a `["", "7 seconds"]` entry.
 * A player option lists `players` (slot and label, from the match), after its `""` default entry if it has one.
 */
export function optionField({ type, values, default: initial }: Option, players: Array<[number, string]> = []): OptionField {
  if (type === 'player') {
    const fallback = values?.find(([value]) => value === '')?.[1] ?? 'Default';
    return { control: 'select', choices: [['', fallback], ...players.map(([slot, label]): [string, string] => [String(slot), label])] };
  }
  if (type === 'number' && !(values ?? []).some(([value]) => value !== '')) {
    return { control: 'number', placeholder: values?.[0]?.[1] ?? String(initial ?? 'Default') };
  }
  const choices = values ?? (type === 'boolean' ? [['1', 'On'], ['0', 'Off']] as Array<[string, string]> : null);
  if (choices) {
    return { control: 'select', choices: choices.some(([value]) => value === '') ? choices : [['', 'Default'], ...choices] };
  }
  return { control: type === 'number' ? 'number' : 'text', placeholder: String(initial ?? 'Default') };
}

/** The option values a preset query (`?bags=2&demo=1`) selects; options it leaves out go back to default. */
export function presetValues(options: readonly Option[], query: string): Record<string, string> {
  const params = new URLSearchParams(query);
  return Object.fromEntries(options.flatMap(({ key }) => (params.get(key) ? [[key, params.get(key) as string]] : [])));
}

/** Items in the order of their first `group`, each group once; items without a group come first, under no heading. */
export function byGroup<T extends { group?: string }>(items: readonly T[]): Array<{ group: string | null; items: T[] }> {
  const groups = new Map<string | null, T[]>();
  if (items.some((item) => !item.group)) groups.set(null, []);
  for (const item of items) {
    const key = item.group || null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)?.push(item);
  }
  return [...groups].map(([group, list]) => ({ group, items: list }));
}

export function sameValues(a: Record<string, string>, b: Record<string, string>): boolean {
  const filled = (values: Record<string, string>) => Object.entries(values).filter(([, value]) => value !== '');
  const left = filled(a);
  return left.length === filled(b).length && left.every(([key, value]) => b[key] === value);
}
