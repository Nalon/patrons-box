// @ts-check
// Draws the dynamic map on a canvas the size of assets/midtown_base.png, with the game's own minimap icons, tints
// and sizes (panorama/styles/hud_minimap.css). Sizes below are the stylesheet's pixels; the base image has 2.04
// image pixels per HUD pixel (the 1024 px texture shows at about 502 px on a 1080p HUD).
import {
    classifyElevation,
    detectTunnelLayer,
    portraitOpacityForLayer,
    readTunnelMaskData,
} from './elevation.js';
import { BOUNDS, BUFF_TYPES, IMAGE, TROOPER_SAMPLE_TTL, zipLinks } from './map-state.js';
import { markerScaleForZoom } from './viewport.js';

const HUD = 2.04;
/** Native alive-hero portrait radius in logical IMAGE / map space (OBS 1×). */
export const HERO_RADIUS = 13 * HUD;
// Pages are served at /m/<module>/<page>, so the module's files are at ./files/ relative to the page.
const icon = (name) => `./files/assets/icons/${name}`;
const BASE = './files/assets/midtown_base.png';
const SUBWAY = './files/assets/midtown_mid_tunnels.png';
const RAT = './files/assets/midtown_rat_tunnels.png';
/** Dim the base map when a tunnel overlay is active so passages stay readable. */
const BASE_DIM_WHEN_TUNNEL = 0.45;
/** Tunnel PNGs need CORS so getImageData works under CSP `sandbox allow-scripts` (opaque null origin; assets send ACAO: null). */
const TUNNEL_SRCS = new Set([SUBWAY, RAT]);

export const COLORS = {
    team2: '#E7B659', team3: '#5B79E6',                       // ColorTeam1 / ColorTeam2 (spectator)
    friend: '#FFEFD7', enemy: '#ff410d', enemyObjective: '#DC4C2F',
    lane: { 1: '#FFDF40', 4: '#2EC7E6', 6: '#6BB247' },       // yellowLane, blueLane, purpleLane (drawn green)
    neutral: '#8d93a6', trooperFriend: '#58d65c',
    rift: '#7ff5e6', rem: '#ffae42', rejuv: 'rgb(130, 255, 249)',
    buff: { gun: '#FFCC80', survival: '#D7FF9A', casting: '#E1A6FF', movement: '#99FFDD', souls: '#7ee8ff' },
};
const BUFF_ICON = { gun: 'powerup_weapon.svg', survival: 'powerup_health.svg', casting: 'powerup_magic.svg', movement: 'powerup_movement.svg', souls: 'powerup_souls_png.png' };

/** @type {Map<string, HTMLImageElement>} */
const images = new Map();
/** @type {Map<string, HTMLCanvasElement>} */
const tinted = new Map();
let onLoad = () => {};

function image(src) {
    let img = images.get(src);
    if (!img) {
        img = new Image();
        // Must set before src. Tunnel masks are read with getImageData; without CORS the
        // offscreen canvas is tainted under sandbox (null origin) and draw() throws.
        if (TUNNEL_SRCS.has(src)) img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        img.onload = () => onLoad();
        img.src = src;
        images.set(src, img);
    }
    return img.complete && img.naturalWidth ? img : null;
}

/** The icon recoloured like Panorama's wash-color: the colour, shaded by the icon's own brightness and alpha. */
function tint(src, color, size) {
    const key = `${src}|${color}|${size}`;
    const cached = tinted.get(key);
    if (cached) return cached;
    const img = image(src);
    if (!img) return null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.max(1, Math.round(size));
    const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    if (color) {
        g.globalCompositeOperation = 'multiply';
        g.fillStyle = color;
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.globalCompositeOperation = 'destination-in';
        g.drawImage(img, 0, 0, canvas.width, canvas.height);
    }
    tinted.set(key, canvas);
    return canvas;
}

