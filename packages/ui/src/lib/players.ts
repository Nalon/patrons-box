/** Pure helpers for player pickers (module settings and source options). Free of runtime imports so `node --test` can load it. */

export type RosterPlayer = { player: number; name?: string | null; team?: number | null; hero?: number | null };
type TeamNames = { 2?: string; 3?: string };

const SLOTS = Array.from({ length: 12 }, (_, index) => index + 1);

/**
 * The choices of a player picker: each player of the match as "Name · Team", grouped by team, or "Player 1"–"Player 12"
 * when no match has players yet. A saved slot that is not in the match stays listed, so the picker never changes it silently.
 */
export function playerChoices(roster: readonly RosterPlayer[] | undefined, teamNames: TeamNames = {}, selected?: number | null): Array<[number, string]> {
  const players = (roster ?? []).filter((p) => Number.isInteger(p.player) && p.player >= 1 && p.player <= 12);
  if (!players.length) return SLOTS.map((slot) => [slot, `Player ${slot}`]);
  const team = (id?: number | null) => (id === 2 ? teamNames[2] ?? 'Amber' : id === 3 ? teamNames[3] ?? 'Sapphire' : null);
  const order = (id?: number | null) => (id === 2 ? 0 : id === 3 ? 1 : 2);
  const choices: Array<[number, string]> = [...players]
    .sort((a, b) => order(a.team) - order(b.team) || a.player - b.player)
    .map((p) => {
      const name = p.name?.trim() || `Player ${p.player}`;
      const side = team(p.team);
      return [p.player, side ? `${name} · ${side}` : name];
    });
  if (selected != null && !choices.some(([slot]) => slot === selected)) choices.push([selected, `Player ${selected} (not in this match)`]);
  return choices;
}
