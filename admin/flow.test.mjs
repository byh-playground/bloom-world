import assert from 'node:assert/strict';
import { randomUUID, createHash, createHmac, generateKeyPairSync } from 'node:crypto';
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
    baseRevision: main,
    changes: [
        { projectId: 'demo', lifecycle: 'active' },
        { projectId: 'tower', lifecycle: 'paused' },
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
        if (path === '/app/hook/config') {
            if (opts.method === 'PATCH') db.hook = b;
            return json(db.hook ?? { url: origin + '/webhooks/github', content_type: 'json', insecure_ssl: '0' });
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
        if (path === '/app/hook/deliveries') return json([db.delivery]);
        if (path === '/app/hook/deliveries/63')
            return json({
                ...db.delivery,
                request: { payload: { action: 'completed', repository: db.pr.base.repo, workflow_run: db.run } },
            });
        if (path === '/app/hook/deliveries/63/attempts' && opts.method === 'POST')
            return new Response(null, { status: 202 });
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
            const repo = { id: db.repo, full_name: repository };
            db.pr = {
                body: b.body,
                base: { ref: b.base, sha: db.base, repo },
                head: { ref: b.head, sha: db.commit.sha, repo },
                number: 1,
                changed_files: 1,
                commits: 1,
                html_url: 'https://github.com/' + repository + '/pull/1',
                state: 'open',
            };
            db.run = {
                id: 10,
                run_attempt: 1,
                path: '.github/workflows/management.yml',
                event: 'pull_request',
                head_sha: db.commit.sha,
                head_repository: repo,
                head_branch: b.head,
                status: 'queued',
            };
            return json(db.pr);
        }
        if (path === '/pulls')
            return json(
                db.pr &&
                    (!searchParams.has('head') || searchParams.get('head') === 'byh-playground:' + db.pr.head.ref) &&
                    (searchParams.get('state') === 'all' || !db.pr.merged)
                    ? [db.pr]
                    : [],
            );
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
    async function request(path, body, extra = {}, method = body ? 'POST' : 'GET') {
        const headers = {
            cookie,
            origin,
            'idempotency-key': randomUUID(),
            'content-type': 'application/json',
            'x-bloom-admin': '1',
            ...extra,
        };
        const waits = [];
        const res = await worker.fetch(
            new Request(origin + path, { headers, method, body: body && JSON.stringify(body) }),
            env,
            { waitUntil: (p) => waits.push(p) },
        );
        await Promise.all(waits);
        return res;
    }
    async function login(want = 200, path = '/login') {
        const res = await request(path);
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
            if (path.startsWith('/metrics')) assert.match(await cb.text(), /url=\/metrics\?game=demo"/);
        }
    }
    async function api(op, body, status = body ? 202 : 200) {
        const response = await request('/api/' + op, body);
        const result = await response.json();
        assert.equal(response.status, status, result.detail);
        return result;
    }
    async function deliver(fields = {}, repo = repository) {
        const body = { action: 'completed', repository: { full_name: repo }, workflow_run: { ...db.run, ...fields } };
        const signature = createHmac('sha256', env.WEBHOOK_SECRET).update(JSON.stringify(body)).digest('hex');
        return request('/webhooks/github', body, {
            'x-github-event': 'workflow_run',
            'x-hub-signature-256': 'sha256=' + signature,
        });
    }
    return { db, request, login, api, deliver };
}

