import { scope, select } from './policy.mjs';

const issue = (status, detail) => ({ status, detail });
const unknown = () => issue('unknown', '워크플로를 모두 읽지 못했습니다.');
export function inspectWorkflow(tree) {
    if (!Array.isArray(tree?.entries)) return { node26: unknown(), relay: unknown() };
    const files = tree.entries.filter((file) => /\.ya?ml$/i.test(file.name));
    if (files.some((f) => f.object?.isTruncated || typeof f.object?.text !== 'string'))
        return { node26: unknown(), relay: unknown() };
    const errors = new Set();
    let count = 0,
        relay = false;
    for (const { name, object } of files) {
        const source = object.text.replace(/\r/g, '');
        if (/^\s*uses:\s*['"]?byh-playground\/bloom-reference\/\.github\/workflows\/game-worker\.yml@\S+/m.test(source))
            relay = true;
        for (const step of source.split(/(?=^[ \t]*-[ \t]+)/m)) {
            if (!/^\s*(?:-\s*)?uses:\s*['"]?actions\/setup-node@/m.test(step)) continue;
            count++;
            const lines = step.split('\n');
            const index = lines.findIndex((line) => /^\s*with:\s*(?:#.*)?$/.test(line));
            const inputs = [];
            if (index >= 0) {
                for (const line of lines.slice(index + 1)) {
                    if (/^\s*(?:#|$)/.test(line)) continue;
                    if (line.search(/\S/) <= lines[index].search(/\S/)) break;
                    inputs.push(line);
                }
            }
            if (
                !inputs.some((line) => /^\s*node-version:\s*['"]?26['"]?\s*(?:#.*)?$/.test(line)) ||
                !inputs.some((line) => /^\s*check-latest:\s*['"]?true['"]?\s*(?:#.*)?$/.test(line))
            )
                errors.add(name);
        }
    }
    return {
        node26: !count
            ? issue('violation', 'setup-node 단계가 없습니다.')
            : errors.size
              ? issue('violation', [...errors].join(', ') + ' · Node 26 및 최신 패치 설정 확인')
              : issue('pass', '설정됨'),
        relay: relay ? issue('pass', '연결됨') : issue('violation', '공통 Worker 워크플로 연결 누락'),
    };
}

export function label(result) {
    return result.status === 'pass' ? result.detail : result.status === 'unknown' ? '확인 불가' : '위반';
}

async function blobId(bytes) {
    const blob = new Blob(['blob ' + bytes.byteLength + '\0', bytes]);
    const digest = await crypto.subtle.digest('SHA-1', await blob.arrayBuffer());
    const sha = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
    return sha;
}

async function workflowTree(repo, get) {
    const options = { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000) };
    const base = 'https://api.github.com/repos/' + repo;
    const response = await get(base + '/contents/.github/workflows', { ...options, cache: 'no-cache' });
    if (response.status === 404) {
        const meta = await get(base, options);
        if (meta.ok && (await meta.json()).full_name === repo) return { entries: [] };
    }
    if (!response.ok) throw Error('목록 조회 실패');
    const list = await response.json();
    if (!Array.isArray(list) || list.length >= 1000) throw Error('불완전한 목록');
    const entries = await Promise.all(
        list
            .filter((f) => /\.ya?ml$/i.test(f.name))
            .map(async (file) => {
                const url = new URL(file.download_url);
                if (
                    url.origin !== 'https://raw.githubusercontent.com' ||
                    !url.pathname.startsWith('/' + repo + '/') ||
                    !/^[a-f0-9]{40}$/.test(file.sha) ||
                    file.type !== 'file' ||
                    file.size > 1_000_000
                )
                    throw Error('워크플로 형식 오류');
                url.searchParams.set('blob', file.sha);
                const raw = await get(url.href, { ...options, cache: 'force-cache' });
                let bytes = raw.ok ? await raw.arrayBuffer() : null;
                // A branch CDN may still serve the previous commit. Ask for this
                // immutable object once and verify its identity before classifying.
                if (!bytes || (await blobId(bytes)) !== file.sha) {
                    const exact = await get(base + '/git/blobs/' + file.sha, {
                        ...options,
                        headers: { Accept: 'application/vnd.github.raw+json' },
                        cache: 'force-cache',
                    });
                    if (!exact.ok) throw Error('워크플로 조회 실패');
                    bytes = await exact.arrayBuffer();
                    if ((await blobId(bytes)) !== file.sha) throw Error('워크플로 버전 불일치');
                }
                return { name: file.name, object: { text: new TextDecoder().decode(bytes) } };
            }),
    );
    return { entries };
}

export async function inspectPublic(catalog, policy, checks, get = fetch) {
    const targets = select(catalog, policy, { operation: 'report' });
    return (
        await Promise.all(
            targets.map(async (repo) => {
                const row = catalog.projects.find((p) => p.id === repo);
                const rules = checks.filter((rule) => scope(rule, row));
                if (!rules.length) return [];
                const tree = await workflowTree(catalog.organization + '/' + repo, get).catch(() => null);
                const results = inspectWorkflow(tree);
                return rules.map((rule) => ({ repo, check: rule.id, ...results[rule.check] }));
            }),
        )
    ).flat();
}
