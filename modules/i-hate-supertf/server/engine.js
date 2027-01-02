// @ts-check
import { BagStats } from '@patrons-box/sdk/bag-stats.js';
import { abilityKind } from '@patrons-box/sdk/item-lookup.js';
import { isSuccessfulParry } from '@patrons-box/sdk/parry-detect.js';
import { parseAccountId } from '@patrons-box/sdk/steam-id.js';
import { blankAccount, blankState } from './blank.js';
import {
    COUNTERSPELL_ITEM,
    COUNTERSPELL_SUCCESS_MODIFIER,
    DEATH_SLAM_ABILITY,
    DEATH_SLAM_DEDUP_TICKS,
    TICK_RATE,
    UNSPENT_SOULS_THRESHOLD,
    classifyNullKiller,
} from './constants.js';
import { abilityIdFromRecord } from './ability-id.js';
import { attributeUltHits, classifyUltCast, endTickForWindow } from './whiffed-ults.js';

/**
 * Per-match hate-watch tallies keyed by Steam account id (with name fallback).
 * Pages pick the configured account out of `state.accounts` — changing the setting
 * never forces a recompute.
 */
export class HateEngine {
    constructor() {
        /** @type {import('./types.js').State} */
        this.state = blankState();
        /** @type {Map<number, string>} player slot → account key */
        this.playerKey = new Map();
        /** @type {Map<number, { accountId: string|null, name: string, team: number|null, hero: number|null }>} */
        this.roster = new Map();
        /** Hero pawn handle → player number (from modifiers.parent). */
        this.pawns = new Map();
        /** @type {Map<number, number>} player → last known unspent gold */
        this.lastGold = new Map();
        /** @type {Map<number, number>} player → last known net worth */
        this.lastNetWorth = new Map();
        /** Recent damage on each victim for null-killer classification. */
        /** @type {Map<number, { tick: number, attackerUnit: string|null, attacker: number|null }>} */
        this.lastDamage = new Map();
        /** Death Slam dedupe: attacker → last counted tick. */
        /** @type {Map<string, number>} */
        this.slamSeen = new Map();
        /** Counterspell ownership + cooldown end (match clock seconds). */
        /** @type {Map<number, { owned: boolean, cooldownEnd: number|null }>} */
        this.counterspell = new Map();
        /** Feed-streak bookkeeping per player. */
        /** @type {Map<number, { streak: number, longest: number }>} */
        this.feed = new Map();
        /** Open ult casts awaiting hit attribution. */
        /** @type {Array<{ id: number, player: number, abilityId: number, tick: number, endTick: number, hit: boolean, clock: number|null, name: string, windowSeconds: number }>} */
        this.ultCasts = [];
        this.nextUltId = 1;
        /** Pending effects for ult attribution (flushed when windows close). */
        /** @type {Array<{ tick: number, attackerPlayer: number, victimPlayer: number }>} */
        this.ultEffects = [];
        this.bags = new BagStats();
        this.version = 0;
    }

    /** @param {string} stream */
    _markStream(stream) {
        if (stream in this.state.streams) this.state.streams[stream] = true;
    }

    /**
     * Mark streams that exist in the extract (including empty files) as present.
     * Absent streams stay unavailable; present-but-empty stay real zeros.
     * @param {Iterable<string>} names
     */
    markExtracted(names) {
        let changed = false;
        for (const name of names ?? []) {
            if (name in this.state.streams && !this.state.streams[name]) {
                this.state.streams[name] = true;
                changed = true;
            }
        }
        if (changed) this.version++;
        return changed;
    }

    _noteClock(clock) {
        if (this.state.trackingFrom == null && clock != null) this.state.trackingFrom = clock;
    }

    /**
     * Stable key for a roster player.
     * @param {{ accountId?: string|null, name?: string|null, player?: number|null }} p
     */
    static keyFor(p) {
        const account = parseAccountId(p?.accountId);
        if (account) return `a:${account}`;
        const name = String(p?.name ?? '').trim();
        if (name && !/^Player \d+$/i.test(name)) return `n:${name.toLowerCase()}`;
        if (Number.isInteger(p?.player)) return `p:${p.player}`;
        return null;
    }

