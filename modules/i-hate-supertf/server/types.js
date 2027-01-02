// @ts-check
/**
 * @typedef {object} StreamFlags
 * @property {boolean} modifiers
 * @property {boolean} soul_bags
 * @property {boolean} abilities_used
 * @property {boolean} damage
 * @property {boolean} kills
 * @property {boolean} items
 * @property {boolean} objectives
 * @property {boolean} match
 * @property {boolean} players
 */

/**
 * @typedef {object} WhiffRow
 * @property {number|null} clock
 * @property {number} abilityId
 * @property {string} name
 * @property {number} windowSeconds
 */

/**
 * @typedef {object} SscOpponent
 * @property {string|null} accountId
 * @property {string} name
 * @property {number|null} hero
 * @property {number|null} player
 * @property {boolean} missingAccountId
 */

/**
 * @typedef {object} Nemesis
 * @property {string|null} accountId
 * @property {string} name
 * @property {number|null} hero
 * @property {number|null} player
 * @property {number} kills
 */

/**
 * @typedef {object} AccountStats
 * @property {string|null} accountId
 * @property {string|null} nameKey
 * @property {string|null} name
 * @property {number|null} player
 * @property {number|null} team
 * @property {number|null} hero
 * @property {'account'|'name'} matchedBy
 * @property {StreamFlags} available
 * @property {number|null} trackingFrom
 * @property {number} timesParried
 * @property {number} soulBagsDropped
 * @property {number} soulBagsDroppedCount
 * @property {{ amount: number, clock: number|null, outcome: string|null }|null} biggestBag
 * @property {number} bagsStolenByEnemy
 * @property {number} bagsStolenByEnemyCount
 * @property {number} whiffedUlts
 * @property {WhiffRow[]} whiffs
 * @property {number} deathSlamCount
 * @property {number} counterspellAttempts
 * @property {number} counterspellSuccesses
 * @property {number} parriesWithoutCounter
 * @property {boolean|null} lost
 * @property {number|null} winningTeam
 * @property {SscOpponent[]} sscOpponents
 * @property {number} deaths
 * @property {number} soulsFed
 * @property {{ clock: number|null, gold: number|null, killer: number|null }[]} deathUnspent
 * @property {number|null} worstUnspent
 * @property {number} unspentOverThreshold
 * @property {number} unspentThreshold
 * @property {boolean} firstBloodVictim
 * @property {number} longestFeedStreak
 * @property {number} deathsToTroopers
 * @property {number} deathsToNeutrals
 * @property {number} deathsToObjectives
 * @property {number} urnDrops
 * @property {number} urnDropsCarrierDied
 * @property {number} urnStealsAgainst
 * @property {Nemesis|null} nemesis
 * @property {number|null} netWorth
 * @property {number|null} netWorthRank
 * @property {boolean|null} lowestNetWorthOnTeam
 * @property {number} teammates
 */

/**
 * @typedef {object} State
 * @property {Record<string, AccountStats>} accounts
 * @property {StreamFlags} streams
 * @property {number|null} trackingFrom
 * @property {number|null} winningTeam
 * @property {Array<{ player: number, name: string, accountId: string|null, team: number|null, hero: number|null }>} roster
 */

export {};
