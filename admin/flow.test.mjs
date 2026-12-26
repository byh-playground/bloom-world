import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { origin, repository } from './auth.mjs';
import worker from './worker.mjs';

// Drive the actual Worker against an in-memory GitHub API. No real network or credentials.
test('운영 Worker에서 GitHub 리디렉션 거부를 지원한다', () => {
    const config = JSON.parse(readFileSync(new URL('./wrangler.jsonc', import.meta.url)));
    assert.ok(config.compatibility_flags.includes('fetch_redirect_error'));
});
const env = {
    APP_ID: '7',
    CLIENT_ID: 'demo',
    CLIENT_SECRET: 'test',
    SESSION_SECRET: 'session',
    WEBHOOK_SECRET: 'events',
    APP_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
        type: 'pkcs1',
        format: 'pem',
    }),
};
const policy = JSON.parse(readFileSync(new URL('../management/policies.json', import.meta.url)));
const admin = { id: 22827425, login: 'operator' };
const projectFile = 'management/projects.json';
const main = 'a'.repeat(40);
const initial = {
    organization: 'byh-playground',
    projects: [
        { id: 'demo', title: 'Demo', type: 'game', lifecycle: 'unclassified', published: true },
        { id: 'tower', title: 'Tower', type: 'game', lifecycle: 'unclassified', published: true },
        { id: 'foundation', title: 'Kit', type: 'infrastructure' },
    ],
};
const edit = {
    base: main,
    edits: [
        { id: 'demo', lifecycle: 'active' },
        { id: 'tower', lifecycle: 'paused' },
    ],
};

