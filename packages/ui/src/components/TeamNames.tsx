/** "Amber vs Sapphire", each name with its team's marker. The names stay readable without the colours. */
export function TeamNames({ names }: { names?: { 2?: string; 3?: string } }) {
  return (
    <span className="team-names">
      <span className="team-name amber">{names?.[2] ?? 'Hidden King'}</span>
      <span className="team-vs">vs</span>
      <span className="team-name sapphire">{names?.[3] ?? 'Archmother'}</span>
    </span>
  );
}