    /** @param {number} player */
    _account(player) {
        const key = this.playerKey.get(player);
        if (!key) return null;
        return this.state.accounts[key] ?? null;
    }

    /** Ensure an account row exists for this roster player. */
    _ensure(player) {
        const info = this.roster.get(player);
        if (!info) return null;
        const key = HateEngine.keyFor({ ...info, player });
        if (!key) return null;
        this.playerKey.set(player, key);
        let row = this.state.accounts[key];
        if (!row) {
            const accountId = parseAccountId(info.accountId);
            row = blankAccount(accountId, {
                name: info.name,
                nameKey: key.startsWith('n:') ? key.slice(2) : null,
                player,
                team: info.team,
                hero: info.hero,
                matchedBy: accountId ? 'account' : 'name',
            });
            this.state.accounts[key] = row;
        } else {
            row.player = player;
            row.name = info.name ?? row.name;
            row.team = info.team ?? row.team;
            row.hero = info.hero ?? row.hero;
            if (info.accountId) {
                row.accountId = parseAccountId(info.accountId) ?? row.accountId;
                row.matchedBy = 'account';
            }
        }
        if (this.state.trackingFrom != null) row.trackingFrom = this.state.trackingFrom;
        return row;
    }

    /** @param {import('./types.js').AccountStats} row @param {string} stream */
    _avail(row, stream) {
        row.available[stream] = true;
        this._markStream(stream);
    }

    apply(stream, record) {
        this._noteClock(record?.clock);
        switch (stream) {
            case 'players': this._players(record); break;
            case 'modifiers': this._modifiers(record); break;
            case 'soul_bags': this._soulBags(record); break;
            case 'abilities_used': this._abilities(record); break;
            case 'damage': this._damage(record); break;
            case 'kills': this._kills(record); break;
            case 'items': this._items(record); break;
            case 'objectives': this._objectives(record); break;
            case 'match': this._match(record); break;
            default: return false;
        }
        this.version++;
        return true;
    }

    _players(record) {
        this._markStream('players');
        if (record.type === 'player') {
            const player = record.player;
            if (!Number.isInteger(player)) return;
            const prev = this.roster.get(player) ?? {};
            const next = {
                accountId: record.accountId !== undefined ? record.accountId : prev.accountId ?? null,
                name: record.name ?? prev.name ?? `Player ${player}`,
                team: record.team ?? prev.team ?? null,
                hero: record.hero ?? prev.hero ?? null,
            };
            this.roster.set(player, next);
            const row = this._ensure(player);
            if (row) this._avail(row, 'players');
            // BagStats wants player events for biggest-drop names.
            this.bags.apply({ type: 'player', player, name: next.name, team: next.team, hero: next.hero, tick: record.tick, clock: record.clock });
            return;
        }
        if (record.type === 'player_stats' && Number.isInteger(record.player)) {
            if (typeof record.m_iGold === 'number') this.lastGold.set(record.player, record.m_iGold);
            if (typeof record.m_iGoldNetWorth === 'number') this.lastNetWorth.set(record.player, record.m_iGoldNetWorth);
            const row = this._ensure(record.player);
            if (row) {
                this._avail(row, 'players');
                if (typeof record.m_iGoldNetWorth === 'number') row.netWorth = record.m_iGoldNetWorth;
                if (typeof record.hero === 'number') row.hero = record.hero;
                if (typeof record.team === 'number') row.team = record.team;
            }
        }
    }

