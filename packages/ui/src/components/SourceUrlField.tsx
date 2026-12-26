import { useLive } from '@/state/LiveStore';

/** The full address of a source page, to copy into OBS or open in a tab. `url` is relative to the app. */
export function SourceUrlField({ url, label }: { url: string; label: string }) {
  const { notify } = useLive();
  const full = `${window.location.origin}${url}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(full);
      notify('Source URL copied');
    } catch {
      notify('Copy the URL from the field', true);
    }
  };

  return (
    <span className="input-combo">
      <input type="text" readOnly value={full} aria-label={label} />
      <button type="button" className="secondary" aria-label={`Copy ${label}`} onClick={() => void copy()}>Copy</button>
      <a className="button-link" href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label}`}>Open ↗</a>
    </span>
  );
}
