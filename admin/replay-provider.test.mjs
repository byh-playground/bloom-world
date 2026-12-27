import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBuild, checkTimeline, loadPlayer } from '../assets/replay-provider.js';
import { createHash } from 'node:crypto';
const sha256 = createHash('sha256').update('player').digest('hex');
const entry = { revision: 'a'.repeat(40), sdk: 'b'.repeat(40), sources: [{ file: 'engine.js', sha256 }] };
const manifest = { game: 'demo', protocol: 1, builds: { 1.2: entry } };
test('등록 게임과 빌드만 선택하고 임의 주소, 경로, 누락된 버전을 거부한다', () => {
    assert.equal(resolveBuild(manifest, 'demo', '1.2'), entry);
    for (const game of ['other', '../demo', 'https://example.org'])
        assert.throws(() => resolveBuild(manifest, game, '1.2'));
    for (const build of ['__proto__', '2.0']) assert.throws(() => resolveBuild(manifest, 'demo', build));
    for (const file of ['../test.js', '/other.js', 'https://example.org/entry.js', '../', 'data:text/html,x']) {
        assert.throws(() =>
            resolveBuild({ ...manifest, builds: { v: { ...entry, sources: [{ file, sha256 }] } } }, 'demo', 'v'),
        );
    }
    assert.throws(() => resolveBuild({ ...manifest, protocol: 2 }, 'demo', '1.2'));
});
test('경기 기록을 보내지 않고 공개 모듈의 내용과 목록이 일치할 때만 사용한다', async (t) => {
    let content = 'player';
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(options.credentials, 'omit');
        assert.equal(options.redirect, 'error');
        assert.equal(options.body, undefined);
        assert.ok(url.startsWith('https://byh-playground.github.io/demo/replay/'));
        return url.endsWith('manifest.json') ? Response.json(manifest) : new Response(content);
    });
    const load = () => loadPlayer('demo', '1.2', undefined, () => {});
    assert.equal(new TextDecoder().decode((await load())[0]), 'player');
    content = 'stale';
    await assert.rejects(load);
});
test('게임이 게시한 시점과 표시명만 사용하며 비정상 응답은 거부한다', () => {
    const event = { time: 1, tick: 12, action: false, label: '이동' };
    assert.ok(checkTimeline({ seconds: 2, events: [event] }));
    for (const patch of [
        { time: 0 },
        { tick: -1 },
        { time: Infinity },
        { time: 3 },
        { label: {} },
        { label: 'x'.repeat(513) },
    ])
        assert.ok(!checkTimeline({ seconds: 2, events: [event, { ...event, ...patch }] }));
});