test('인증과 World 범위, 권한 회수, 교차 출처, 웹훅 서명 검사', async (t) => {
    const { db, request, api, login } = fixture(t);
    await api('projects', undefined, 401);
    assert.equal((await request('/callback?code=test&state=invalid')).status, 403);
    assert.equal(
        (await request('/webhooks/github', { action: 'completed' }, { 'x-hub-signature-256': 'invalid' })).status,
        403,
    );
    db.admin = false;
    await login(403);
    db.admin = true;
    db.repo++;
    await login(403);
    db.repo--;
    await login();
    assert.equal((await request('/api/lifecycle-changes', edit, { origin: 'https://example.org' })).status, 403);
    assert.equal((await request('/api/lifecycle-changes', edit, { 'x-bloom-admin': '' })).status, 403);
    db.permission = 'read';
    await api('lifecycle-changes', edit, 403);
    assert.deepEqual(db.writes, []);
});
test('프로젝트·정책·과제·세션 리소스와 메서드, 폐기 경로, 표준 오류', async (t) => {
    const { api, request, login } = fixture(t);
    await login();
    assert.deepEqual((await api('session')).user, admin);
    const snapshot = await api('projects?include=policy,initiatives,session');
    assert.deepEqual(snapshot, { revision: main, ...initial, user: admin, policy, initiatives: [], followUps: [] });
    assert.deepEqual((await api('projects/demo')).project, initial.projects[0]);
    assert.deepEqual((await api('lifecycle-policies')).policy, policy);
    assert.deepEqual((await api('initiatives')).initiatives, []);
    for (const endpoint of ['state', 'releases', 'apply', 'finalize', 'status', 'logout', 'history']) {
        const response = await request('/api/' + endpoint);
        assert.equal(response.status, 404);
        assert.match(response.headers.get('content-type'), /application\/problem\+json/);
        assert.equal((await response.json()).status, 404);
    }
    const wrong = await request('/api/lifecycle-changes/1', {});
    assert.equal(wrong.status, 405);
    assert.equal(wrong.headers.get('allow'), 'GET');
    assert.equal((await request('/api/session', undefined, {}, 'DELETE')).status, 204);
});
test('GET 반복 조회와 브라우저 종료는 병합에 관여하지 않고 서명한 완료 이벤트만 반영한다', async (t) => {
    const { api, request, login, db, deliver } = fixture(t);
    await login();
    const key = { 'idempotency-key': randomUUID() };
    const r = await request('/api/lifecycle-changes', edit, key);
    assert.equal(r.status, 202);
    assert.equal(r.headers.get('location'), '/api/lifecycle-changes/1');
    assert.equal((await r.json()).id, 1);
    assert.deepEqual(db.scope.repository_ids, [1402575619]);
    assert.equal(db.scope.permissions.contents, 'write');
    assert.deepEqual(
        db.tree.map((v) => v.path),
        [projectFile],
    );
    assert.deepEqual(
        db.next.projects.slice(0, 2).map((p) => p.lifecycle),
        ['active', 'paused'],
    );
    const before = db.writes.length;
    assert.equal((await request('/api/lifecycle-changes', edit, key)).status, 202);
    assert.equal(
        (await request('/api/lifecycle-changes', { ...edit, changes: edit.changes.slice(0, 1) }, key)).status,
        409,
    );
    assert.equal((await request('/api/lifecycle-changes', edit, { 'idempotency-key': '' })).status, 400);
    assert.equal((await api('lifecycle-changes/1')).status, 'pending');
    Object.assign(db.run, { status: 'completed', conclusion: 'success' });
    for (let i = 0; i < 3; i++) assert.equal((await api('lifecycle-changes/1')).status, 'pending');
    assert.equal(db.scope.permissions.contents, 'read');
    assert.equal(db.writes.length, before);
    assert.deepEqual(db.catalog, initial);
    await deliver({}, 'other/repo');
    await deliver({ head_sha: 'f'.repeat(40) });
    await deliver({ run_attempt: 99 });
    await deliver({ path: '.github/workflows/other.yml' });
    assert.equal(db.mergedSha, undefined);
    assert.equal((await deliver()).status, 200);
    assert.equal(db.mergedSha, db.commit.sha);
    await deliver();
    assert.equal(db.history.length, 1);
    assert.equal((await api('lifecycle-changes/1')).status, 'merged');
    assert.equal((await request('/api/lifecycle-changes', edit, key)).status, 202);
    const { entries } = await api('lifecycle-changes');
    assert.equal(entries[0].changes[0].projectId, 'demo');
    assert.equal(entries[0].actor, admin.login);
    const restore = { restoreRevision: entries[0].sha, baseRevision: db.base };
    await api('lifecycle-changes', restore);
    assert.deepEqual(db.next, initial);
    Object.assign(db.run, { status: 'completed', conclusion: 'success' });
    await deliver();
    assert.deepEqual(db.catalog, initial);
    assert.equal(db.history.length, 2);
    await api('lifecycle-changes', { ...restore, baseRevision: db.base }, 409);
});

