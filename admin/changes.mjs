import { metricsResource, storageResource } from './metrics.mjs';
import { discover } from './discover.mjs';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { validate, plan } from '../management/policy.mjs';
import {
    api,
    ensureHook,
    required,
    repository,
    signature,
    safeEqual,
    installation,
    verifyAdmin,
    Problem,
} from './auth.mjs';
const root = '/repos/' + repository,
    file = 'management/projects.json',
    prefix = 'codex/world-grade-';
const hash = /^[a-f0-9]{40}$/;
const head = async (token) => (await api(token, root + '/git/ref/heads/main')).object.sha;
const call = (token, path, method, body) => api(token, root + path, method, body);
async function read(token, path, ref) {
    const data = await call(token, '/contents/' + path + '?ref=' + ref);
    return JSON.parse(Buffer.from(data.content, 'base64').toString());
}
async function snapshot(token) {
    const base = await head(token);
    required(hash.test(base), 502);
    const [catalog, policy, work] = await Promise.all(
        [file, 'management/policies.json', 'management/initiatives/index.json'].map((p) => read(token, p, base)),
    );
    validate(catalog, policy);
    return { base, catalog, policy, work };
}
const record = 'World-Lifecycle: ';
async function history(token) {
    const entries = [];
    const commits = await call(token, '/commits?sha=main&per_page=100&path=' + file);
    for (const commit of commits) {
        const line = commit.commit.message.split('\n').find((l) => l.startsWith(record));
        if (!line) continue;
        let meta;
        try {
            meta = JSON.parse(Buffer.from(line.slice(record.length), 'base64url').toString());
        } catch {
            continue;
        }
        const { changes, user } = meta;
        if (!Array.isArray(changes) || !changes.length || !user?.login) continue;
        entries.push({
            sha: commit.sha,
            at: commit.commit.committer.date,
            actor: user.login,
            url: commit.html_url,
            changes,
        });
    }
    return entries;
}
// Public Pages metadata only. Query the whole selection with one authenticated
// request instead of spending two anonymous Worker requests per game.
async function releases(token, catalog, ids) {
    required(ids.length > 0 && new Set(ids).size === ids.length, 400, '배포 확인 대상을 확인하세요.');
    const result = {};
    for (let offset = 0; offset < ids.length; offset += 50) {
        const group = ids.slice(offset, offset + 50);
        const games = group.map((id) => {
            const p = catalog.projects.find((r) => r.id === id && r.type === 'game' && r.published);
            required(p, 400, '등록된 공개 게임만 조회할 수 있습니다.');
            return p;
        });
        const fields = games.map(
            ({ id }, i) =>
                'r' +
                i +
                ':repository(owner:"byh-playground",name:' +
                JSON.stringify(id) +
                '){name isPrivate deployments(environments:["github-pages"],first:1,orderBy:{field:CREATED_AT,direction:DESC}){nodes{state commitOid latestStatus{state}}}}',
        );
        const response = await api(token, '/graphql', 'POST', {
            query: 'query WorldReleases { ' + fields.join(' ') + ' }',
        });
        for (const [i, game] of games.entries()) {
            const key = 'r' + i;
            const repo = response.data?.[key];
            const failure = response.errors?.find((e) => !e.path || e.path[0] === key);
            const label = game.title + ' · ';
            required(
                !failure && repo?.name === game.id && !repo.isPrivate,
                502,
                label +
                    'GitHub에서 공개 배포 정보를 확인할 수 없습니다.' +
                    (failure?.type === 'FORBIDDEN' ? ' (권한 확인 필요)' : ''),
            );
            const deployment = repo.deployments?.nodes?.[0];
            required(deployment && hash.test(deployment.commitOid), 409, label + '보존할 공개 배포가 없습니다.');
            required(
                deployment.state === 'ACTIVE' && deployment.latestStatus?.state === 'SUCCESS',
                409,
                label + '최신 배포가 성공한 후 다시 시도하세요.',
            );
            result[game.id] = { sha: deployment.commitOid };
        }
    }
    return result;
}
function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object')
        return Object.fromEntries(
            Object.keys(value)
                .sort()
                .map((k) => [k, canonical(value[k])]),
        );
    return value;
}
function accepted(pr) {
    return {
        id: pr.number,
        url: pr.html_url,
        status: pr.merged_at || pr.merged ? 'merged' : pr.state === 'closed' ? 'closed' : 'pending',
    };
}
// The deterministic ref is the atomic per-key claim. A PR lookup still
// finds a completed request after its branch has been deleted.
async function previous(token, request) {
    const list = await call(
        token,
        '/pulls?state=all&base=main&head=' + encodeURIComponent('byh-playground:' + request.branch),
    );
    const found = list.find((p) => p.head.ref === request.branch && p.head.repo?.full_name === repository);
    if (!found) return null;
    required(
        found.body?.includes('<!-- request ' + request.digest + ' -->'),
        409,
        '이미 다른 내용으로 사용한 변경 요청입니다.',
    );
    return accepted(found);
}
export async function submit(input, key, token, user, env) {
    required(/^[a-zA-Z0-9_-]{16,128}$/.test(key ?? ''), 400, 'Idempotency-Key가 필요합니다.');
    required(
        hash.test(input.baseRevision) &&
            Object.keys(input).every((k) => ['baseRevision', 'changes', 'deployments', 'restoreRevision'].includes(k)),
        400,
        '변경 요청 형식을 확인하세요.',
    );
    const restore = input.restoreRevision;
    if (restore !== undefined)
        required(hash.test(restore) && input.changes === undefined && input.deployments === undefined, 400);
    else
        required(
            Array.isArray(input.changes) &&
                input.changes.length > 0 &&
                input.changes.every(
                    (c) =>
                        c &&
                        typeof c.projectId === 'string' &&
                        typeof c.lifecycle === 'string' &&
                        Object.keys(c).length === 2,
                ),
            400,
        );
    const request = {
        branch: prefix + signature(env.SESSION_SECRET, 'key:' + user.id + ':' + key),
        digest: signature(env.SESSION_SECRET, 'body:' + user.id + ':' + key + ':' + JSON.stringify(canonical(input))),
    };
    const prior = await previous(token, request);
    if (prior) return prior;
    const edits = input.changes?.map((c) => ({ id: c.projectId, lifecycle: c.lifecycle }));
    return apply({ base: input.baseRevision, edits, restore, releases: input.deployments }, token, user, env, request);
}