    _modifiers(record) {
        this._markStream('modifiers');
        if (Number.isInteger(record.player) && record.parent != null) this.pawns.set(record.parent, record.player);

        if (isSuccessfulParry(record) && Number.isInteger(record.player)) {
            // Victim was parried.
            const victim = this._ensure(record.player);
            if (victim) {
                this._avail(victim, 'modifiers');
                victim.timesParried++;
            }
            // Parrier may attempt Counterspell.
            const parrier = this.pawns.get(record.caster);
            if (Number.isInteger(parrier)) {
                const row = this._ensure(parrier);
                if (row) {
                    this._avail(row, 'modifiers');
                    const cs = this.counterspell.get(parrier);
                    const clock = record.clock;
                    const offCooldown = !cs?.cooldownEnd || clock == null || clock >= cs.cooldownEnd;
                    if (cs?.owned && offCooldown) {
                        row.counterspellAttempts++;
                        row.parriesWithoutCounter = Math.max(0, row.counterspellAttempts - row.counterspellSuccesses);
                    }
                }
            }
        }

        if (record.type === 'modifier_added' && record.modifierSubclass === COUNTERSPELL_SUCCESS_MODIFIER && Number.isInteger(record.player)) {
            const row = this._ensure(record.player);
            if (row) {
                this._avail(row, 'modifiers');
                row.counterspellSuccesses++;
                row.parriesWithoutCounter = Math.max(0, row.counterspellAttempts - row.counterspellSuccesses);
            }
        }

        // Enemy-applied modifier on an enemy hero → ult hit effect (abilitySubclass credits the source ability).
        if (record.type === 'modifier_added' && Number.isInteger(record.player) && record.caster != null && record.caster !== record.parent) {
            const victim = record.player;
            const attacker = this.pawns.get(record.caster);
            if (Number.isInteger(attacker) && attacker !== victim) {
                const a = this.roster.get(attacker);
                const v = this.roster.get(victim);
                if (a?.team != null && v?.team != null && a.team !== v.team) {
                    const abilityId = record.abilitySubclass != null && Number.isFinite(Number(record.abilitySubclass))
                        ? Number(record.abilitySubclass)
                        : null;
                    this.ultEffects.push({ tick: record.tick, attackerPlayer: attacker, victimPlayer: victim, abilityId });
                    this._flushUlts(record.tick);
                }
            }
        }
    }

    _soulBags(record) {
        this._markStream('soul_bags');
        this.bags.apply(record);
        if (record.type === 'bag_drop' && Number.isInteger(record.dropper)) {
            const row = this._ensure(record.dropper);
            if (row) {
                this._avail(row, 'soul_bags');
                row.soulBagsDropped += record.amount ?? 0;
                row.soulBagsDroppedCount += 1;
                if (!row.biggestBag || record.amount > row.biggestBag.amount) {
                    row.biggestBag = { amount: record.amount ?? 0, clock: record.clock ?? null, outcome: 'onGround' };
                }
            }
        }
        if (record.type === 'bag_claim' && record.outcome === 'stolen' && Number.isInteger(record.dropper)) {
            const row = this._ensure(record.dropper);
            if (row) {
                this._avail(row, 'soul_bags');
                row.bagsStolenByEnemy += record.amount ?? 0;
                row.bagsStolenByEnemyCount += 1;
                if (row.biggestBag && row.biggestBag.amount === record.amount) row.biggestBag.outcome = 'stolen';
            }
        }
        if (record.type === 'bag_claim' || record.type === 'bag_expire') {
            // Refresh biggest-bag outcome from BagStats when possible.
            const snap = this.bags.snapshot();
            for (const p of snap.players) {
                const row = this._ensure(p.player);
                if (!row) continue;
                this._avail(row, 'soul_bags');
            }
        }
    }

    _abilities(record) {
        this._markStream('abilities_used');
        if (record.name !== 'ImportantAbilityUsed') return;
        const data = record.data ?? {};
        const abilityId = abilityIdFromRecord(record);
        const kind = abilityId != null ? abilityKind(abilityId) : null;
        const classified = classifyUltCast({ abilityId, kind });
        if (!classified.track) return;

        // Resolve caster: prefer handle maps, then numeric player if already a slot.
        let player = null;
        const handle = data.caster ?? data.player;
        if (handle != null && this.pawns.has(handle)) player = this.pawns.get(handle);
        else if (Number.isInteger(handle) && handle >= 1 && handle <= 14) player = handle;
        else if (Number.isInteger(handle)) player = this.pawns.get(handle) ?? this.pawns.get(handle & 0x3fff) ?? null;

        if (!Number.isInteger(player)) return;
        const row = this._ensure(player);
        if (!row) return;
        this._avail(row, 'abilities_used');

        const cast = {
            id: this.nextUltId++,
            player,
            abilityId: Number(abilityId),
            tick: record.tick,
            endTick: endTickForWindow(classified.windowSeconds, record.tick),
            hit: false,
            clock: record.clock ?? null,
            name: classified.entry?.name ?? record.ability ?? String(abilityId),
            windowSeconds: classified.windowSeconds,
            credit: classified.credit,
        };
        this.ultCasts.push(cast);
        this._flushUlts(record.tick);
    }

