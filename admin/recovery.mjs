import { api, installation, jwt, repository, safeEqual, signature } from './auth.mjs';

const root = '/repos/' + repository;
const deliveries = '/app/hook/deliveries';
const workflow = '.github/workflows/management.yml';
const quietPeriod = 90_000;
const retryDelays = [quietPeriod, 20 * 60_000];
const branch = /^codex\/world-grade-(?:[a-f0-9]{64}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/;
const proof = /<!-- world-grade ([a-f0-9]{40}) ([a-f0-9]{64}) -->/;

// A separate scheduled invocation stays below 50 subrequests: installation (2),
// list + main + deliveries (3), up to 4 × (commit + run + PR + main + POST),
// and at most 20 payload reads. Never replay unmatched deliveries.
const maxChanges = 4;
const maxDetails = 20;

// Cycle through a backlog without a database. The PR and delivery windows
// advance at different rates so a busy repository can't hide the same event.
function windowOf(items, limit, tick) {
    if (items.length <= limit) return items;
    const offset = (tick % Math.ceil(items.length / limit)) * limit;
    return items.slice(offset, offset + limit);
}

function candidate(pr, now) {
    return (
        pr.state === 'open' &&
        !pr.draft &&
        Number.isSafeInteger(pr.number) &&
        pr.base?.ref === 'main' &&
        pr.base.repo?.full_name === repository &&
        Number.isSafeInteger(pr.base.repo.id) &&
        pr.head?.repo?.full_name === repository &&
        branch.test(pr.head.ref) &&
        /^[a-f0-9]{40}$/.test(pr.head.sha) &&
        proof.test(pr.body) &&
        now - Date.parse(pr.created_at) >= quietPeriod
    );
}
function matches(run, pr) {
    return (
        run?.event === 'pull_request' &&
        run.path === workflow &&
        run.head_repository?.full_name === repository &&
        run.head_branch === pr.head.ref &&
        run.head_sha === pr.head.sha &&
        run.status === 'completed' &&
        run.conclusion === 'success'
    );
}
async function completedRun(token, pr, env, now) {
    const { sha, ref } = pr.head;
    const commit = await api(token, root + '/git/commits/' + sha);
    const meta = commit.message?.split('World-Lifecycle: ')[1]?.trim();
    const [, base, mac] = proof.exec(pr.body);
    if (!meta || !safeEqual(mac, signature(env.SESSION_SECRET, [ref, base, sha, meta].join(':')))) return;
    const path = '/actions/workflows/management.yml/runs?event=pull_request&head_sha=' + sha + '&per_page=10';
    const { workflow_runs: runs } = await api(token, root + path);
    const run = runs.find((item) => item.head_sha === sha && item.head_branch === ref);
    if (
        matches(run, pr) &&
        Number.isSafeInteger(run.id) &&
        Number.isSafeInteger(run.run_attempt) &&
        now - Date.parse(run.updated_at) >= quietPeriod
    )
        return run;
}

// GitHub retains the same GUID across redeliveries. Use that history rather
// than an isolate-local counter, even for accepted callbacks whose background
// processing failed after GitHub received a successful HTTP response.
function groupAttempts(rows, repoId) {
    const groups = new Map();
    for (const row of rows) {
        if (row.repository_id !== repoId || row.event !== 'workflow_run' || row.action !== 'completed' || !row.guid)
            continue;
        if (!groups.has(row.guid)) groups.set(row.guid, []);
        groups.get(row.guid).push(row);
    }
    return groups.values();
}

// The scheduled path only asks GitHub to resend a real, completed event.
// Only the signed webhook handler can finish a change, after all its checks.
export async function recover(env) {
    const now = Date.now();
    const token = await installation(env, false);
    const pulls = await api(token, root + '/pulls?base=main&state=open&per_page=100');
    const candidates = pulls.filter((pr) => candidate(pr, now));
    if (!candidates.length) return;
    const main = async () => (await api(token, root + '/git/ref/heads/main')).object.sha;
    const base = await main();
    const pending = new Map();
    const current = candidates.filter((pr) => proof.exec(pr.body)[1] === base);
    if (current.length > maxChanges || pulls.length === 100) {
        console.warn('월드 등급 요청이 자동 복구 범위를 넘어섰습니다. 대기 중인 PR을 확인하세요.');
    }
    if (!current.length) return;
    const tick = Math.floor(now / (10 * 60_000));
    for (const pr of windowOf(current, maxChanges, tick)) {
        const run = await completedRun(token, pr, env, now);
        if (run) pending.set(run.id, { pr, run });
    }
    if (!pending.size) return;

    const app = jwt(env);
    const rows = await api(app, deliveries + '?per_page=100');
    const repoId = current[0].base.repo.id;
    const oldest = Math.min(...Array.from(pending.values(), ({ pr }) => Date.parse(pr.created_at)));
    const originals = [];
    for (const attempts of groupAttempts(rows, repoId)) {
        const original = attempts.find((delivery) => delivery.redelivery === false);
        if (Number.isSafeInteger(original?.id) && Date.parse(original.delivered_at) >= oldest)
            originals.push({ attempts, original });
    }
    const pass = Math.floor(tick / Math.ceil(current.length / maxChanges));
    for (const { attempts, original } of windowOf(originals, maxDetails, pass)) {
        if (!pending.size) break;
        const detail = await api(app, deliveries + '/' + original.id);
        if (
            detail.guid !== original.guid ||
            detail.id !== original.id ||
            detail.event !== 'workflow_run' ||
            detail.action !== 'completed' ||
            detail.repository_id !== repoId
        )
            continue;
        const payload = detail.request?.payload;
        const run = payload?.workflow_run;
        const match = pending.get(run?.id);
        if (
            !match ||
            payload.action !== 'completed' ||
            payload.repository?.full_name !== repository ||
            payload.repository.id !== repoId ||
            !matches(run, match.pr) ||
            match.run.run_attempt !== run.run_attempt
        )
            continue;
        pending.delete(run.id);
        const { pr } = match;
        const delay = retryDelays[attempts.length - 1];
        if (delay === undefined) {
            console.warn('월드 PR #' + pr.number + ' 웹훅 재전송 한도에 도달했습니다. 관리 검사를 다시 실행하세요.');
            continue;
        }
        const last = Math.max(...attempts.map((row) => Date.parse(row.delivered_at)));
        if (!(now - last >= delay)) continue;
        const latest = await api(token, root + '/pulls/' + pr.number);
        if (
            !candidate(latest, now) ||
            latest.head.sha !== pr.head.sha ||
            latest.head.ref !== pr.head.ref ||
            latest.body !== pr.body ||
            (await main()) !== base
        )
            continue;
        await api(app, deliveries + '/' + original.id + '/attempts', 'POST');
    }
    for (const { pr } of pending.values()) {
        if (originals.length > maxDetails) {
            console.warn(
                '월드 PR #' + pr.number + ' 웹훅 이력을 순환 확인 중입니다. 계속 대기하면 관리 검사를 다시 실행하세요.',
            );
            continue;
        }
        console.warn('월드 PR #' + pr.number + '의 일치하는 웹훅 전송 기록이 없습니다. 관리 검사를 다시 실행하세요.');
    }
}