test('기준 변경·권한 회수·CI 실패·파일 변조 시 자동 병합 차단', async (t) => {
    const { db, api, login, deliver } = fixture(t);
    await login();
    await api('lifecycle-changes', { ...edit, baseRevision: '0'.repeat(40) }, 409);
    await api(
        'lifecycle-changes',
        { baseRevision: main, changes: [{ projectId: 'foundation', lifecycle: 'active' }] },
        400,
    );
    assert.deepEqual(db.writes, []);
    await api('lifecycle-changes', edit);
    Object.assign(db.run, { status: 'completed', conclusion: 'failure' });
    assert.equal((await api('lifecycle-changes/1')).status, 'failed');
    await deliver();
    db.run.conclusion = 'success';
    db.check = 'failure';
    await deliver();
    db.check = 'success';
    db.permission = 'read';
    await assert.rejects(deliver());
    db.permission = 'admin';
    db.pr.changed_files = 2;
    await assert.rejects(deliver());
    db.pr.changed_files = 1;
    db.base = '9'.repeat(40);
    db.pr.base.sha = db.base;
    assert.equal((await api('lifecycle-changes/1')).status, 'conflict');
    await deliver();
    assert.equal(db.mergedSha, undefined);
    db.pr.state = 'closed';
    assert.equal((await api('lifecycle-changes/1')).status, 'closed');
});
test('공개 게임 15종을 설치 인증으로 한 번에 조회하고 배포 SHA를 보존한다', async (t) => {
    const { db, login, api } = fixture(t);
    await login();
    db.catalog.projects = Array.from({ length: 15 }, (_, index) => ({ ...initial.projects[0], id: 'game-' + index }));
    const edits = db.catalog.projects.map(({ id }) => ({ projectId: id, lifecycle: 'legacy' }));
    const { deployments } = await api('deployments?ids=' + edits.map((e) => e.projectId).join(','));
    assert.equal(db.queries, 1);
    assert.equal(Object.keys(deployments).length, 15);
    await api('lifecycle-changes', { baseRevision: main, changes: edits, deployments });
    assert.equal(db.queries, 2);
    assert.ok(db.next.projects.every((p) => p.release.sha === main));
});
test('권한 거부·배포 실패·미리보기 후 커밋 변경 시 PR을 만들지 않는다', async (t) => {
    const { db, login, api } = fixture(t);
    await login();
    const input = { baseRevision: main, changes: [{ projectId: 'tower', lifecycle: 'legacy' }] };
    db.apiErrors = [{ type: 'FORBIDDEN', path: ['r0', 'deployments'] }];
    await api('lifecycle-changes', input, 502);
    db.apiErrors = undefined;
    db.status = 'FAILURE';
    await api('lifecycle-changes', input, 409);
    db.status = 'SUCCESS';
    const { deployments } = await api('deployments?ids=tower');
    db.sha = 'c'.repeat(40);
    await api('lifecycle-changes', { ...input, deployments }, 409);
    await api('deployments?ids=foundation', undefined, 400);
    assert.deepEqual(db.writes, []);
});

test('기존 웹훅 주소는 조회가 아닌 변경 요청 생성 시에만 마이그레이션한다', async (t) => {
    const { db, login, api } = fixture(t);
    db.hook = { url: origin + '/webhook', content_type: 'json', insecure_ssl: '0' };
    await login();
    await api('projects');
    assert.equal(db.hook.url, origin + '/webhook');
    await api('lifecycle-changes', edit);
    assert.equal(db.hook.url, origin + '/webhooks/github');
    assert.equal(db.hook.secret, env.WEBHOOK_SECRET);
    assert.equal(db.hook.insecure_ssl, '0');
});

test('실패한 웹훅을 예약 검사에서 재전송한 뒤 서명된 이벤트가 돌아와야만 병합한다', async (t) => {
    const { db, login, api, deliver } = fixture(t);
    await login();
    await api('lifecycle-changes', edit);
    db.pr.created_at = new Date(Date.now() - 300000).toISOString();
    const at = new Date(Date.now() - 240000).toISOString();
    Object.assign(db.run, { status: 'completed', conclusion: 'success', updated_at: at });
    db.delivery = {
        event: 'workflow_run',
        action: 'completed',
        delivered_at: at,
        id: 63,
        guid: 'test-id',
        repository_id: db.repo,
        redelivery: false,
        status_code: 503,
    };
    const requests = db.writes.length;
    const jobs = [];
    worker.scheduled({ cron: '*/10 * * * *' }, env, { waitUntil: (promise) => jobs.push(promise) });
    await Promise.all(jobs);
    assert.deepEqual(db.writes.slice(requests), [['/app/hook/deliveries/63/attempts', 'POST']]);
    assert.equal(db.mergedSha, undefined);
    await deliver();
    await deliver();
    assert.equal(db.history.length, 1);
    assert.equal(db.mergedSha, db.pr.head.sha);
});