    _damage(record) {
        this._markStream('damage');
        if (Number.isInteger(record.victim)) {
            this.lastDamage.set(record.victim, {
                tick: record.tick,
                attackerUnit: record.attackerUnit ?? null,
                attacker: Number.isInteger(record.attacker) ? record.attacker : null,
            });
        }

        const dealt = (record.damage ?? 0) + (record.damageAbsorbed ?? 0);
        if (dealt > 0 && Number.isInteger(record.attacker) && Number.isInteger(record.victim) && record.attacker !== record.victim) {
            const a = this.roster.get(record.attacker);
            const v = this.roster.get(record.victim);
            if (a?.team != null && v?.team != null && a.team !== v.team) {
                const abilityId = record.abilityId != null && Number.isFinite(Number(record.abilityId))
                    ? Number(record.abilityId)
                    : null;
                this.ultEffects.push({
                    tick: record.tick,
                    attackerPlayer: record.attacker,
                    victimPlayer: record.victim,
                    abilityId,
                });
                this._flushUlts(record.tick);
            }
        }

        // Hit by Death Slam: landing damage (including fully shield-absorbed). Dedupe by victim + attacker per cast window.
        // Do not use unverified grab modifiers as a signal.
        if (record.abilityId === DEATH_SLAM_ABILITY && Number.isInteger(record.victim) && dealt > 0) {
            const row = this._ensure(record.victim);
            if (row) {
                this._avail(row, 'damage');
                const attacker = Number.isInteger(record.attacker) ? record.attacker : 0;
                const key = `${row.accountId ?? row.player}:${attacker}`;
                const last = this.slamSeen.get(key) ?? -Infinity;
                if (record.tick - last > DEATH_SLAM_DEDUP_TICKS) {
                    this.slamSeen.set(key, record.tick);
                    row.deathSlamCount++;
                }
            }
        }
    }

    _kills(record) {
        this._markStream('kills');
        this.bags.apply({
            type: 'kill',
            tick: record.tick,
            clock: record.clock,
            victim: record.victim,
            killer: record.killer,
            assisters: record.assisters,
            souls: record.souls,
            netWorth: record.netWorth,
        });

        if (!Number.isInteger(record.victim)) return;
        const victim = this._ensure(record.victim);
        if (victim) {
            this._avail(victim, 'kills');
            victim.deaths++;
            victim.soulsFed += Number.isFinite(record.souls) ? record.souls : 0;
            const gold = this.lastGold.has(record.victim) ? this.lastGold.get(record.victim) : null;
            victim.deathUnspent.push({ clock: record.clock ?? null, gold: gold ?? null, killer: Number.isInteger(record.killer) ? record.killer : null });
            if (gold != null) {
                if (victim.worstUnspent == null || gold > victim.worstUnspent) victim.worstUnspent = gold;
                if (gold >= UNSPENT_SOULS_THRESHOLD) victim.unspentOverThreshold++;
            }
            if (record.firstBlood) victim.firstBloodVictim = true;

            // Feed streak: deaths with no kill/assist in between.
            const feed = this.feed.get(record.victim) ?? { streak: 0, longest: 0 };
            feed.streak++;
            feed.longest = Math.max(feed.longest, feed.streak);
            this.feed.set(record.victim, feed);
            victim.longestFeedStreak = feed.longest;

            if (record.killer == null) {
                const last = this.lastDamage.get(record.victim);
                const kind = last && Math.abs(last.tick - record.tick) <= TICK_RATE * 2
                    ? classifyNullKiller(last.attackerUnit)
                    : 'unknown';
                if (kind === 'trooper') victim.deathsToTroopers++;
                else if (kind === 'neutral') victim.deathsToNeutrals++;
                else if (kind === 'objective') victim.deathsToObjectives++;
            } else {
                // Nemesis bookkeeping on the victim.
                const killerInfo = this.roster.get(record.killer);
                const killerKey = killerInfo
                    ? (parseAccountId(killerInfo.accountId) ?? `p:${record.killer}`)
                    : `p:${record.killer}`;
                if (!victim._nemesisCounts) victim._nemesisCounts = {};
                const entry = victim._nemesisCounts[killerKey] ?? {
                    accountId: parseAccountId(killerInfo?.accountId),
                    name: killerInfo?.name ?? `Player ${record.killer}`,
                    hero: killerInfo?.hero ?? null,
                    player: record.killer,
                    kills: 0,
                };
                entry.kills++;
                if (killerInfo?.hero != null) entry.hero = killerInfo.hero;
                victim._nemesisCounts[killerKey] = entry;
                victim.nemesis = Object.values(victim._nemesisCounts).sort((a, b) => b.kills - a.kills || String(a.name).localeCompare(String(b.name)))[0];
            }
        }

        // Break feed streaks on kills and assists.
        const breakFeed = (player) => {
            if (!Number.isInteger(player)) return;
            const feed = this.feed.get(player) ?? { streak: 0, longest: 0 };
            feed.streak = 0;
            this.feed.set(player, feed);
            const row = this._ensure(player);
            if (row) {
                this._avail(row, 'kills');
                row.longestFeedStreak = Math.max(row.longestFeedStreak, feed.longest);
            }
        };
        breakFeed(record.killer);
        for (const a of record.assisters ?? []) breakFeed(a);
    }

