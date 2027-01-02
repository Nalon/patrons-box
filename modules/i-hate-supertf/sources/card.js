// @ts-check
import { connect, ui } from '/sdk/module.js';
import { selectAccount, statOrUnavailable } from './account.js';

/** @type {import('/sdk/module.js').ModuleClient<any>} */
const m = await connect();
ui.theme(m.options.theme);
ui.fit(document.querySelector('main') ?? undefined);

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
ui.statsAsOf(m, $('clock'));

const STATS = {
    parried: {
        title: 'Times parried',
        stream: 'modifiers',
        read: (row) => ({ value: row?.timesParried ?? 0, detail: row?.name ? ui.escape(row.name) : '' }),
    },
    'soul-bag': {
        title: 'Biggest soul bag dropped',
        stream: 'soul_bags',
        read: (row) => {
            const bag = row?.biggestBag;
            if (!bag) return { value: 0, detail: 'No bags dropped' };
            return {
                value: bag.amount,
                detail: bag.clock != null ? `at ${ui.clock(bag.clock)}${bag.outcome ? ` · ${bag.outcome}` : ''}` : (bag.outcome ?? ''),
            };
        },
    },
    whiffs: {
        title: 'Whiffed ults',
        stream: 'abilities_used',
        read: (row) => ({
            value: row?.whiffedUlts ?? 0,
            detail: row?.whiffs?.length ? row.whiffs.slice(-3).map((w) => w.name).join(' · ') : '',
        }),
    },
    'death-slam': {
        title: 'Hit by Death Slam',
        stream: 'damage',
        read: (row) => ({ value: row?.deathSlamCount ?? 0, detail: 'Distinct Lash Death Slam landings taken' }),
    },
    deaths: {
        title: 'Deaths and souls fed',
        stream: 'kills',
        dual: true,
        read: (row) => ({
            deaths: row?.deaths ?? 0,
            souls: row?.soulsFed ?? 0,
            detail: row?.name ? ui.escape(row.name) : '',
        }),
    },
};

const stat = STATS[m.source] ?? STATS.parried;
$('title').textContent = stat.title;

function draw() {
    const { row, note, unavailable } = selectAccount(m.state, m.settings.account);
    const missing = unavailable[stat.stream] === true && !row?.available?.[stat.stream];
    const status = $('status');
    status.hidden = true;
    status.textContent = '';

    if (!m.match) {
        $('value').textContent = '—';
        $('detail').textContent = '';
        status.hidden = false;
        status.textContent = 'Waiting for match data';
        return;
    }
    if (note && !row) {
        $('value').innerHTML = '<span class="unavailable">unavailable</span>';
        $('detail').textContent = note;
        return;
    }
    if (missing) {
        $('value').innerHTML = '<span class="unavailable">unavailable</span>';
        $('detail').textContent = `${stat.stream} stream missing`;
        return;
    }

    const data = stat.read(row);
    if (stat.dual) {
        $('value').className = 'value dual';
        $('value').innerHTML = `<div class="pair"><b>${ui.number(data.deaths)}</b><span>Deaths</span></div>`
            + `<div class="pair"><b>${ui.number(data.souls)}</b><span>Souls fed</span></div>`;
    } else {
        $('value').className = 'value';
        const display = statOrUnavailable(false, data.value);
        $('value').textContent = typeof display === 'number' ? ui.number(display) : String(display);
    }
    $('detail').innerHTML = data.detail || '';
    if (m.error) {
        status.hidden = false;
        status.textContent = m.error;
    }
}

for (const event of ['$state', '$settings', '$match', '$reset', '$error', 'players']) m.on(event, draw);
draw();