test('지표는 소유자 전용이며 등록된 게임의 집계만 읽는다', async (t) => {
    const { db, api, login, request } = fixture(t);
    const calls = [];
    env.METRICS = {
        retention: async () => ({ rawDays: 90, games: [] }),
        games: async () => ['demo', 'gamekit-example', 'foundation'],
        report: async (query) => {
            calls.push(query);
            return { stats: { ...query, users: { sessions: 3 } }, daily: { ...query, daily: [] } };
        },
    };
    t.after(() => {
        delete env.METRICS;
    });
    await api('metrics', undefined, 401);
    await api('projects/demo/metrics', undefined, 401);
    await login(200, '/metrics?game=demo');
    const list = await api('metrics');
    assert.deepEqual(
        list.projects.map((row) => [row.id, row.enabled]),
        [
            ['demo', true],
            ['tower', false],
        ],
    );
    for (const id of ['gamekit-example', 'tower', 'foundation'])
        await api('projects/' + id + '/metrics', undefined, 404);
    for (const query of ['days=0', 'days=91', 'days=2&days=3', 'build=', 'game=demo', 'build=' + 'x'.repeat(65)])
        await api('projects/demo/metrics?' + query, undefined, 400);
    await api('projects/demo/metrics', {}, 405);
    assert.equal(calls.length, 0);
    const response = await request('/api/projects/demo/metrics?days=30&build=1.2.3');
    assert.equal((await response.json()).stats.users.sessions, 3);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.deepEqual(calls, [{ game: 'demo', days: 30, build: '1.2.3' }]);
    env.METRICS.report = async () => {
        throw Error('internal detail');
    };
    const failure = await api('projects/demo/metrics', undefined, 502);
    assert.doesNotMatch(JSON.stringify(failure), /internal detail/);
    db.permission = 'read';
    await api('metrics', undefined, 403);
    assert.deepEqual(db.writes, []);
});

test('리플레이 목록과 단일 경기의 권한·범위·원본 분리', async (t) => {
    const { db, api, login } = fixture(t);
    const calls = [];
    const id = 'room:1/2';
    const match = {
        id,
        mode: 'online',
        build: 'v1',
        recordedAt: 2000,
        recordedEngine: 'Chromium 156',
        bytes: 300,
        replay: { players: ['P1'] },
        ip_key: 'server-only',
    };
    env.METRICS = {
        retention: async () => ({ rawDays: 90, games: [] }),
        games: async () => ['demo'],
        listReplays: async (query) => {
            calls.push(query);
            return query.cursor ? { error: 'cursor' } : { items: [match], nextCursor: null };
        },
        replay: async (query) => (query.id === id ? match : null),
    };
    t.after(() => {
        delete env.METRICS;
    });
    const route = 'projects/demo/replays';
    await api(route, undefined, 401);
    await api(route + '/a', undefined, 401);
    await login();
    await api('projects/tower/replays/' + encodeURIComponent(id), undefined, 404);
    await api(route + '/missing', undefined, 404);
    await api(route + '?audience=all', undefined, 400);
    await api(route + '?cursor=invalid', undefined, 400);
    const list = await api(route + '?audience=users&days=30');
    assert.equal(calls.at(-1).days, 30);
    assert.equal(list.items[0].id, id);
    assert.equal(list.items[0].recordedEngine, 'Chromium 156');
    assert.equal(list.items[0].replay, undefined);
    assert.equal(list.items[0].ip_key, undefined);
    const detail = await api(route + '/' + encodeURIComponent(id));
    assert.equal(detail.recordedEngine, 'Chromium 156');
    assert.deepEqual(detail.replay, match.replay);
    assert.equal(detail.ip_key, undefined);
    db.permission = 'read';
    await api(route + '/' + encodeURIComponent(id), undefined, 403);
    assert.deepEqual(db.writes, []);
});