async function apply(input, token, user, env, request) {
    const { catalog, base, policy } = await snapshot(token);
    required(input.base === base, 409, '다른 변경이 먼저 반영됐습니다. 새로고침 후 다시 선택하세요.');
    let edits = input.edits,
        undo;
    if (input.restore !== undefined) {
        required(!edits && hash.test(input.restore), 400);
        const entry = (await history(token)).find((item) => item.sha === input.restore);
        required(entry, 404, '복원할 이력이 없습니다.');
        undo = entry.changes;
        edits = entry.changes.map((change) => {
            required(
                catalog.projects.find((p) => p.id === change.id)?.lifecycle === change.lifecycle,
                409,
                '이후 등급이 변경돼 복원할 수 없습니다.',
            );
            return { id: change.id, lifecycle: change.from };
        });
    }
    let changes;
    try {
        changes = plan(catalog, policy, edits, { restore: !!input.restore });
    } catch {
        throw new Problem(400, '올바른 게임과 변경할 등급을 선택하세요.');
    }
    const ids = undo
        ? []
        : changes
              .filter((c) => c.lifecycle === 'legacy' && catalog.projects.some((p) => p.id === c.id && p.published))
              .map((c) => c.id);
    const versions = ids.length ? await releases(token, catalog, ids) : {};
    for (const change of changes) {
        const p = catalog.projects.find((row) => row.id === change.id);
        change.before = { release: p.release ?? null, reviewRequired: p.reviewRequired ?? null };
        p.lifecycle = change.lifecycle;
        if (undo) {
            const previous = undo.find((item) => item.id === change.id).before;
            required(previous, 409, '이력에 복원 정보가 없습니다.');
            for (const key of ['release', 'reviewRequired']) {
                if (previous[key] === null) delete p[key];
                else p[key] = previous[key];
            }
            continue;
        }
        if (p.lifecycle === 'legacy' && p.published) {
            if (input.releases !== undefined)
                required(
                    input.releases?.[p.id]?.sha === versions[p.id].sha,
                    409,
                    p.title + ' 배포가 변경됐습니다. 다시 검토하세요.',
                );
            p.release = versions[p.id];
        }
        if (['paused', 'legacy'].includes(p.lifecycle)) delete p.reviewRequired;
        if (['paused', 'legacy'].includes(change.from) && ['active', 'maintained'].includes(p.lifecycle))
            p.reviewRequired = true;
    }
    validate(catalog, policy);
    return createChange(token, env, catalog, base, user, changes, !!input.restore, policy, [], request);
}
async function createChange(token, env, catalog, base, user, changes, restore, policy, added = [], request) {
    const title =
        '[build] 월드 프로젝트 ' +
        (restore ? '등급 복원' : changes.length ? '등급 변경' : '신규 게임 등록') +
        ' ' +
        (changes.length || added.length) +
        '건';
    const branch = request?.branch ?? prefix + randomUUID();
    await ensureHook(env);
    const parent = await call(token, '/git/commits/' + base);
    const tree = await call(token, '/git/trees', 'POST', {
        base_tree: parent.tree.sha,
        tree: [{ path: file, mode: '100644', type: 'blob', content: JSON.stringify(catalog, null, 4) + '\n' }],
    });
    const meta = Buffer.from(JSON.stringify({ user, changes, digest: request?.digest })).toString('base64url');
    const commit = await call(token, '/git/commits', 'POST', {
        message: title + '\n\n' + record + meta,
        tree: tree.sha,
        parents: [base],
    });
    required((await head(token)) === base, 409, '변경 기준이 오래되었습니다.');
    let sha = commit.sha;
    try {
        await call(token, '/git/refs', 'POST', { ref: 'refs/heads/' + branch, sha });
    } catch (error) {
        if (!request || error.status !== 409) throw error;
        const prior = await previous(token, request);
        if (prior) return prior;
        // A process may stop between writing the ref and opening its PR.
        // Resume only a byte-equivalent request with the same parent and tree.
        const ref = await call(token, '/git/ref/heads/' + branch);
        const saved = await call(token, '/git/commits/' + ref.object.sha);
        required(
            saved.tree?.sha === tree.sha &&
                saved.parents?.length === 1 &&
                saved.parents[0].sha === base &&
                saved.message === commit.message &&
                saved.message.endsWith(record + meta),
            409,
            '변경 요청 키가 다른 요청에 사용됐습니다.',
        );
        sha = ref.object.sha;
    }
    const proof = signature(env.SESSION_SECRET, [branch, base, sha, meta].join(':'));
    const summary = !changes.length
        ? '미분류 등록 · ' + added.map((game) => game.id).join(', ')
        : changes.map((c) => '- ' + c.id + ' · ' + policy[c.from].label + ' → ' + policy[c.lifecycle].label).join('\n');
    try {
        const pr = await call(token, '/pulls', 'POST', {
            base: 'main',
            head: branch,
            title,
            body:
                '월드 운영 변경 요청입니다. 검사가 통과하면 GitHub 웹훅이 반영합니다.\n\n' +
                summary +
                '\n\n<!-- world-grade ' +
                base +
                ' ' +
                proof +
                ' -->' +
                (request ? '\n<!-- request ' + request.digest + ' -->' : ''),
        });
        return accepted(pr);
    } catch (error) {
        if (request) {
            const prior = await previous(token, request);
            if (prior) return prior;
        }
        throw error;
    }
}
function lifecyclePr(pr) {
    required(
        pr.base.ref === 'main' && pr.head.repo?.full_name === repository && pr.head.ref.startsWith(prefix),
        404,
        '등급 변경 요청을 찾을 수 없습니다.',
    );
}
async function latestCheck(token, branch, sha) {
    const checks = await call(
        token,
        '/actions/workflows/management.yml/runs?event=pull_request&head_sha=' + sha + '&per_page=10',
    );
    return checks.workflow_runs.find(
        (item) =>
            item.head_sha === sha && item.head_branch === branch && item.head_repository?.full_name === repository,
    );
}
export async function changeStatus(number, token) {
    required(Number.isSafeInteger(number) && number > 0, 400);
    const pr = await call(token, '/pulls/' + number);
    lifecyclePr(pr);
    const result = accepted(pr);
    if (result.status === 'merged') return { ...result, mergedAt: pr.merged_at };
    if (result.status === 'closed') return result;
    const original = pr.body?.match(/<!-- world-grade ([a-f0-9]{40}) [a-f0-9]{64} -->/);
    if (!original || original[1] !== pr.base.sha)
        return { ...result, status: 'conflict', message: '기준 커밋이 변경되었습니다. 최신 목록을 확인하세요.' };
    const run = await latestCheck(token, pr.head.ref, pr.head.sha);
    if (run?.status === 'completed' && run.conclusion !== 'success')
        return { ...result, status: 'failed', message: '관리 설정 검사가 통과하지 않았습니다.' };
    return { ...result, message: run?.conclusion === 'success' ? '검사 통과 · 웹훅 반영 대기 중' : '검사 대기 중' };
}
export async function readResource(path, params, token, user, reader) {
    if (path === '/api/session') return { user };
    if (path === '/api/storage' || path.startsWith('/api/storage/')) {
        required(!params.size, 400, '저장소 조회에는 추가 조건을 사용할 수 없습니다.');
        const resource = path.split('/')[3] ?? 'summary';
        const catalog = resource === 'projects' ? (await snapshot(token)).catalog : null;
        return storageResource(reader, resource, catalog);
    }
    if (path === '/api/lifecycle-changes') {
        const entries = await history(token);
        return {
            entries: entries.map((entry) => ({
                ...entry,
                changes: entry.changes.map(({ id, from, lifecycle }) => ({ projectId: id, from, lifecycle })),
            })),
        };
    }
    if (path.startsWith('/api/lifecycle-changes/')) return changeStatus(Number(path.split('/').pop()), token);
    const { base: revision, catalog, policy, work } = await snapshot(token);
    if (path === '/api/metrics' || ['metrics', 'replays'].includes(path.split('/')[4]))
        return metricsResource(path, params, reader, catalog, policy);
    if (path === '/api/deployments')
        return { deployments: await releases(token, catalog, (params.get('ids') ?? '').split(',')) };
    if (path === '/api/lifecycle-policies') return { revision, policy };
    if (path === '/api/initiatives') return { revision, ...work };
    if (path === '/api/projects') {
        const response = { revision, ...catalog };
        const include = params.get('include');
        if (include)
            for (const part of include.split(',')) {
                if (part === 'policy') response.policy = policy;
                else if (part === 'initiatives') Object.assign(response, work);
                else if (part === 'session') response.user = user;
                else required(false, 400, '알 수 없는 추가 조회 항목입니다.');
            }
        return response;
    }
    const project = catalog.projects.find((p) => p.id === path.split('/').pop());
    required(project, 404, '프로젝트를 찾을 수 없습니다.');
    return { revision, project };
}

