import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { repository, signature } from './auth.mjs';
import { recover } from './recovery.mjs';

const env = {
    APP_ID: '42',
    APP_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
        type: 'pkcs1',
        format: 'pem',
    }),
    SESSION_SECRET: 'test-only',
};
const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();
const repo = { id: 12345, full_name: repository };
const base = 'a'.repeat(40);
const sha = 'b'.repeat(40);
const branch = 'codex/world-grade-' + 'd'.repeat(64);
const meta = Buffer.from(JSON.stringify({ changes: [{}] })).toString('base64url');
function fixture(t) {
    const mac = signature(env.SESSION_SECRET, [branch, base, sha, meta].join(':'));
    const pr = {
        number: 17,
        state: 'open',
        draft: false,
        body: '<!-- world-grade ' + base + ' ' + mac + ' -->',
        created_at: ago(2000),
        base: { repo, ref: 'main', sha: base },
        head: { repo, ref: branch, sha },
    };
    const run = {
        id: 315,
        run_attempt: 1,
        head_branch: branch,
        head_sha: sha,
        event: 'pull_request',
        head_repository: repo,
        status: 'completed',
        conclusion: 'success',
        updated_at: ago(1400),
        path: '.github/workflows/management.yml',
    };
    const row = {
        id: 9,
        guid: 'example',
        repository_id: repo.id,
        redelivery: false,
        event: 'workflow_run',
        action: 'completed',
        delivered_at: ago(1399),
        status_code: 200,
    };
    const payload = structuredClone({ action: 'completed', repository: repo, workflow_run: run });
    const db = {
        pr,
        run,
        row,
        payload,
        pulls: [pr],
        rows: [row],
        current: base,
        latest: structuredClone(pr),
        warnings: [],
        requests: [],
        posts: [],
    };
    t.mock.method(console, 'warn', (text) => db.warnings.push(text));
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        const { pathname, searchParams } = new URL(url);
        const root = '/repos/' + repository;
        const path = pathname.startsWith(root) ? pathname.slice(root.length) : pathname;
        db.requests.push(path);
        const json = (value) => Response.json(value);
        if (path === '/installation') return json({ app_id: 42, id: 11, account: { login: 'byh-playground' } });
        if (path === '/app/installations/11/access_tokens') {
            const body = JSON.parse(opts.body);
            assert.equal(body.permissions.contents, 'read');
            assert.equal(body.permissions.pull_requests, 'read');
            return json({ token: 'read-only' });
        }
        if (path.startsWith('/app/hook/')) assert.match(opts.headers.authorization, /^Bearer [^.]+\.[^.]+\.[^.]+$/);
        else assert.equal(opts.headers.authorization, 'Bearer read-only');
        if (opts.method !== 'GET') {
            assert.equal(opts.method, 'POST');
            assert.equal(path, '/app/hook/deliveries/9/attempts');
            db.posts.push(path);
            return new Response(null, { status: 202 });
        }
        if (path === '/pulls') return json(db.pulls);
        if (path === '/pulls/17') return json(db.latest);
        if (path === '/git/ref/heads/main') return json({ object: { sha: db.current } });
        if (path === '/git/commits/' + sha) return json({ message: 'title\n\nWorld-Lifecycle: ' + meta });
        if (path === '/actions/workflows/management.yml/runs') {
            assert.equal(searchParams.get('head_sha'), sha);
            return json({ workflow_runs: [db.run] });
        }
        if (path === '/app/hook/deliveries') return json(db.rows);
        if (path.startsWith('/app/hook/deliveries/')) {
            const id = Number(path.split('/').at(-1));
            const event =
                id === 9 ? db.payload : { ...db.payload, workflow_run: { ...db.payload.workflow_run, id: -1 } };
            return json({ ...db.rows.find((r) => r.id === id), request: { payload: event } });
        }
        assert.fail('Unexpected request: ' + path);
    });
    return db;
}
test('전송 실패 및 수신 후 처리 실패 모두 실제 GitHub 재전송만 요청한다', async (t) => {
    const db = fixture(t);
    await recover(env);
    assert.equal(db.posts.length, 1);
    db.row.status_code = 502;
    await recover(env);
    assert.equal(db.posts.length, 2);
    assert.deepEqual(db.warnings, []);
});
test('같은 실행의 중복·재전송 기록으로 대기 간격과 영속 횟수 제한을 판정한다', async (t) => {
    const db = fixture(t);
    const retry = { ...db.row, id: 10, redelivery: true, delivered_at: ago(600) };
    db.rows.unshift(retry);
    await recover(env);
    assert.equal(db.posts.length, 0);
    retry.delivered_at = ago(1210);
    await recover(env);
    assert.equal(db.posts.length, 1);
    db.rows.unshift({ ...retry, id: 11, delivered_at: ago(100) }, { ...db.row, id: 8, guid: 'duplicate' });
    await recover(env);
    assert.equal(db.posts.length, 1);
    assert.match(db.warnings[0], /#17.*한도/);
});
test('늦게 도착한 과거 이벤트, 다른 저장소·브랜치·작업·SHA와 실패 실행은 복구하지 않는다', async (t) => {
    const db = fixture(t);
    const original = db.payload.workflow_run;
    for (const patch of [
        { id: 10 },
        { run_attempt: 2 },
        { head_branch: 'other' },
        { head_sha: 'f'.repeat(40) },
        { head_repository: { full_name: 'example/fork' } },
        { path: '.github/workflows/pages.yml' },
        { event: 'push' },
        { status: 'queued' },
        { conclusion: 'failure' },
    ]) {
        db.payload.workflow_run = { ...original, ...patch };
        await recover(env);
    }
    db.payload.workflow_run = original;
    db.payload.repository = { id: 12345, full_name: 'other/repo' };
    await recover(env);
    assert.equal(db.posts.length, 0);
});
test('새 요청과 오래된 기준, 서명 불일치, 실행 중·실패 및 이미 닫힌 PR은 제외한다', async (t) => {
    const db = fixture(t);
    for (const patch of [
        { state: 'closed' },
        { draft: true },
        { created_at: ago(10) },
        { body: db.pr.body.slice(0, -68) + '0'.repeat(64) + ' -->' },
        { head: { ...db.pr.head, repo: { full_name: 'example/fork' } } },
    ]) {
        db.pulls = [{ ...db.pr, ...patch }];
        await recover(env);
    }
    db.pulls = [db.pr];
    db.current = '9'.repeat(40);
    await recover(env);
    db.current = base;
    db.run.status = 'in_progress';
    await recover(env);
    db.run.status = 'completed';
    db.run.conclusion = 'failure';
    await recover(env);
    assert.ok(!db.requests.includes('/app/hook/deliveries'));
    db.run.conclusion = 'success';
    db.latest.state = 'closed';
    await recover(env);
    db.latest.state = 'open';
    db.latest.head.sha = 'c'.repeat(40);
    await recover(env);
    assert.equal(db.posts.length, 0);
});
test('원본 누락은 생성하지 않고 경고하며, 전송 목록이 길어도 조회 상한을 지킨다', async (t) => {
    const db = fixture(t);
    db.rows = [];
    await recover(env);
    assert.match(db.warnings[0], /#17.*관리 검사/);
    db.rows = Array.from({ length: 100 }, (_, i) => ({ ...db.row, id: i + 100, guid: String(i) }));
    db.payload.workflow_run.id = 1;
    db.requests = [];
    await recover(env);
    assert.equal(db.requests.filter((p) => p.startsWith('/app/hook/deliveries/')).length, 20);
    assert.ok(db.requests.length < 50);
    assert.equal(db.posts.length, 0);
});
test('진행 중인 등급 PR이 없으면 전송 이력을 읽지 않는다', async (t) => {
    const db = fixture(t);
    db.pulls = [];
    await recover(env);
    assert.deepEqual(db.requests, ['/installation', '/app/installations/11/access_tokens', '/pulls']);
});
test('앞선 전송 20개가 무관해도 다음 예약 실행에서 뒤쪽의 실제 전송을 찾는다', async (t) => {
    let now = Math.floor(Date.now() / 1200000) * 1200000;
    t.mock.method(Date, 'now', () => now);
    const db = fixture(t);
    db.rows = [...Array.from({ length: 20 }, (_, i) => ({ ...db.row, id: i + 100, guid: String(i) })), db.row];
    await recover(env);
    assert.equal(db.posts.length, 0);
    now += 600000;
    await recover(env);
    assert.equal(db.posts.length, 1);
});