test('저장소는 관리자 전용 읽기이며 앱 권한과 메서드 검사를 거친다', async (t) => {
    const { db, api, request, login } = fixture(t);
    const calls = [];
    env.METRICS = {
        retention: async () => ({ rawDays: 90, games: [] }),
        games: async () => ['demo', 'tower', 'example'],
        storage: async (resource) => {
            calls.push(resource);
            if (resource === 'projects')
                return {
                    projects: [
                        { id: 'demo', replayBytes: 75 },
                        { id: 'archived', replayBytes: 5 },
                    ],
                };
            return { resource };
        },
    };
    t.after(() => {
        delete env.METRICS;
    });
    const paths = ['storage', 'storage/projects', 'storage/history', 'storage/retention', 'storage/cleanups'];
    for (const path of paths) await api(path, undefined, 401);
    await login();
    for (const path of paths) await api(path, {}, 405);
    await api('storage/cleanups?run=true', undefined, 400);
    await api('storage/cleanup', undefined, 404);
    assert.deepEqual(calls, []);
    for (const path of paths) {
        const res = await request('/api/' + path);
        assert.equal(res.status, 200);
        assert.match(res.headers.get('cache-control'), /no-store/);
        const value = await res.json();
        if (path.endsWith('/projects')) {
            assert.deepEqual(
                value.projects.map((p) => [p.title, p.replayBytes]),
                [
                    ['Demo', 75],
                    ['archived', 5],
                    ['Tower', 0],
                ],
            );
        } else assert.equal(value.resource, path.split('/')[1] ?? 'summary');
    }
    assert.deepEqual(calls, ['summary', 'projects', 'history', 'retention', 'cleanups']);
    env.METRICS.storage = async () => {
        throw Error('private backend');
    };
    const failure = await api('storage', undefined, 502);
    assert.doesNotMatch(JSON.stringify(failure), /private backend/);
    db.permission = 'read';
    await api('storage', undefined, 403);
    assert.deepEqual(db.writes, []);
});

test('확정일 자료는 기존 관리자에게만 표시하고 날짜와 빌드를 검증한다', async (t) => {
    const { api, login, db } = fixture(t);
    const calls = [];
    const day = '2024-02-29';
    const since = Date.parse(day + 'T00:00:00+09:00');
    env.METRICS = {
        games: async () => ['demo'],
        retention: async () => ({
            rawDays: 90,
            status: 'verified',
            games: [
                { game: 'demo', firstDay: day, lastDay: day },
                { game: 'tower', firstDay: day, lastDay: day },
            ],
        }),
        storage: async () => ({ retentionDays: 30 }),
        archive: async (query) => {
            calls.push(query);
            if (query.build === 'missing') return null;
            const meta = { game: query.game, build: query.build, since, days: 1 };
            return {
                stats: meta,
                daily: { ...meta, daily: [{ day: query.build === 'bad' ? '2024-02-28' : query.day }] },
            };
        },
    };
    t.after(() => {
        delete env.METRICS;
    });
    const path = 'projects/demo/metrics?day=';
    await api(path + day, undefined, 401);
    await login();
    const list = await api('metrics');
    assert.deepEqual(
        list.projects.map((p) => [p.id, p.firstDay, p.lastDay]),
        [
            ['demo', day, day],
            ['tower', null, null],
        ],
    );
    assert.deepEqual((await api('storage/retention')).rollup, { rawDays: 90, status: 'verified' });
    for (const param of ['', '2025-02-29', '2025-13-01', day + '&days=1', day + '&day=' + day])
        await api(path + param, undefined, 400);
    await api('projects/demo/replays?day=' + day, undefined, 400);
    await api('projects/tower/metrics?day=' + day, undefined, 404);
    assert.equal(calls.length, 0);
    assert.equal((await api(path + day + '&build=v1')).stats.since, since);
    assert.deepEqual(calls[0], { game: 'demo', day, build: 'v1' });
    await api(path + day + '&build=missing', undefined, 404);
    await api(path + day + '&build=bad', undefined, 502);
    db.permission = 'read';
    await api(path + day, undefined, 403);
    assert.deepEqual(db.writes, []);
});