async function mergeFromWebhook(number, token, env, event) {
    required(Number.isSafeInteger(number) && number > 0, 400);
    const pr = await call(token, '/pulls/' + number);
    const branch = pr.head.ref,
        sha = pr.head.sha;
    const info = (state, message) => ({ state, url: pr.html_url, message });
    lifecyclePr(pr);
    required(sha === event.head_sha && branch === event.head_branch);
    if (pr.merged) return info('merged');
    if (pr.state !== 'open') return info('closed');
    const proof = pr.body?.match(/<!-- world-grade ([a-f0-9]{40}) ([a-f0-9]{64}) -->/);
    required(proof && pr.changed_files === 1 && pr.commits === 1 && hash.test(sha));
    const commit = await call(token, '/git/commits/' + sha);
    const meta = commit.message.split(record)[1]?.trim();
    required(meta && safeEqual(proof[2], signature(env.SESSION_SECRET, [branch, proof[1], sha, meta].join(':'))));
    const { user } = JSON.parse(Buffer.from(meta, 'base64url').toString());
    if (!user.discovery) await verifyAdmin(token, user);
    // Concurrent webhook deliveries may race with a successful merge.
    // Re-read that exact PR before reporting a different writer.
    async function resolveRace() {
        const current = await call(token, '/pulls/' + number);
        if (current.merged && current.head.sha === sha) return info('merged');
        return info('conflict', '기준이 바뀌었습니다. 최신 상태를 확인하세요.');
    }
    if ((await head(token)) !== proof[1]) return resolveRace();
    const run = await latestCheck(token, branch, sha);
    if (!run || run.id !== event.id || run.run_attempt !== event.run_attempt) return info('superseded');
    if (!run || run.status !== 'completed') return info('pending');
    if (run.conclusion !== 'success') return info('failed', '관리 설정 검사가 통과하지 않았습니다.');

    const files = await call(token, '/pulls/' + number + '/files');
    required(files.length === 1 && files[0].filename === file && files[0].status === 'modified');
    const ci = await call(token, '/commits/' + sha + '/check-runs?per_page=100');
    if (ci.total_count > ci.check_runs.length || ci.check_runs.some((c) => c.status !== 'completed'))
        return info('pending');
    if (ci.check_runs.some((c) => !['success', 'skipped', 'neutral'].includes(c.conclusion)))
        return info('failed', '검사를 확인하세요.');
    if (
        !ci.check_runs.some(
            (c) => c.name === 'validate' && c.conclusion === 'success' && c.app?.slug === 'github-actions',
        )
    )
        return info('pending');
    if ((await head(token)) !== proof[1]) return resolveRace();
    try {
        const result = await call(token, '/pulls/' + number + '/merge', 'PUT', {
            sha,
            merge_method: 'squash',
            commit_title: commit.message.split('\n')[0] + ' (#' + number + ')',
            commit_message: record + meta,
        });
        if (!result.merged) return info('pending');
    } catch (error) {
        if (error.status !== 409) throw error;
        return resolveRace();
    }
    // A successful merge is durable even if the repository already removed the branch.
    try {
        await call(token, '/git/refs/heads/' + branch, 'DELETE');
    } catch (error) {
        if (error.status !== 404) console.warn('병합된 PR #' + number + '의 작업 브랜치를 확인하세요.');
    }
    return info('merged');
}
export async function webhook(env, run) {
    if (
        run.event !== 'pull_request' ||
        run.status !== 'completed' ||
        run.conclusion !== 'success' ||
        run.path !== '.github/workflows/management.yml' ||
        !Number.isSafeInteger(run.id) ||
        !Number.isInteger(run.run_attempt) ||
        !hash.test(run.head_sha) ||
        !run.head_branch?.startsWith(prefix) ||
        run.head_repository?.full_name !== repository
    )
        return;
    const token = await installation(env, true);
    const branches = await call(
        token,
        '/pulls?base=main&state=open&head=' + encodeURIComponent('byh-playground:' + run.head_branch),
    );
    const pr = branches.find((p) => p.head.sha === run.head_sha);
    if (!pr) return;
    for (const ms of [0, 1800, 4000]) {
        if (ms) await new Promise((r) => setTimeout(r, ms));
        if ((await mergeFromWebhook(pr.number, token, env, run)).state !== 'pending') return;
    }
}

// Discovery is metadata-only. New games can never select a development grade.
export async function registerNewGames(env) {
    const token = await installation(env, true);
    const { base, catalog, policy } = await snapshot(token);
    const added = await discover(catalog);
    if (!added.length) return;
    const pending = await call(token, '/pulls?state=open&base=main&per_page=100');
    if (
        pending.some(
            (pr) =>
                pr.head.ref.startsWith(prefix) &&
                pr.title.includes('신규 게임 등록') &&
                pr.base.sha === base &&
                pr.head.repo?.full_name === repository,
        )
    )
        return;
    catalog.projects.push(...added);
    validate(catalog, policy);
    return createChange(token, env, catalog, base, { discovery: true, login: 'World' }, [], false, policy, added);
}