export const toImage = (x, y) => [IMAGE.x + (x + BOUNDS) / (2 * BOUNDS) * IMAGE.size, IMAGE.y + (BOUNDS - y) / (2 * BOUNDS) * IMAGE.size];
const fowToImage = (fx, fy) => [IMAGE.x + fx / 256 * IMAGE.size, IMAGE.y + (256 - fy) / 256 * IMAGE.size];
const health = (row) => row.mhp > 0 && Number.isFinite(row.hp) ? Math.max(0, Math.min(1, row.hp / row.mhp)) : 1;
const weakened = (row) => row.ph === 1 && row.as === 3;

/** Compact HP fill under a hero portrait: emerald / amber / crimson by remaining fraction. */
function heroHealthFill(ratio) {
    if (ratio > 0.5) return '#22c55e';
    if (ratio > 0.25) return '#f59e0b';
    return '#ef4444';
}

/**
 * Centered elevation arrow on a hero portrait. Underground = down, highground = up.
 * Dark outline keeps it crisp on both Archmother and Hidden King themes.
 * Dimensions and strokes scale with `iconScale` so zoomed Map Replay keeps
 * screen-pixel size under `ctx.scale(zoom, zoom)`.
 * @param {CanvasRenderingContext2D} g
 * @param {number} x
 * @param {number} y
 * @param {'underground' | 'highground'} kind
 * @param {number} portraitR
 * @param {number} [iconScale]
 */
function drawElevationArrow(g, x, y, kind, portraitR, iconScale = 1) {
    const h = Math.max(10 * iconScale, portraitR * 0.72);
    const w = h * 0.55;
    const dir = kind === 'underground' ? 1 : -1;
    g.save();
    g.translate(x, y);
    g.beginPath();
    g.moveTo(0, dir * h * 0.55);
    g.lineTo(w * 0.55, dir * h * -0.15);
    g.lineTo(w * 0.22, dir * h * -0.15);
    g.lineTo(w * 0.22, dir * h * -0.55);
    g.lineTo(-w * 0.22, dir * h * -0.55);
    g.lineTo(-w * 0.22, dir * h * -0.15);
    g.lineTo(-w * 0.55, dir * h * -0.15);
    g.closePath();
    g.lineJoin = 'round';
    g.lineWidth = 3.5 * iconScale;
    g.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    g.stroke();
    g.fillStyle = '#f4f6fb';
    g.fill();
    g.lineWidth = 1.25 * iconScale;
    g.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    g.stroke();
    g.restore();
}

/**
 * Draw a crisp health bar centred under a portrait. Skips cleanly when max health is unknown.
 * Width / height / border / inset scale with `iconScale` (native at 1×).
 * @param {CanvasRenderingContext2D} g
 * @param {number} x
 * @param {number} y
 * @param {number} healthValue
 * @param {number} maxHealth
 * @param {number} [iconScale]
 */
function drawHeroHealthBar(g, x, y, healthValue, maxHealth, iconScale = 1) {
    if (!Number.isFinite(healthValue) || !Number.isFinite(maxHealth) || maxHealth <= 0) return;
    const ratio = Math.max(0, Math.min(1, healthValue / maxHealth));
    const barW = 50 * iconScale;
    const barH = 7 * iconScale;
    const left = Math.round(x - barW / 2) + 0.5;
    const top = Math.round(y) + 0.5;
    g.save();
    g.fillStyle = '#11131a';
    g.fillRect(left, top, barW, barH);
    g.lineWidth = Math.max(0.5, 1 * iconScale);
    g.strokeStyle = 'rgba(255, 255, 255, 0.4)';
    g.strokeRect(left, top, barW, barH);
    const inset = Math.max(0.5, 1 * iconScale);
    const fillW = Math.max(0, (barW - inset * 2) * ratio);
    if (fillW > 0) {
        g.fillStyle = heroHealthFill(ratio);
        g.fillRect(left + inset, top + inset, fillW, barH - inset * 2);
    }
    g.restore();
}

