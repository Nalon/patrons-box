import { useState } from 'react';
import { request } from '@/api/client';
import { Dialog } from '@/components/Dialog';
import { useLive } from '@/state/LiveStore';

export type MatchDetails = {
  teamNames?: { 2?: string; 3?: string };
  tags?: string[];
  series?: string | null;
  opponent?: string | null;
  notes?: string | null;
};

/** Edit one match's team names, tags, series, opponent and notes. */
export function MatchDetailsDialog({ folder, initial, onSaved, onClose }: {
  folder: string;
  initial: MatchDetails;
  onSaved?: () => void;
  onClose: () => void;
}) {
  const { command, notify } = useLive();
  // What the dialog opened with, so only names the producer changed here are saved.
  const [names] = useState({ 2: initial.teamNames?.[2] ?? 'Hidden King', 3: initial.teamNames?.[3] ?? 'Archmother' });
  const [team2, setTeam2] = useState(names[2]);
  const [team3, setTeam3] = useState(names[3]);
  const [tags, setTags] = useState((initial.tags ?? []).join(', '));
  const [series, setSeries] = useState(initial.series ?? '');
  const [opponent, setOpponent] = useState(initial.opponent ?? '');
  const [notes, setNotes] = useState(initial.notes ?? '');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await request(`/api/matches/${encodeURIComponent(folder)}/annotations`, {
        tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
        series: series.trim() || null,
        opponent: opponent.trim() || null,
        notes: notes.trim() || null,
      }, { method: 'POST' });
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Save failed', true);
      setBusy(false);
      return;
    }
    if (team2 !== names[2] || team3 !== names[3]) {
      try {
        await command('match-teams', { match: folder, teamNames: { 2: team2, 3: team3 } });
      } catch {
        setBusy(false); // command() already showed the error
        return;
      }
    }
    notify('Match details saved');
    onSaved?.();
    onClose();
  };

  return (
    <Dialog title="Match details" onClose={onClose}>
      <form className="dialog-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label>Amber team <input type="text" value={team2} maxLength={80} onChange={(event) => setTeam2(event.target.value)} /></label>
        <label>Sapphire team <input type="text" value={team3} maxLength={80} onChange={(event) => setTeam3(event.target.value)} /></label>
        <label>Tags <input type="text" value={tags} onChange={(event) => setTags(event.target.value)} placeholder="comma, separated" /></label>
        <label>Series <input type="text" value={series} onChange={(event) => setSeries(event.target.value)} /></label>
        <label>Opponent <input type="text" value={opponent} onChange={(event) => setOpponent(event.target.value)} /></label>
        <label>Notes <textarea rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
        <div className="actions dialog-actions">
          <button type="button" className="text-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>Save</button>
        </div>
      </form>
    </Dialog>
  );
}
