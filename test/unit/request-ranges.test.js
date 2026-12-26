import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadModules, readManifest } from '../../packages/server/src/modules/loader.js';
import { describeRequest, expandFields } from '../../packages/server/src/modules/request-reference.js';

const dynamicMap = fileURLToPath(new URL('../../modules/dynamic-map', import.meta.url));
const expand = (...fields) => expandFields({ as: 'lab', fields });
const index = (value) => String(value).padStart(4, '0');

test('an index range stands for every index between its ends, both included', () => {
    assert.deepEqual(expand('m_vec.0000..0003.m_x'), ['m_vec.0000.m_x', 'm_vec.0001.m_x', 'm_vec.0002.m_x', 'm_vec.0003.m_x']);
    assert.deepEqual(expand('m_vec.0098..0101'), ['m_vec.0098', 'm_vec.0099', 'm_vec.0100', 'm_vec.0101']);
    assert.deepEqual(expand('m_vec.08..11'), ['m_vec.08', 'm_vec.09', 'm_vec.10', 'm_vec.11']);
    assert.deepEqual(expand('m_vec.8..11'), ['m_vec.8', 'm_vec.9', 'm_vec.10', 'm_vec.11']);
    assert.deepEqual(expand('m_vec.0..1'), ['m_vec.0', 'm_vec.1']);
    assert.deepEqual(expand('m_vec.0005..0005'), ['m_vec.0005']);
});

test('ranges mix with plain fields, and several in one field select every combination', () => {
    assert.deepEqual(expand('position', 'm_a.0000..0001.m_x', 'm_iHealth', 'm_b.0002..0003'),
        ['position', 'm_a.0000.m_x', 'm_a.0001.m_x', 'm_iHealth', 'm_b.0002', 'm_b.0003']);
    assert.deepEqual(expand('m_a.0000..0001.m_b.0..2.m_x'),
        ['0000', '0001'].flatMap((a) => [0, 1, 2].map((b) => `m_a.${a}.m_b.${b}.m_x`)));
    const plain = ['m_b', 'm_a'];
    assert.equal(expandFields({ as: 'lab', fields: plain }), plain);
});

test('a range that cannot be read is refused by request and field', () => {
    for (const [field, reason] of [
        ['m_vec.0003..0001', /Request lab: "m_vec\.0003\.\.0001" has a range that runs backwards \(0003\.\.0001\)/],
        ['m_vec.000..0100', /pads the ends of its range differently \(000\.\.0100\)/],
        ['m_vec.0..0100', /pads the ends of its range differently/],
        ['m_vec.0..99999999999999999999', /too large a number/],
        ...['m_vec.0000..', 'm_vec...0003', 'm_vec..m_x', 'm_vec.0..3..5', 'm_vec.a..c', 'm_vec.-1..3', 'm_vec0..3', 'm_vec.0..3x', '0..3', '..']
            .map((name) => [name, /Request lab: ".*" has a malformed range/]),
    ]) assert.throws(() => expand(field), reason, field);
    assert.throws(() => expand('m_vec.0000..0003', 'm_vec.0002'), /Request lab: m_vec\.0002 is selected twice/);
    assert.throws(() => expand('m_vec.0000..0003', 'm_vec.0003..0005'), /m_vec\.0003 is selected twice/);
});

test('the field limit counts the fields a range stands for', () => {
    assert.equal(expand('m_vec.0000..0127').length, 128);
    assert.throws(() => expand('m_vec.0000..0128'), /Request lab: its ranges come to 129 fields\. A request can have 128: split it into several/);
    assert.throws(() => expand('m_vec.0000..0126', 'm_a', 'm_b'), /come to 129 fields/);
    assert.throws(() => expand('m_a.0..99.m_b.0..99'), /come to 10000 fields/);
    // Counted, not written out: this would never finish otherwise.
    assert.throws(() => expand('m_a.0..999999999.m_b.0..999999999'), /A request can have 128/);
});

test('a range selects the same data as its fields listed by hand', () => {
    const entity = 'CCitadelTrooperMinimap';
    const range = describeRequest({ as: 'lab', entity, fields: ['m_vecFOWEntities.0000..0011.m_nPosX'] });
    const listed = describeRequest({ as: 'lab', entity, fields: Array.from({ length: 12 }, (_, i) => `m_vecFOWEntities.${index(i)}.m_nPosX`) });
    assert.deepEqual(range, listed);
    // The names are checked against the data reference after they are written out.
    assert.throws(() => describeRequest({ as: 'lab', entity, fields: ['m_vecFOWEntities.0190..0193.m_nPosX'] }), /Unknown field m_vecFOWEntities\.0192\.m_nPosX/);
    assert.throws(() => describeRequest({ as: 'lab', entity, fields: ['m_vecFOWEntities.0..3.m_nPosX'] }), /Unknown field m_vecFOWEntities\.0\.m_nPosX/);
});

test('a module with a bad range does not load, and says why', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'patrons-box-ranges-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const target = path.join(root, 'dynamic-map');
    cpSync(dynamicMap, target, { recursive: true });
    const file = path.join(target, 'module.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    const request = manifest.data.request.find(({ as }) => as === 'trooper_map_0');
    const load = async (fields) => {
        request.fields = fields;
        writeFileSync(file, JSON.stringify(manifest));
        return (await loadModules(root)).errors.map(({ id, error }) => `${id}: ${error}`).join('\n');
    };
    assert.match(await load(['m_vecFOWEntities.0039..0000.m_nPosX']), /dynamic-map: .*Request trooper_map_0: .*runs backwards/);
    assert.match(await load(['m_vecFOWEntities.0000..0191.m_nPosX']), /Request trooper_map_0: its ranges come to 192 fields/);
    assert.equal(await load(['m_vecFOWEntities.0000..0039.m_nPosX']), '');
});

// The hashes name the streams already extracted with stored matches. These are the ones from when every field was
// listed by hand: another value would extract the same data again.
test("dynamic-map's trooper ranges select the fields and streams it always had", () => {
    const { requests } = readManifest(dynamicMap);
    const chunks = [
        ['trooper_map_0', 0, 39, '2ac4040c11d41074acf398675aade592233a68082a91fd850ee51f90ba7aea83'],
        ['trooper_map_1', 40, 79, 'a9e420b17fb9164fde8a1cbcce78a0f947d4f5e46e8e5facfa68e9c9c7aec1ad'],
        ['trooper_map_2', 80, 119, '20ef42d34ad0f26c60bb752da04b0099f1666ce2ff82ab61b304081927f8861a'],
        ['trooper_map_3', 120, 159, '176c9aec6932b915835ef5430bb8d0dbd0416d34781cc56607018c4c444999fd'],
        ['trooper_map_4', 160, 191, '8a118e7b22fd380be23bf75a123b7106a3acca3e4288c5c0fa06c9333dc76b73'],
    ];
    let total = 0;
    for (const [alias, first, last, hash] of chunks) {
        const listed = Array.from({ length: last - first + 1 }, (_, step) => first + step)
            .flatMap((entry) => ['m_nPosX', 'm_nPosY', 'm_nFlags'].map((field) => `m_vecFOWEntities.${index(entry)}.${field}`)).sort();
        const request = requests.get(alias);
        assert.deepEqual(request.fields, listed, alias);
        assert.equal(request.hash, hash, alias);
        total += request.fields.length;
    }
    assert.equal(total, 576);
});
