type Labels = { tags?: string[]; series?: string | null; opponent?: string | null; notes?: string | null };

/** What producers wrote on a match: tags, series, opponent, and whether it has notes. */
export function MatchLabels({ tags, series, opponent, notes }: Labels) {
  return (
    <span className="match-labels">
      {(tags ?? []).map((tag) => <span key={tag}>{tag}</span>)}
      {series ? <span>Series: {series}</span> : null}
      {opponent ? <span>vs {opponent}</span> : null}
      {notes ? <span title={notes}>Notes</span> : null}
    </span>
  );
}
