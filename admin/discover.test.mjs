import test from 'node:test';
import assert from 'node:assert/strict';
import { discover } from './discover.mjs';

const organization = 'byh-playground';
const catalog = {
    organization,
    projects: [
        { id: 'bloom-world', type: 'infrastructure' },
        { id: 'paused-game', type: 'game', lifecycle: 'paused' },
        { id: 'legacy-game', type: 'game', lifecycle: 'legacy' },
    ],
};
const manifest = {
    schemaVersion: 1,
    title: '꽃길',
    en: 'FLOWER ROAD',
    genre: 'action',
    tags: ['정원'],
    desc: '세상을 탐험합니다.',
    points: ['정원', '숲', '나무'],
};
const repo = (name, fields = {}) => ({
    name,
    owner: { login: organization },
    private: false,
    default_branch: 'main',
    ...fields,
});
const raw = 'https://raw.githubusercontent.com/byh-playground/';

function fixture(t, pages, body) {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(options.redirect, 'error');
        assert.equal(new Headers(options.headers).has('authorization'), false);
        const request = new URL(url);
        calls.push(url);
        if (request.hostname === 'api.github.com') {
            assert.equal(request.pathname, '/orgs/byh-playground/repos');
            assert.equal(request.searchParams.get('type'), 'public');
            return Response.json(pages[Number(request.searchParams.get('page')) - 1]);
        }
        assert.ok(url.startsWith(raw));
        return body(request.pathname.split('/')[2]);
    });
    return calls;
}

test('공개 기본 브랜치의 신규 게임만 한 번 미분류로 제안한다', async (t) => {
    const initial = structuredClone(catalog);
    const skip = [
        repo('private', { private: true }),
        repo('archived', { archived: true }),
        repo('foreign', { owner: { login: 'other' } }),
        repo('escape', { default_branch: '../main' }),
        repo('disabled', { disabled: true }),
        repo('fork', { fork: true }),
        repo('invalid/name'),
    ];
    const first = [...skip, ...Array.from({ length: 93 }, () => repo('paused-game'))];
    const second = [
        repo('bloom-world'),
        repo('legacy-game'),
        repo('bloom-flower', { default_branch: 'release/live' }),
        repo('no-game'),
        repo('bloom-flower'),
    ];
    const calls = fixture(t, [first, second], (name) =>
        name === 'no-game'
            ? new Response(null, { status: 404 })
            : Response.json({
                  ...manifest,
                  id: 'flower',
                  showcase: 'https://byh-playground.github.io/bloom-flower/#/showcase',
              }),
    );
    const additions = await discover(catalog);
    assert.deepEqual(additions, [
        { id: 'bloom-flower', title: '꽃길', type: 'game', published: true, lifecycle: 'unclassified' },
    ]);
    assert.deepEqual(catalog, initial);
    assert.equal(calls.length, 4);
    assert.equal(calls[2], raw + 'bloom-flower/refs/heads/release/live/bloom-game.json');
    assert.deepEqual(await discover({ ...catalog, projects: [...catalog.projects, ...additions] }), []);
});

test('잘못된 데이터와 템플릿을 제외하고 기존 매니페스트 형식을 지원한다', async (t) => {
    const changes = [
        { title: '새 게임' },
        { en: 'NEW GAME' },
        { desc: '신규 게임 설명을 적는다.' },
        { points: ['핵심 재미를 적는다', '둘', '셋'] },
        { id: 'another' },
        { nightly: 'snap' },
        { title: '  ' },
        { title: 'x'.repeat(21) },
        { points: [] },
        { tags: ['x', 'x'] },
        { genre: 'other' },
        { type: 'game' },
        { lifecycle: 'active' },
        { schemaVersion: 2 },
        { stable: { version: '1.2.3' } },
    ];
    fixture(
        t,
        [[...changes.map((_, index) => repo('test-' + index)), repo('large'), repo('html'), repo('valid')]],
        (name) => {
            if (name === 'large') return new Response(' '.repeat(17000) + JSON.stringify(manifest));
            if (name === 'html') return new Response('<html>');
            if (name === 'valid') return Response.json(manifest);
            return Response.json({ ...manifest, ...changes[Number(name.slice(5))] });
        },
    );
    assert.deepEqual(
        (await discover(catalog)).map((p) => p.id),
        ['valid'],
    );
});

test('잘못된 조직과 조회 오류는 빈 결과로 처리하지 않는다', async (t) => {
    const calls = fixture(t, [[repo('first'), repo('second')]], (name) =>
        name === 'first' ? Response.json(manifest) : new Response(null, { status: 503 }),
    );
    await assert.rejects(discover({ ...catalog, organization: 'other' }));
    assert.equal(calls.length, 0);
    await assert.rejects(discover(catalog), /503/);
});

test('후보가 많아도 하루 매니페스트 조회 제한을 지킨다', async (t) => {
    const calls = fixture(t, [Array.from({ length: 65 }, (_, n) => repo('game-' + n))], () => Response.json(manifest));
    const result = await discover(catalog);
    assert.equal(result.length, 24);
    assert.equal(calls.length, 25);
    assert.equal(new Set(result.map((g) => g.id)).size, 24);
});
