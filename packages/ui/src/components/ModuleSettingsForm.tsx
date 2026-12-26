import { useState } from 'react';
import type { CatalogModule } from '@/api/types';
import { clockText } from '@/lib/clock';
import { playerChoices, type RosterPlayer } from '@/lib/players';
import { byGroup } from '@/lib/sourceOptions';
import { useLive } from '@/state/LiveStore';

type Setting = NonNullable<CatalogModule['settings']>[number];

/** Module-wide settings declared in the manifest (`settings`), shared by all of the module's pages. */
export function ModuleSettingsForm({ module: mod }: { module: CatalogModule }) {
  const { snapshot, run, refreshModules } = useLive();
  const settings = mod.settings ?? [];
  const names = snapshot?.settings?.teamNames ?? {};
  const saved = { ...mod.values, ...snapshot?.settings?.modules?.[mod.id] };
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const dirty = Object.keys(draft).length > 0;
  const valueOf = (key: string) => (Object.hasOwn(draft, key) ? draft[key] : saved[key]);
  const change = (key: string, value: unknown) => setDraft((prev) => {
    const next = { ...prev, [key]: value };
    if (value === saved[key]) delete next[key];
    return next;
  });

  const save = async () => {
    setBusy(true);
    if (await run('module-settings', { id: mod.id, values: draft }, 'Module settings saved')) {
      await refreshModules().catch(() => undefined);
      setDraft({});
    }
    setBusy(false);
  };

  return (
    <form className="module-settings" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {byGroup(settings).map(({ group, items }) => {
        const fields = items.map((setting) => (
          <SettingField key={setting.key} setting={setting} names={names} roster={snapshot?.roster} value={valueOf(setting.key)} onChange={(value) => change(setting.key, value)} />
        ));
        // Groups of checkboxes are laid out in a compact grid of their own.
        const checks = items.every((setting) => setting.type === 'boolean');
        return group ? (
          <fieldset key={group} className={`setting-group${checks ? ' checks' : ''}`}>
            <legend className="legend">{group}</legend>
            {fields}
          </fieldset>
        ) : fields;
      })}
      <div className="actions">
        <button type="submit" className="primary" disabled={!dirty || busy}>Save settings</button>
        <button type="button" className="text-button" disabled={!dirty || busy} onClick={() => setDraft({})}>Discard</button>
      </div>
    </form>
  );
}

function SettingField({ setting: { label, type, hint }, names, roster, value, onChange }: {
  setting: Setting;
  names: { 2?: string; 3?: string };
  roster?: RosterPlayer[];
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { clock } = useLive();
  const note = hint ? <small>{hint}</small> : null;
  if (type === 'boolean') {
    return (
      <label className="check" title={hint}>
        <input type="checkbox" checked={!!value} onChange={(event) => onChange(event.target.checked)} />
        <span>{label}</span>
      </label>
    );
  }
  if (type === 'team' || type === 'player') {
    const choices: Array<[number, string]> = type === 'team'
      ? [[2, names[2] ?? 'Amber'], [3, names[3] ?? 'Sapphire']]
      : playerChoices(roster, names, typeof value === 'number' ? value : null);
    return (
      <label>
        {label}
        <select value={value == null ? '' : String(value)} onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}>
          <option value="">{type === 'team' ? 'Any' : 'None'}</option>
          {choices.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
        </select>
        {note}
      </label>
    );
  }
  if (type === 'clock') {
    const at = typeof value === 'number' ? value : null;
    const max = Math.max(1, Math.ceil(clock?.displayClock ?? 3600), Math.ceil(at ?? 0));
    return (
      <label>
        {label}
        <span className="clock-setting">
          <input type="range" min={0} max={max} step={1} value={at ?? max} onChange={(event) => onChange(Number(event.target.value))} />
          <output>{at === null ? 'Latest' : clockText(at)}</output>
          {at === null ? null : <button type="button" className="text-button" onClick={() => onChange(null)}>Back to latest</button>}
        </span>
        {note}
      </label>
    );
  }
  return type === 'number' ? (
    <label>
      {label}
      <input
        type="number"
        step="any"
        required
        value={value == null ? '' : String(value)}
        onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))}
      />
      {note}
    </label>
  ) : (
    <label>
      {label}
      <input type="text" value={String(value ?? '')} onChange={(event) => onChange(event.target.value)} />
      {note}
    </label>
  );
}