function fixture(t) {
    const db = {
        base: main,
        catalog: structuredClone(initial),
        permission: 'admin',
        admin: true,
        repo: 1402575619,
        history: [],
        run: {},
        writes: [],
        errors: [],
    };
    const root = '/repos/' + repository;
    let cookie = '';
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        const { pathname, searchParams } = new URL(url);
        const path = pathname.startsWith(root) ? pathname.slice(root.length) : pathname;
        const json = Response.json.bind(Response);
        if (path === '/login/oauth/access_token') {
            db.challenge = createHash('sha256').update(opts.body.get('code_verifier')).digest('base64url');
            return json({ access_token: 'user-token' });
        }
        const b = opts.body && JSON.parse(opts.body);
        if (path === '/graphql') {
            assert.equal(opts.headers.authorization, 'Bearer install-token');
            db.queries = (db.queries ?? 0) + 1;
            const data = {};
            for (const [, key, name] of b.query.matchAll(
                /(r[0-9]+):repository\(owner:"byh-playground",name:"([^"]+)"/g,
            )) {
                const deployment = {
                    state: 'ACTIVE',
                    commitOid: db.sha ?? main,
                    latestStatus: { state: db.status ?? 'SUCCESS' },
                };
                data[key] = { name, isPrivate: false, deployments: { nodes: [deployment] } };
            }
            return json({ data, errors: db.apiErrors });
        }
        if (path === '/user') return json(admin);
        if (!path) return json({ id: db.repo, permissions: { admin: db.admin } });
        if (path === '/installation') return json({ app_id: 7, id: 18, account: { login: 'byh-playground' } });
        if (path === '/app/installations/18/access_tokens') {
            db.scope = b;
            return json({ token: 'install-token' });
        }
        if (path === '/collaborators/operator/permission') return json({ user: admin, permission: db.permission });
        if (path === '/git/ref/heads/main') return json({ object: { sha: db.base } });
        if (path.startsWith('/contents/')) {
            const file = path.slice('/contents/'.length);
            const data =
                file === projectFile
                    ? db.catalog
                    : file === 'management/policies.json'
                      ? policy
                      : { initiatives: [], followUps: [] };
            return json({ content: Buffer.from(JSON.stringify(data)).toString('base64') });
        }
        if (path === '/commits') return json(db.history);
        if (path.startsWith('/git/commits/'))
            return json(path.endsWith(db.base) ? { tree: { sha: 'tree' } } : db.commit);
        if (opts.method !== 'GET') db.writes.push([path, opts.method]);
        if (path === '/git/trees') {
            db.tree = b.tree;
            db.next = JSON.parse(b.tree[0].content);
            return json({ sha: 'new-tree' });
        }
        if (path === '/git/commits') {
            db.commit = { ...b, sha: (db.history.length ? 'd' : 'b').repeat(40) };
            return json(db.commit);
        }
        if (path === '/git/refs' || opts.method === 'DELETE') return json({});
        if (path === '/pulls' && opts.method === 'POST') {
            const repo = { full_name: repository };
            db.pr = {
                body: b.body,
                base: { ref: b.base },
                head: { ref: b.head, sha: db.commit.sha, repo },
                number: 1,
                changed_files: 1,
                commits: 1,
                html_url: 'https://github.com/' + repository + '/pull/1',
                state: 'open',
            };
            db.run = {
                path: '.github/workflows/management.yml',
                event: 'pull_request',
                head_sha: db.commit.sha,
                head_repository: repo,
                head_branch: b.head,
                status: 'queued',
            };
            return json(db.pr);
        }
        if (path === '/pulls') return json([db.pr]);
        if (path === '/pulls/1') {
            const result = json(db.pr);
            if (db.mergeDuringRead) {
                db.mergeDuringRead = false;
                db.base = 'c'.repeat(40);
                db.pr.merged = true;
                db.pr.state = 'closed';
            }
            return result;
        }
        if (path === '/pulls/1/files') return json([{ filename: projectFile, status: 'modified' }]);
        if (path === '/actions/workflows/management.yml/runs')
            return json({ workflow_runs: db.run.head_sha === searchParams.get('head_sha') ? [db.run] : [] });
        if (path.endsWith('/check-runs'))
            return json({
                total_count: 1,
                check_runs: [
                    {
                        name: 'validate',
                        app: { slug: 'github-actions' },
                        status: 'completed',
                        conclusion: db.check ?? 'success',
                    },
                ],
            });
        if (path === '/pulls/1/merge') {
            db.mergedSha = b.sha;
            db.base = db.history.length ? 'e'.repeat(40) : 'c'.repeat(40);
            db.pr.merged = true;
            db.catalog = db.next;
            db.history.unshift({
                sha: db.base,
                commit: { message: b.commit_message, committer: { date: new Date().toISOString() } },
                html_url: 'https://github.com/' + repository + '/commit/' + db.base,
            });
            return json({ merged: true, sha: db.base });
        }
        db.errors.push(path);
        return json({}, 500);
    });
    t.after(() => assert.deepEqual(db.errors, []));
    async function request(path, body, extra = {}) {
        const headers = { cookie, origin, 'content-type': 'application/json', 'x-bloom-admin': '1', ...extra };
        const waits = [];
        const res = await worker.fetch(
            new Request(origin + path, { headers, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body) }),
            env,
            { waitUntil: (p) => waits.push(p) },
        );
        await Promise.all(waits);
        return res;
    }
    async function login(want = 200) {
        const res = await request('/login');
        assert.equal(res.status, 303);
        const params = new URL(res.headers.get('location')).searchParams;
        cookie = res.headers.get('set-cookie').split(';')[0];
        const cb = await request('/callback?code=test&state=' + params.get('state'));
        assert.equal(cb.status, want);
        assert.equal(db.challenge, params.get('code_challenge'));
        if (want === 200) {
            const session = cb.headers.getSetCookie().find((c) => c.startsWith('__Host-admin='));
            assert.match(session, /Secure; HttpOnly; Path=\/; SameSite=Strict/);
            assert.ok(!session.includes('user-token'));
            cookie = session.split(';')[0];
        }
    }
    async function api(op, body, status = 200) {
        const response = await request('/api/' + op, body);
        const result = await response.json();
        assert.equal(response.status, status, result.error);
        return result;
    }
    return { db, request, login, api };
}

