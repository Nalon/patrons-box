import { useEffect, useState } from 'react';
import type { AppSettings, CatalogModule, ModuleSource } from '@/api/types';
import { playerChoices } from '@/lib/players';
import { byGroup, optionField, presetValues, sameValues } from '@/lib/sourceOptions';
import { followingUrl, sourceUrl } from '@/lib/urls';
import { useLive } from '@/state/LiveStore';

type Values = Record<string, string>;

/** Page options, presets and the dedicated OBS URL of the selected source. Unsaved options show in Preview only. */
export function SourceOptionsCard({ path, onDraft }: {
  path: string;
  onDraft: (path: string, values: Values | null) => void;
}) {
  const { modules } = useLive();
  const [, , moduleId, sourceId] = path.split('/');
  const mod = modules.find((item) => item.id === moduleId);
  const source = mod?.sources?.find((item) => item.id === sourceId);

  if (!mod || !source) {
    return (
      <section className="panel-section">
        <header className="panel-head">
          <div>
            <h2>Selected source</h2>
            <p>Choose a source to edit its options and position.</p>
          </div>
        </header>
      </section>
    );
  }
  return <SourceForm key={path} path={path} mod={mod} source={source} onDraft={onDraft} />;
}

function SourceForm({ path, mod, source, onDraft }: {
  path: string;
  mod: CatalogModule;
  source: ModuleSource;
  onDraft: (path: string, values: Values | null) => void;
}) {
  const { snapshot, command, notify } = useLive();
  const settings = (snapshot?.settings ?? {}) as AppSettings;
  const saved = settings.sourceOptions?.[mod.id]?.[source.id] ?? {};
  const [draft, setDraft] = useState<Values | null>(null);
  const [busy, setBusy] = useState(false);
  const [fixed, setFixed] = useState(false);
  const values = draft ?? saved;
  const dirty = draft !== null && !sameValues(draft, saved);
  const options = source.options ?? [];
  const presets = source.presets ?? [];
  const teamNames = settings.teamNames ?? {};

  // Wait for a pause in typing: every change reloads the layer in Preview.
  useEffect(() => {
    const timer = window.setTimeout(() => onDraft(path, dirty ? draft : null), 250);
    return () => window.clearTimeout(timer);
  }, [path, draft, dirty, onDraft]);
  useEffect(() => () => onDraft(path, null), [path, onDraft]);

  const relative = fixed || !options.length ? sourceUrl(path, settings, snapshot?.program ?? '') : followingUrl(path);
  const full = `${window.location.origin}${relative}`;

  const save = async () => {
    setBusy(true);
    try {
      await command('source-settings', { id: mod.id, source: source.id, values });
      setDraft(null);
      notify('Source options saved');
    } catch {
      /* notified */
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(full);
      notify('Source URL copied');
    } catch {
      notify('Copy the URL from the field', true);
    }
  };

  return (
    <section className="panel-section source-settings">
      <header className="panel-head">
        <div>
          <h2>{source.title}</h2>
          <p>{mod.name} · {source.size.join(' × ')}</p>
        </div>
        {dirty ? <span className="tag warning">Unsaved</span> : null}
      </header>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {presets.length > 1 ? (
          <label className="field-row">
            <span>Preset</span>
            <select value="" onChange={(event) => {
              if (event.target.value) setDraft(presetValues(options, presets[Number(event.target.value)][0]));
            }}>
              <option value="">Start from a preset…</option>
              {presets.map(([, title], index) => <option key={title} value={index}>{title}</option>)}
            </select>
          </label>
        ) : null}
        {options.length === 0 ? <p className="muted">This source has no page options.</p> : byGroup(options).map(({ group, items }) => {
          const fields = items.map((option) => {
            const players = option.type === 'player'
              ? playerChoices(snapshot?.roster, teamNames, values[option.key] ? Number(values[option.key]) : null)
              : [];
            const field = optionField(option, players);
            const change = (value: string) => setDraft({ ...values, [option.key]: value });
            return (
              <label key={option.key} className="field-row">
                <span>{option.label}</span>
                {field.control === 'select' ? (
                  <select name={option.key} value={values[option.key] ?? ''} onChange={(event) => change(event.target.value)}>
                    {field.choices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                ) : (
                  <input
                    name={option.key}
                    type={field.control}
                    step="any"
                    maxLength={512}
                    value={values[option.key] ?? ''}
                    placeholder={field.placeholder}
                    onChange={(event) => change(event.target.value)}
                  />
                )}
                {option.hint ? <small>{option.hint}</small> : null}
              </label>
            );
          });
          return group ? (
            <fieldset key={group} className="option-group">
              <legend className="legend">{group}</legend>
              {fields}
            </fieldset>
          ) : fields;
        })}
        {options.length ? (
          <div className="actions save-bar">
            <button className="primary" type="submit" disabled={!dirty || busy}>Save options</button>
            <button type="button" className="text-button" disabled={!dirty} onClick={() => setDraft(null)}>Discard</button>
            <button type="button" className="text-button" disabled={sameValues(values, {})} onClick={() => setDraft({})}>Use defaults</button>
          </div>
        ) : null}
      </form>
      <div className="source-url">
        <label className="source-url-row">
          <span className="legend">Dedicated OBS URL</span>
          <span className="input-combo">
            <input type="text" readOnly value={full} aria-label="Source URL" />
            <button type="button" className="secondary" onClick={() => void copy()}>Copy</button>
            <a className="button-link" href={relative} target="_blank" rel="noopener noreferrer">Open ↗</a>
          </span>
        </label>
        {options.length ? (
          <>
            <label className="check">
              <input type="checkbox" checked={fixed} onChange={(event) => setFixed(event.target.checked)} />
              Keep these options fixed in the URL
            </label>
            <small className="muted">
              {fixed
                ? 'Uses the options saved now. Later changes in Studio don’t reach it.'
                : 'Follows Studio: Save options changes this graphic in OBS straight away.'}
            </small>
          </>
        ) : null}
      </div>
    </section>
  );
}
