import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConnectRequest } from '../../packages/server/src/connect-input.js';

const CDN = 'http://dist1-ord1.steamcontent.com/tv';

const rejects = (body, pattern) => assert.throws(() => parseConnectRequest(body, CDN), (error) => {
    assert.equal(error.status, 400);
    if (pattern) assert.match(error.message, pattern);
    return true;
});

test('connect accepts a full broadcast url', () => {
    const result = parseConnectRequest({ url: 'https://cdn.example.com/tv/123_456/' }, CDN);
    assert.deepEqual(result, { input: 'https://cdn.example.com/tv/123_456/', url: 'https://cdn.example.com/tv/123_456', id: '123_456', cdn: CDN, matchId: null });
});

test('connect accepts input and resolves a matchId_key against the default CDN', () => {
    const result = parseConnectRequest({ input: ' 123_456 ' }, CDN);
    assert.equal(result.url, `${CDN}/123_456`);
    assert.equal(result.id, '123_456');
    assert.equal(result.matchId, null);
    assert.equal('backfill' in result, false);
});

test('url takes precedence over input', () => {
    assert.equal(parseConnectRequest({ url: 'http://a.example/tv/1_2', input: '3_4' }, CDN).id, '1_2');
});

test('a custom cdn override is used and stripped of trailing slashes', () => {
    const result = parseConnectRequest({ input: '123_456', cdn: 'https://mirror.example.com/tv//' }, CDN);
    assert.equal(result.cdn, 'https://mirror.example.com/tv');
    assert.equal(result.url, 'https://mirror.example.com/tv/123_456');
    assert.equal(parseConnectRequest({ input: '123_456', cdn: '' }, CDN).url, `${CDN}/123_456`);
});

test('matchId and backfill are passed through when valid', () => {
    const result = parseConnectRequest({ url: 'http://a.example/tv/123_456', matchId: 123, backfill: false }, CDN);
    assert.equal(result.matchId, '123');
    assert.equal(result.backfill, false);
    assert.equal(parseConnectRequest({ input: '123_456', matchId: '123', backfill: true }, CDN).backfill, true);
    assert.equal('backfill' in parseConnectRequest({ input: '123_456', backfill: 'no' }, CDN), false);
});

test('missing or empty input is rejected', () => {
    rejects({}, /broadcast URL/);
    rejects({ input: '' });
    rejects({ url: '   ' });
    rejects({ input: { url: 'x' } });
    rejects(null, /JSON object/);
    rejects([], /JSON object/);
});

test('non-http(s) and malformed URLs are rejected', () => {
    rejects({ url: 'file:///etc/passwd' }, /http:\/\/ or https:\/\//);
    rejects({ url: 'javascript:alert(1)' }, /http:\/\/ or https:\/\//);
    rejects({ url: 'ftp://cdn.example.com/tv/123_456' }, /http:\/\/ or https:\/\//);
    rejects({ url: 'http://' }, /not a valid URL/);
    rejects({ url: 'https://cdn.example.com/tv/not-a-match' }, /Not a broadcast URL/);
    rejects({ input: 'hello world' }, /Not a broadcast URL/);
});

test('invalid cdn overrides are rejected', () => {
    rejects({ input: '123_456', cdn: 'file:///tmp' }, /CDN base URL/);
    rejects({ input: '123_456', cdn: 'not a url' }, /CDN base URL/);
    rejects({ input: '123_456', cdn: 42 }, /cdn must be/);
});

test('invalid or mismatched matchId is rejected', () => {
    rejects({ input: '123_456', matchId: 'abc' }, /matchId must be a number/);
    rejects({ input: '123_456', matchId: 999 }, /does not match/);
    rejects({ input: '123_456', matchId: { id: 1 } }, /matchId must be/);
});