    _items(record) {
        this._markStream('items');
        if (!Number.isInteger(record.player)) return;
        const row = this._ensure(record.player);
        if (row) this._avail(row, 'items');
        const id = record.item;
        if (id !== COUNTERSPELL_ITEM) return;
        const cs = this.counterspell.get(record.player) ?? { owned: false, cooldownEnd: null };
        if (record.type === 'item_changed' && record.changeName === 'added') cs.owned = true;
        if (record.type === 'item_changed' && record.changeName === 'removed') cs.owned = false;
        if (record.type === 'item_purchased') cs.owned = true;
        if (record.type === 'item_sold') cs.owned = false;
        if (record.type === 'ability_added' && record.itemType === 'upgrade') cs.owned = true;
        if (record.type === 'ability_removed') cs.owned = false;
        if (record.type === 'ability_state') {
            if (typeof record.cooldownEnd === 'number') cs.cooldownEnd = record.cooldownEnd;
            cs.owned = true;
        }
        this.counterspell.set(record.player, cs);
    }

    _objectives(record) {
        this._markStream('objectives');
        if (record.type === 'urn_drop' && Number.isInteger(record.previousCarrier)) {
            const row = this._ensure(record.previousCarrier);
            if (row) {
                this._avail(row, 'objectives');
                row.urnDrops++;
                if (record.carrierDied) row.urnDropsCarrierDied++;
            }
        }
        if (record.type === 'urn_steal' && Number.isInteger(record.previousCarrier)) {
            const row = this._ensure(record.previousCarrier);
            if (row) {
                this._avail(row, 'objectives');
                row.urnStealsAgainst++;
            }
        }
    }

    _match(record) {
        this._markStream('match');
        if (record.type === 'game_over' && record.winningTeam != null) {
            this.state.winningTeam = record.winningTeam;
        }
        if (record.type === 'match_rules' || record.type === 'match_state') {
            if (record.m_iWinningTeam != null && record.m_iWinningTeam !== 0) {
                this.state.winningTeam ??= record.m_iWinningTeam;
            }
        }
        this._flushUlts(record.tick);
        if (record.type === 'game_over') this._finalizeMatch();
    }