test('인증과 World 범위, 권한 회수, 교차 출처, 웹훅 서명 검사', async (t) => {
    const { db, request, api, login } = fixture(t);
    await api('state', undefined, 401);
    assert.equal((await request('/callback?code=test&state=invalid')).status, 403);
    assert.equal(
        (await request('/webhook', { action: 'completed' }, { 'x-hub-signature-256': 'invalid' })).status,
        403,
    );
    db.admin = false;
    await login(403);
    db.admin = true;
    db.repo++;
    await login(403);
    db.repo--;
    await login();
    assert.equal((await request('/api/apply', edit, { origin: 'https://example.org' })).status, 403);
    assert.equal((await request('/api/apply', edit, { 'x-bloom-admin': '' })).status, 403);
    db.permission = 'read';
    await api('apply', edit, 403);
    assert.deepEqual(db.writes, []);
});
test('일괄 변경 → 검증 대기 → 서명된 성공 이벤트 → 이력으로 복원', async (t) => {
    const { db, request, api, login } = fixture(t);
    await login();
    const { base, catalog, user } = await api('state');
    assert.deepEqual({ base, catalog, user }, { base: main, catalog: initial, user: admin });
    assert.deepEqual(db.scope.repository_ids, [1402575619]);
    assert.equal(db.scope.permissions.contents, 'read');
    const { number } = await api('apply', edit);
    assert.equal(db.scope.permissions.contents, 'write');
    assert.deepEqual(
        db.tree.map((v) => v.path),
        [projectFile],
    );
    assert.deepEqual(
        db.next.projects.slice(0, 2).map((v) => v.lifecycle),
        ['active', 'paused'],
    );
    assert.equal((await api('finalize', { number })).state, 'pending');
    assert.deepEqual(db.catalog, initial);
    Object.assign(db.run, { status: 'completed', conclusion: 'success' });
    const payload = { action: 'completed', repository: { full_name: repository }, workflow_run: db.run };
    const signature = createHmac('sha256', env.WEBHOOK_SECRET).update(JSON.stringify(payload)).digest('hex');
    assert.equal(
        (
            await request('/webhook', payload, {
                'x-github-event': 'workflow_run',
                'x-hub-signature-256': 'sha256=' + signature,
            })
        ).status,
        200,
    );
    assert.equal(db.mergedSha, db.commit.sha);
    assert.equal((await api('finalize', { number })).state, 'merged');
    const { entries } = await api('history');
    assert.equal(entries[0].changes.length, 2);
    assert.equal(entries[0].actor, admin.login);
    await api('apply', { restore: entries[0].sha, base: db.base });
    assert.deepEqual(db.next, initial);
    Object.assign(db.run, { status: 'completed', conclusion: 'success' });
    assert.equal((await api('finalize', { number })).state, 'merged');
    assert.deepEqual(db.catalog, initial);
    assert.equal(db.history.length, 2);
    await api('apply', { restore: entries[0].sha, base: db.base }, 409);
});
test('기준 변경·대상 오류·CI 실패·PR 변경 시 병합 차단', async (t) => {
    const { db, api, login } = fixture(t);
    await login();
    await api('apply', { ...edit, base: '0'.repeat(40) }, 409);
    await api('apply', { base: main, edits: [{ id: 'foundation', lifecycle: 'active' }] }, 400);
    assert.deepEqual(db.writes, []);
    const { number } = await api('apply', edit);
    Object.assign(db.run, { status: 'completed', conclusion: 'failure' });
    assert.equal((await api('finalize', { number })).state, 'failed');
    db.run.conclusion = 'success';
    db.check = 'failure';
    assert.equal((await api('finalize', { number })).state, 'failed');
    db.check = 'success';
    db.base = '9'.repeat(40);
    assert.equal((await api('finalize', { number })).state, 'conflict');
    db.pr.changed_files = 2;
    await api('finalize', { number }, 403);
    assert.equal(db.mergedSha, undefined);
});

test('브라우저가 PR 상태를 읽은 직후 웹훅이 병합해도 충돌로 오인하지 않는다', async (t) => {
    const { db, api, login } = fixture(t);
    await login();
    const { number } = await api('apply', edit);
    db.mergeDuringRead = true;
    const before = db.writes.length;
    assert.equal((await api('finalize', { number })).state, 'merged');
    assert.equal(db.writes.length, before);
});

test('공개 게임 15종을 설치 인증으로 한 번에 조회하고 배포 SHA를 보존한다', async (t) => {
    const { db, login, api } = fixture(t);
    await login();
    db.catalog.projects = Array.from({ length: 15 }, (_, index) => ({ ...initial.projects[0], id: 'game-' + index }));
    const edits = db.catalog.projects.map(({ id }) => ({ id, lifecycle: 'legacy' }));
    const releases = await api('releases?ids=' + edits.map((e) => e.id).join(','));
    assert.equal(db.queries, 1);
    assert.equal(Object.keys(releases).length, 15);
    await api('apply', { base: main, edits, releases });
    assert.equal(db.queries, 2);
    assert.ok(db.next.projects.every((p) => p.release.sha === main));
});
test('권한 거부·배포 실패·미리보기 후 커밋 변경 시 PR을 만들지 않는다', async (t) => {
    const { db, login, api } = fixture(t);
    await login();
    const input = { base: main, edits: [{ id: 'tower', lifecycle: 'legacy' }] };
    db.apiErrors = [{ type: 'FORBIDDEN', path: ['r0', 'deployments'] }];
    await api('apply', input, 502);
    db.apiErrors = undefined;
    db.status = 'FAILURE';
    await api('apply', input, 409);
    db.status = 'SUCCESS';
    const releases = await api('releases?ids=tower');
    db.sha = 'c'.repeat(40);
    await api('apply', { ...input, releases }, 409);
    await api('releases?ids=foundation', undefined, 400);
    assert.deepEqual(db.writes, []);
});