/** Reuse map-feed dots for special troopers; sampled NPC positions can stop updating out of view. */
function specialTroopers(state, dots, clock) {
    const matches = [];
    for (const [entity, row] of Object.entries(state.tr)) {
        if (row.x === undefined || (clock != null && row.s != null && clock - row.s > TROOPER_SAMPLE_TTL)) continue;
        const [x, y] = toImage(row.x, row.y);
        for (const dot of dots) {
            if (dot.team !== row.t) continue;
            const distance = Math.hypot(dot.x - x, dot.y - y);
            if (distance <= IMAGE.size * 600 / (2 * BOUNDS)) matches.push({ entity, kind: row.k, dot, distance });
        }
    }
    const used = new Set();
    const assigned = new Map();
    for (const { entity, kind, dot } of matches.sort((a, b) => a.distance - b.distance)) {
        if (used.has(entity) || assigned.has(dot)) continue;
        used.add(entity);
        assigned.set(dot, kind);
    }
    return assigned;
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {() => void} requestDraw called when an icon finishes loading
 */
export function createRenderer(canvas, requestDraw) {
    onLoad = requestDraw;
    canvas.width = IMAGE.width;
    canvas.height = IMAGE.height;
    const context = (target) => /** @type {CanvasRenderingContext2D} */ (target.getContext('2d'));
    const layer = () => Object.assign(document.createElement('canvas'), { width: IMAGE.width, height: IMAGE.height });
    const screen = context(canvas);
    // What rarely changes is drawn once and reused, so a frame only has to draw what moves.
    const below = context(layer()), above = context(layer());
    let g = screen;
    /** Alive hero portrait centres in canvas space for Map Replay hit-testing (report only). */
    /** @type {Array<{ player: number, x: number, y: number, r: number }>} */
    let heroHits = [];
    /** Cached RGBA for tunnel footprint hit-tests (null = missing / CORS fallback to AABB). */
    /** @type {{ subway: ImageData | null, rat: ImageData | null }} */
    const tunnelMasks = { subway: null, rat: null };
    /** Once true, do not retry getImageData every frame (success or safe failure). */
    /** @type {{ subway: boolean, rat: boolean }} */
    const tunnelMaskAttempted = { subway: false, rat: false };
    /** @type {'ground' | 'subway' | 'rat' | null} */
    let lastMapLayer = null;

    function cacheTunnelMask(/** @type {'subway' | 'rat'} */ which, src) {
        if (tunnelMaskAttempted[which]) return;
        const img = image(src);
        if (!img) return; // still loading; try again on a later frame
        // Never throw from here — a tainted canvas would abort the whole draw().
        tunnelMaskAttempted[which] = true;
        tunnelMasks[which] = readTunnelMaskData(img, IMAGE.width, IMAGE.height, {
            createCanvas(width, height) {
                const off = document.createElement('canvas');
                off.width = width;
                off.height = height;
                return off;
            },
        });
    }

    function sprite(src, x, y, size, { color = null, alpha = 1, rotate = 0 } = {}) {
        const px = size * HUD;
        const art = tint(src, color, px);
        if (!art) return;
        g.save();
        g.globalAlpha = alpha;
        g.translate(x, y);
        if (rotate) g.rotate(rotate);
        g.drawImage(art, -px / 2, -px / 2, px, px);
        g.restore();
    }

    /** An objective: outline plus a fill that drains from the top as it loses health. */
    function healthIcon(bg, fill, x, y, size, color, fraction, rotate = 0) {
        sprite(icon(bg), x, y, size, { color, alpha: 0.95, rotate });
        const px = size * HUD;
        const art = tint(icon(fill), color, px);
        if (!art) return;
        if (fraction <= 0) return;
        g.save();
        g.translate(x, y);
        if (rotate) g.rotate(rotate);
        // Clip to the lower part of the icon (in the icon's own frame, so a turned Patron arc drains towards its open side).
        g.beginPath();
        g.rect(-px / 2, px / 2 - px * fraction, px, px * fraction);
        g.clip();
        g.drawImage(art, -px / 2, -px / 2, px, px);
        g.restore();
    }

    /**
     * @param {any} state map state at the moment shown
     * @param {{ layers: Record<string, boolean>, perspective: number | null, players: Array<any>, clock: number | null, changed: boolean,
     *   mapLayer?: 'ground' | 'subway' | 'rat',
     *   viewport?: { scale: number, tx: number, ty: number } }} view
     *   changed: something other than the heroes, troopers and urn changed since the last draw
     *   mapLayer: Ground / Subway / Rat tunnels (Map Replay); OBS broadcast stays on ground
     *   viewport: optional Map Replay zoom/pan (canvas-space translate then scale). OBS omits it.
     */
    function draw(state, view) {
        const { layers, perspective } = view;
        const mapLayer = view.mapLayer === 'subway' || view.mapLayer === 'rat' ? view.mapLayer : 'ground';
        // Base + tunnel overlay live on the cached "below" layer; invalidate when the Map Layer flips.
        if (mapLayer !== lastMapLayer) {
            view.changed = true;
            lastMapLayer = mapLayer;
        }
        const spectator = perspective !== 2 && perspective !== 3;
        const friendTeam = spectator ? 2 : perspective;
        const teamColor = (team) => team === 2 ? COLORS.team2 : team === 3 ? COLORS.team3 : COLORS.neutral;
        const objectiveColor = (row) => {
            if (row.t !== 2 && row.t !== 3) return COLORS.neutral;
            if (spectator) return teamColor(row.t);
            if (row.t !== perspective) return COLORS.enemyObjective;
            return COLORS.lane[row.l] ?? COLORS.friend;
        };
        const unitColor = (team) => spectator ? teamColor(team) : team === perspective ? COLORS.friend : COLORS.enemy;
        const viewport = view.viewport;
        const zoomed = viewport && (viewport.scale !== 1 || viewport.tx !== 0 || viewport.ty !== 0);

        // Tunnel overlays share the base map's canvas (1037×1147, offset 8,61). No extra
        // perspective transform: team "Seen from" only changes colours, not map rotation.
        if (mapLayer === 'subway') cacheTunnelMask('subway', SUBWAY);
        if (mapLayer === 'rat') cacheTunnelMask('rat', RAT);
        // Warm both masks when possible so layer detection stays accurate on Ground too.
        cacheTunnelMask('subway', SUBWAY);
        cacheTunnelMask('rat', RAT);

        if (view.changed) {
            g = below;
            g.clearRect(0, 0, canvas.width, canvas.height);
            drawBelow();
            g = above;
            g.clearRect(0, 0, canvas.width, canvas.height);
            drawAbove();
        }
        g = screen;
        g.clearRect(0, 0, canvas.width, canvas.height);
        // Apply zoom/pan inside the 2D context (not CSS transform) so markers stay crisp.
        // heroHits stay in logical IMAGE space; Map Replay inverts this same transform for hit-testing.
        if (zoomed) {
            g.save();
            g.translate(viewport.tx, viewport.ty);
            g.scale(viewport.scale, viewport.scale);
        }
        g.drawImage(below.canvas, 0, 0);
        drawTroopers();
        g.drawImage(above.canvas, 0, 0);
        drawUrn();
        drawHeroes();
        if (zoomed) g.restore();

        function drawBelow() {
            const base = image(BASE);
            if (base) {
                g.save();
                if (mapLayer !== 'ground') g.globalAlpha = BASE_DIM_WHEN_TUNNEL;
                g.drawImage(base, 0, 0, IMAGE.width, IMAGE.height);
                g.restore();
            }
            // Tunnel overlay under objectives / heroes so portraits stay legible.
            if (mapLayer === 'subway' || mapLayer === 'rat') {
                const overlay = image(mapLayer === 'subway' ? SUBWAY : RAT);
                if (overlay) g.drawImage(overlay, 0, 0, IMAGE.width, IMAGE.height);
            }

            // Zip lines: each stretch in the colour of the team holding it (nodes change team as lanes are pushed).
            if (layers.showZiplines) {
                g.save();
                g.lineCap = 'round';
                g.lineWidth = 2 * HUD;
                for (const [id, other] of zipLinks(state.zipGeo)) {
                    const node = state.zipGeo[id], next = state.zipGeo[other];
                    if (node.x === undefined || next.x === undefined) continue;
                    const team = state.zip[id] === state.zip[other] ? state.zip[id] : 0;
                    const held = team === 2 || team === 3;
                    g.strokeStyle = held ? objectiveColor({ t: team, l: node.l }) : COLORS.neutral;
                    g.globalAlpha = held ? 0.85 : 0.35;
                    const [x1, y1] = toImage(node.x, node.y);
                    const [x2, y2] = toImage(next.x, next.y);
                    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
                }
                g.restore();
            }

            // Neutral camps: one icon per spawn point while any of its neutrals lives.
            if (layers.showCamps) {
                /** @type {Array<{ x: number, y: number, tier: number, alive: boolean }>} */
                const camps = [];
                for (const row of Object.values(state.neu)) {
                    if (row.sx === undefined) continue;
                    let camp = camps.find((c) => Math.hypot(c.x - row.sx, c.y - row.sy) < 700);
                    if (!camp) { camp = { x: row.sx, y: row.sy, tier: 0, alive: false }; camps.push(camp); }
                    camp.tier = Math.max(camp.tier, row.tier ?? 1);
                    if (!row.dead) camp.alive = true;
                }
                for (const camp of camps) {
                    if (!camp.alive) continue;
                    const [x, y] = toImage(camp.x, camp.y);
                    sprite(icon(['neutral_small.png', 'neutral_small.png', 'neutral_medium.png', 'neutral_large.png'][camp.tier] ?? 'neutral_small.png'), x, y, 24);
                }
            }
            if (layers.showSinners) {
                for (const row of Object.values(state.sin)) {
                    if (row.dead || row.x === undefined) continue;
                    const [x, y] = toImage(row.x, row.y);
                    sprite(icon('neutral_vault.png'), x, y, 24);
                }
            }

            // Shops: lane shops while open (they close when their Guardian falls), and the neutral Curiosity shops.
            for (const row of Object.values(state.shop)) {
                if (row.x === undefined || row.open === false) continue;
                const secret = row.t !== 2 && row.t !== 3;
                if (secret ? !layers.showSecretShops : !layers.showShops) continue;
                const [x, y] = toImage(row.x, row.y);
                sprite(icon('minimap_shop.png'), x, y, 18, { alpha: secret ? 0.95 : 1 });
            }

            // Bridge buffs: shown while the spawner holds a powerup, with that powerup's icon.
            if (layers.showBuffs) {
                for (const spawner of Object.values(state.bsp)) {
                    if (!spawner.on || spawner.x === undefined) continue;
                    let type = null;
                    for (const buff of Object.values(state.buff)) {
                        const kind = BUFF_TYPES[buff.sub];
                        if (kind && buff.x !== undefined && Math.hypot(buff.x - spawner.x, buff.y - spawner.y) < 500 && buff.act !== false) type = kind;
                    }
                    const [x, y] = toImage(spawner.x, spawner.y);
                    if (type) sprite(icon(BUFF_ICON[type]), x, y, 20, { color: COLORS.buff[type] });
                }
            }
            if (layers.showRejuvenator) {
                for (const row of Object.values(state.rej)) {
                    if (row.picked || row.x === undefined) continue;
                    const [x, y] = toImage(row.x, row.y);
                    sprite(icon('rejuv_crystal.png'), x, y, 16, { color: COLORS.rejuv });
                }
            }

        }

        function drawTroopers() {
            // Troopers, as the game's own minimap feed lists them (slots parked under the bases are hidden).
            const dots = [];
            for (const [fx, fy, flags] of Object.values(state.fow)) {
                if (!(flags & 4) || fy <= 3 || fy >= 253) continue;
                const [x, y] = fowToImage(fx, fy);
                dots.push({ x, y, team: flags & 1 ? 2 : 3 });
            }
            if (layers.showTroopers) {
                const size = 4.5 * HUD;
                for (const { x, y, team } of dots) {
                    g.fillStyle = spectator ? teamColor(team) : team === perspective ? COLORS.trooperFriend : COLORS.enemy;
                    g.strokeStyle = 'rgba(0,0,0,0.75)';
                    g.lineWidth = 2;
                    g.fillRect(x - size / 2, y - size / 2, size, size);
                    g.strokeRect(x - size / 2, y - size / 2, size, size);
                }
            }
            if (layers.showRiftTroopers || layers.showRemMinions) {
                for (const [{ x, y, team }, kind] of specialTroopers(state, dots, view.clock)) {
                    if (kind === 'rift' ? !layers.showRiftTroopers : !layers.showRemMinions) continue;
                    g.save();
                    g.lineWidth = 2.5;
                    g.strokeStyle = kind === 'rift' ? COLORS.rift : COLORS.rem;
                    g.fillStyle = unitColor(team);
                    g.shadowColor = g.strokeStyle;
                    g.shadowBlur = 8;
                    g.beginPath(); g.arc(x, y, 3.6 * HUD, 0, Math.PI * 2); g.fill(); g.stroke();
                    g.restore();
                }
            }

        }

        function drawAbove() {
            // Mid Boss: its marker while alive (with a health ring), dimmed while it is down.
            if (layers.showMidBoss) {
                const boss = Object.values(state.obj).find((row) => row.k === 'mid_boss' && !row.dead);
                const [x, y] = toImage(0, 0);
                if (boss) {
                    sprite(icon('super_neutral_marker.png'), x, y, 40);
                    const f = health(boss);
                    g.save();
                    g.lineWidth = 3;
                    g.strokeStyle = 'rgba(255,255,255,0.85)';
                    g.beginPath(); g.arc(x, y, 21 * HUD, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * f); g.stroke();
                    g.restore();
                } else {
                    g.save(); g.filter = 'grayscale(1) brightness(0.45)';
                    sprite(icon('super_neutral_marker.png'), x, y, 40, { alpha: 0.6 });
                    g.restore();
                }
            }

            // Objectives with their health.
            const order = { shrine: 0, base_guardian: 1, guardian: 2, walker: 3, patron: 4 };
            const objectives = Object.values(state.obj).filter((row) => row.k !== 'mid_boss' && row.x !== undefined).sort((a, b) => order[a.k] - order[b.k]);
            for (const row of objectives) {
                const [x, y] = toImage(row.x, row.y);
                const color = objectiveColor(row);
                const fraction = health(row);
                if (!layerFor(row, layers)) continue;
                if (row.dead) {
                    if (layers.showDestroyed) sprite(icon('boss_health_dead.png'), x, y, row.k === 'walker' || row.k === 'patron' ? 28 : 20, { color, alpha: 0.55 });
                    continue;
                }
                if (row.k === 'patron') {
                    const rotate = row.t === 2 ? Math.PI : 0;
                    if (weakened(row)) healthIcon('boss_health_final_stage2.png', 'boss_health_final_stage2_fill.png', x, y, 80, color, fraction, rotate);
                    else healthIcon('boss_health_final.png', 'boss_health_final_fill.png', x, y, 80, color, fraction, rotate);
                    continue;
                }
                if (row.k === 'walker') healthIcon('boss_health_t2.png', 'boss_health_fill_t2.png', x, y, 64, color, fraction);
                else if (row.k === 'shrine') healthIcon('boss_health_t2.png', 'boss_health_fill_t2.png', x, y, 32, color, fraction);
                else healthIcon('boss_health.png', 'boss_health_fill.png', x, y, 40, color, fraction);
            }

            // The Unstable Rift: falling (dim, pulsing ring) until its capture zone opens.
            if (layers.showRift) {
                for (const row of Object.values(state.rift)) {
                    if (row.x === undefined) continue;
                    const [x, y] = toImage(row.x, row.y);
                    riftIcon(x, y, 0.45, COLORS.enemy);
                }
                for (const row of Object.values(state.cash)) {
                    if (row.x === undefined || row.off || row.en !== 2) continue;
                    const [x, y] = toImage(row.x, row.y);
                    riftIcon(x, y, 1, row.t === 2 || row.t === 3 ? unitColor(row.t) : COLORS.rift);
                }
            }
        }

        function drawUrn() {
            if (!layers.showUrn) return;
            for (const row of Object.values(state.drop)) {
                if (row.off || row.x === undefined) continue;
                const [x, y] = toImage(row.x, row.y);
                const enemy = !spectator && row.t !== perspective;
                sprite(icon(enemy ? 'soul_jar_marker_return_enemy.png' : 'soul_jar_marker_return.png'), x, y, 48 * 0.5,
                    { color: spectator && (row.t === 2 || row.t === 3) ? teamColor(row.t) : null });
            }
            for (const row of Object.values(state.urn)) {
                if (row.x === undefined) continue;
                const [x, y] = toImage(row.x, row.y);
                sprite(icon('soul_jar_marker.png'), x, y, 32);
            }
        }

        function drawHeroes() {
            // Heroes: portraits with a ring in the team's colour (allies: the chosen team, or Hidden King for spectators).
            heroHits = [];
            const masks = {
                subway: tunnelMasks.subway,
                rat: tunnelMasks.rat,
            };
            // Inverse-scale portraits under zoom so stacked heroes separate in map space while
            // `ctx.scale(zoom, zoom)` keeps them crisp in screen pixels. OBS stays at scale 1.
            const iconScale = markerScaleForZoom(viewport?.scale ?? 1);
            for (const player of view.players) {
                const pos = state.hero[player.player];
                if (!pos || state.alive[player.player] === false) continue;
                const ally = player.team === friendTeam;
                if (ally ? !layers.showAllies : !layers.showEnemies) continue;
                const [x, y] = toImage(pos.x, pos.y);
                const r = HERO_RADIUS * iconScale;
                // Hit-testing stays active for every alive portrait regardless of layer opacity.
                // Radius matches the drawn portrait 1:1 at every zoom (inverse-transformed hover).
                heroHits.push({ player: player.player, x, y, r });
                const heroLayer = detectTunnelLayer(pos.z, pos.x, pos.y, masks);
                const alpha = portraitOpacityForLayer(heroLayer, mapLayer);
                const elevation = classifyElevation(pos.z, pos.x, pos.y, masks);
                g.save();
                g.globalAlpha = alpha;
                g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
                g.fillStyle = '#11131a'; g.fill();
                const portrait = player.icon ? image(player.icon) : null;
                if (portrait) { g.save(); g.clip(); g.drawImage(portrait, x - r, y - r, r * 2, r * 2); g.restore(); }
                g.lineWidth = 3.5 * iconScale;
                g.strokeStyle = unitColor(player.team);
                g.stroke();
                if (elevation === 'underground' || elevation === 'highground') {
                    drawElevationArrow(g, x, y, elevation, r, iconScale);
                }
                g.restore();
                if (layers.showHealthBars) {
                    drawHeroHealthBar(g, x, y + r + 4 * iconScale, player.health, player.maxHealth, iconScale);
                }
            }
        }
    }

    function riftIcon(x, y, alpha, ring) {
        const r = 16 * HUD;
        g.save();
        g.globalAlpha = alpha;
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
        g.fillStyle = '#000000'; g.fill();
        g.lineWidth = 3; g.strokeStyle = ring; g.stroke();
        g.restore();
        sprite(icon('minimap_icon_koth_png.png'), x, y, 32 * 0.7, { alpha });
    }

    return {
        draw,
        /** Centres + radii of alive hero portraits from the last draw (canvas / IMAGE space). */
        heroHits: () => heroHits,
    };
}

function layerFor(row, layers) {
    return { guardian: layers.showGuardians, base_guardian: layers.showBaseGuardians, walker: layers.showWalkers, shrine: layers.showShrines,
        patron: weakened(row) ? layers.showWeakenedPatron : layers.showPatron }[row.k] ?? true;
}
