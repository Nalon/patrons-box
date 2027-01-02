import { EntityOperation } from 'deadem';
import { TICK_RATE } from '../config.js';
import { field } from '../engine/engine.js';
import { stringToken } from './string-token.js';
import table from './item-names.json' with { type: 'json' };

// Item and ability names by CUtlStringToken hash, from deadlock-api's public item list (npm run data:items).
const names = new Map(table.items.map((row) => [row.id, row]));
export const itemTable = { source: table.source, built: table.built, count: table.count };
export const itemInfo = (id) => Number.isInteger(id) ? names.get(id >>> 0) ?? null : null;
export const itemName = (id) => { const row = itemInfo(id); return row ? row.name ?? row.className : null; };
export const abilityNameId = (name) => typeof name === 'string' && /^[a-zA-Z0-9_]+$/.test(name) ? stringToken(name) : null;

// AbilitiesChanged.change: 0 accompanied every purchase on both reference inputs. 2 accompanied every sale, and
// every other 2 on the replay (65) came in the same tick as the same player's purchase of the item that used it
// up as a component. -1 appeared once and is unidentified.
const changeNames = { 0: 'added', 2: 'removed' };
const cooldownFields = {
    cooldownStart: 'm_flCooldownStart', cooldownEnd: 'm_flCooldownEnd', stoppedRemaining: 'm_flStoppedCooldownRemaining',
    charges: 'm_iRemainingCharges', chargeStart: 'm_flChargeRechargeStart', chargeEnd: 'm_flChargeRechargeEnd', upgradeInfo: 'm_nUpgradeInfo',
};
const timeFields = new Set(['cooldownStart', 'cooldownEnd', 'chargeStart', 'chargeEnd']);
const keys = Object.keys(cooldownFields);
const paths = Object.values(cooldownFields);
// CurrencyChanged.userid / ItemPurchaseNotification.userid / AbilitiesChanged.purchaserPlayerSlot
// are player slots (= controller index - 1). Controllers are usually 1–12, but a gap in the lower
// slots can push a real player onto controller 13+ (userid >= 12). Only non-slots (−1, null, …)
// stay unmapped.
export const slotPlayer = (slot) => Number.isInteger(slot) && slot >= 0 ? slot + 1 : null;
// m_nUpgradeInfo bits 16–19 were 0, 1, 3, 7 or 15 on both inputs: unlocked, then upgrade tiers 1–3 bought with ability points.
const upgradesOf = (info) => Number.isInteger(info) ? Math.max(0, [...((info >>> 16) & 0xf).toString(2)].filter((bit) => bit === '1').length - 1) : undefined;

function describe(id) {
    const row = itemInfo(id);
    if (!row) return { item: id, name: null };
    return {
        item: id, name: row.name ?? row.className, className: row.className, itemType: row.type,
        ...(row.slot ? { slot: row.slot } : {}), ...(row.tier != null ? { tier: row.tier } : {}), ...(row.cost != null ? { cost: row.cost } : {}),
    };
}

export class ItemTracker {
    constructor(engine, record) {
        this.engine = engine;
        this.record = record;
        this.owned = new Map(); // ability entity index -> { player, item }
        this.pending = []; // purchases without a userid, waiting for the same tick's AbilitiesChanged
        this.changed = new Map(); // `${tick}/${item}` -> player, from this tick's AbilitiesChanged
    }

    // Some ItemPurchaseNotification messages carry no userid (18 of 228 on the replay). The AbilitiesChanged
    // message for the same item in the same tick names the player.
    onMessage(name, data) {
        const { tick } = this.engine;
        if (name === 'ItemPurchaseNotification') {
            const record = { type: data.sell ? 'item_sold' : 'item_purchased', fields: { player: slotPlayer(data.userid), ...describe(data.abilityId), quickbuy: data.quickbuy === true } };
            record.fields.player ??= this.changed.get(`${tick}/${data.abilityId}`) ?? null;
            if (record.fields.player === null) this.pending.push({ tick, record });
            else this.record('items', record.type, record.fields);
        } else if (name === 'AbilitiesChanged') {
            const player = slotPlayer(data.purchaserPlayerSlot);
            if (this.changed.size > 64) this.changed.clear();
            this.changed.set(`${tick}/${data.abilityId}`, player);
            const waiting = this.pending.findIndex((entry) => entry.tick === tick && entry.record.fields.item === data.abilityId);
            if (waiting >= 0) {
                const [{ record }] = this.pending.splice(waiting, 1);
                this.record('items', record.type, { ...record.fields, player });
            }
            this.record('items', 'item_changed', { player, ...describe(data.abilityId), change: data.change, changeName: changeNames[data.change] ?? null });
        }
    }

    flush() {
        const { tick } = this.engine;
        while (this.pending.length && this.pending[0].tick < tick) {
            const { tick: at, record } = this.pending.shift();
            this.record('items', record.type, record.fields, at);
        }
    }

    // Server time (s) -> match clock, pauses included.
    clock(seconds) {
        if (!Number.isFinite(seconds) || seconds <= 0) return null;
        const clock = this.engine.clockOf(seconds * TICK_RATE);
        return clock == null ? null : +clock.toFixed(3);
    }

    onEntity(event) {
        const { entity, operation } = event;
        const known = this.owned.get(entity.index);
        if (operation === EntityOperation.DELETE || operation === EntityOperation.LEAVE) {
            if (!known) return;
            this.owned.delete(entity.index);
            this.record('items', 'ability_removed', { player: known.player, entity: entity.index, item: known.item, name: itemName(known.item) });
            return;
        }
        const id = known?.item ?? field(entity, 'm_nSubclassID');
        if (!known && !itemInfo(id)) return;
        let player = known?.player;
        if (!known) {
            const owner = this.engine.demo.getEntityByHandle(field(entity, 'm_hOwnerEntity'));
            if (owner?.class.name !== 'CCitadelPlayerPawn') return;
            player = this.engine.ctx.controllerOfPawn(owner.index);
            if (!player) return;
            this.owned.set(entity.index, { player, item: id });
        }
        const values = known ? event.getChanges(paths) : paths.map((name) => field(entity, name));
        const changes = {};
        for (let i = 0; i < keys.length; i++) {
            if (values[i] === undefined) continue;
            changes[keys[i]] = timeFields.has(keys[i]) ? this.clock(values[i]) : typeof values[i] === 'number' ? +values[i].toFixed(3) : values[i];
        }
        if (Object.hasOwn(changes, 'upgradeInfo')) changes.upgrades = upgradesOf(changes.upgradeInfo);
        if (!known || Object.keys(changes).length) {
            this.record('items', known ? 'ability_state' : 'ability_added', { player, entity: entity.index, ...(known ? { item: id, name: itemName(id) } : describe(id)), ...changes });
        }
    }
}
