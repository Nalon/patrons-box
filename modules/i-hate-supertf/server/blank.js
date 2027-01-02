// @ts-check
import { UNSPENT_SOULS_THRESHOLD } from './constants.js';

/** @returns {import('./types.js').AccountStats} */
export function blankAccount(accountId, extras = {}) {
    return {
        accountId: accountId ?? null,
        nameKey: extras.nameKey ?? null,
        name: extras.name ?? null,
        player: extras.player ?? null,
        team: extras.team ?? null,
        hero: extras.hero ?? null,
        matchedBy: extras.matchedBy ?? (accountId ? 'account' : 'name'),
        available: {
            modifiers: false,
            soul_bags: false,
            abilities_used: false,
            damage: false,
            kills: false,
            items: false,
            objectives: false,
            match: false,
            players: false,
        },
        trackingFrom: null,
        timesParried: 0,
        soulBagsDropped: 0,
        soulBagsDroppedCount: 0,
        biggestBag: null,
        bagsStolenByEnemy: 0,
        bagsStolenByEnemyCount: 0,
        whiffedUlts: 0,
        whiffs: [],
        deathSlamCount: 0,
        counterspellAttempts: 0,
        counterspellSuccesses: 0,
        parriesWithoutCounter: 0,
        lost: null,
        winningTeam: null,
        sscOpponents: [],
        deaths: 0,
        soulsFed: 0,
        deathUnspent: [],
        worstUnspent: null,
        unspentOverThreshold: 0,
        unspentThreshold: UNSPENT_SOULS_THRESHOLD,
        firstBloodVictim: false,
        longestFeedStreak: 0,
        deathsToTroopers: 0,
        deathsToNeutrals: 0,
        deathsToObjectives: 0,
        urnDrops: 0,
        urnDropsCarrierDied: 0,
        urnStealsAgainst: 0,
        nemesis: null,
        netWorth: null,
        netWorthRank: null,
        lowestNetWorthOnTeam: null,
        teammates: 0,
    };
}

/** @returns {import('./types.js').State} */
export function blankState() {
    return {
        accounts: {},
        streams: {
            modifiers: false,
            soul_bags: false,
            abilities_used: false,
            damage: false,
            kills: false,
            items: false,
            objectives: false,
            match: false,
            players: false,
        },
        trackingFrom: null,
        winningTeam: null,
        roster: [],
    };
}