    _flushUlts(tick) {
        if (!this.ultCasts.length) return;
        this.ultCasts = attributeUltHits(this.ultCasts, this.ultEffects);
        this.ultEffects = this.ultEffects.filter((e) => e.tick > tick - TICK_RATE * 30);
        const done = [];
        const keep = [];
        for (const cast of this.ultCasts) {
            if (cast.hit || tick > cast.endTick) done.push(cast);
            else keep.push(cast);
        }
        this.ultCasts = keep;
        for (const cast of done) {
            if (cast.hit) continue;
            const row = this._ensure(cast.player);
            if (!row) continue;
            this._avail(row, 'abilities_used');
            row.whiffedUlts++;
            row.whiffs.push({
                clock: cast.clock ?? null,
                abilityId: cast.abilityId,
                name: cast.name,
                windowSeconds: cast.windowSeconds,
            });
        }
    }

    _finalizeMatch() {
        this._flushUlts(Number.MAX_SAFE_INTEGER);
        const winning = this.state.winningTeam;
        const finished = winning === 2 || winning === 3;

        // Net-worth ranks among teammates.
        /** @type {Map<number, Array<{ row: import('./types.js').AccountStats, nw: number }>>} */
        const teams = new Map();
        for (const row of Object.values(this.state.accounts)) {
            if (row.team !== 2 && row.team !== 3) continue;
            const nw = row.netWorth ?? this.lastNetWorth.get(row.player) ?? null;
            row.netWorth = nw;
            if (nw == null) continue;
            const list = teams.get(row.team) ?? [];
            list.push({ row, nw });
            teams.set(row.team, list);
        }
        for (const [, list] of teams) {
            list.sort((a, b) => b.nw - a.nw || (a.row.player ?? 0) - (b.row.player ?? 0));
            list.forEach((entry, index) => {
                entry.row.netWorthRank = index + 1;
                entry.row.teammates = list.length;
                entry.row.lowestNetWorthOnTeam = index === list.length - 1 && list.length > 1;
            });
        }

        for (const row of Object.values(this.state.accounts)) {
            row.winningTeam = finished ? winning : null;
            if (!finished) {
                row.lost = null;
                row.sscOpponents = [];
                continue;
            }
            row.lost = row.team != null && row.team !== winning;
            if (!row.lost) {
                row.sscOpponents = [];
                continue;
            }
            // Every enemy on the winning team counts once.
            row.sscOpponents = [...this.roster.entries()]
                .filter(([, info]) => info.team === winning)
                .map(([player, info]) => ({
                    accountId: parseAccountId(info.accountId),
                    name: info.name ?? `Player ${player}`,
                    hero: info.hero ?? null,
                    player,
                    missingAccountId: parseAccountId(info.accountId) == null,
                }));
        }

        this.state.roster = [...this.roster.entries()].map(([player, info]) => ({
            player,
            name: info.name,
            accountId: parseAccountId(info.accountId),
            team: info.team,
            hero: info.hero,
        }));
    }

    snapshot() {
        // Close any expired ults without requiring game_over (CDN mid-match).
        const latestTick = Math.max(
            0,
            ...this.ultCasts.map((c) => c.endTick),
            ...this.ultEffects.map((e) => e.tick),
        );
        if (latestTick) this._flushUlts(latestTick);

        // If we already know a winner from rules, finalize SSC / ranks once.
        if ((this.state.winningTeam === 2 || this.state.winningTeam === 3)
            && Object.values(this.state.accounts).some((row) => row.lost == null)) {
            this._finalizeMatch();
        }

        // Strip internal bookkeeping.
        const accounts = {};
        for (const [key, row] of Object.entries(this.state.accounts)) {
            const pub = { ...row };
            delete pub._nemesisCounts;
            accounts[key] = pub;
            // Mirror availability of match-level streams.
            for (const stream of Object.keys(this.state.streams)) {
                if (this.state.streams[stream]) pub.available[stream] = true;
            }
            if (this.state.trackingFrom != null) pub.trackingFrom = this.state.trackingFrom;
        }
        return {
            accounts,
            streams: { ...this.state.streams },
            trackingFrom: this.state.trackingFrom,
            winningTeam: this.state.winningTeam,
            roster: this.state.roster,
            unspentThreshold: UNSPENT_SOULS_THRESHOLD,
            version: this.version,
        };
    }
}
