import schema from '../playground/bloom-game.schema.json' with { type: 'json' };

// Leave room in the scheduled Worker's request budget for creating the World PR.
const organization = 'byh-playground';
const maxPages = 5;
const batchSize = 24;
const maxBytes = 16 * 1024;
const placeholders =
    /new-game|새 게임|new game|신규 게임 설명을 적는다|핵심 재미를 적는다|두 번째 특징을 적는다|세 번째 특징을 적는다|핵심 조작을 적는다/iu;

function matches(value, rule) {
    if (Object.hasOwn(rule, 'const')) return value === rule.const;
    if (rule.enum) return rule.enum.includes(value);
    if (rule.type === 'string') {
        if (typeof value !== 'string' || !value.trim() || /\p{Cc}/u.test(value)) return false;
        const length = [...value].length;
        return (
            !(length < rule.minLength || length > rule.maxLength) &&
            (!rule.pattern || new RegExp(rule.pattern, 'u').test(value))
        );
    }
    if (rule.type === 'array') {
        return (
            Array.isArray(value) &&
            value.length >= rule.minItems &&
            value.length <= rule.maxItems &&
            (!rule.uniqueItems || new Set(value).size === value.length) &&
            value.every((item) => matches(item, rule.items))
        );
    }
    return (
        rule.type === 'object' &&
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        rule.required.every((key) => Object.hasOwn(value, key)) &&
        Object.keys(value).every(
            (key) => Object.hasOwn(rule.properties, key) && matches(value[key], rule.properties[key]),
        )
    );
}

function validManifest(name, source) {
    // The template includes a slug in addition to the original manifest fields.
    if (!source || typeof source !== 'object' || Array.isArray(source) || Object.hasOwn(source, 'nightly'))
        return false;
    const { id, ...manifest } = source;
    if (
        id !== undefined &&
        (typeof id !== 'string' ||
            !/^[a-z][a-z0-9-]{1,47}$/.test(id) ||
            name !== 'bloom-' + id ||
            manifest.showcase !== 'https://byh-playground.github.io/' + name + '/#/showcase')
    )
        return false;
    return matches(manifest, schema) && !placeholders.test(JSON.stringify(source));
}

async function request(url) {
    const response = await fetch(url, {
        headers: { 'User-Agent': 'bloom-world-discovery' },
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
    });
    if (!response.ok && response.status !== 404) throw Error('GitHub 공개 정보 조회 실패 (' + response.status + ')');
    return response;
}

async function readManifest({ name, default_branch: branch }) {
    const ref = branch.split('/').map(encodeURIComponent).join('/');
    const response = await request(
        'https://raw.githubusercontent.com/' + organization + '/' + name + '/refs/heads/' + ref + '/bloom-game.json',
    );
    if (response.status === 404 || Number(response.headers.get('content-length')) > maxBytes) {
        await response.body?.cancel();
        return;
    }
    const decoder = new TextDecoder();
    let size = 0;
    let text = '';
    for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > maxBytes) return;
        text += decoder.decode(chunk, { stream: true });
    }
    let source;
    try {
        source = JSON.parse(text + decoder.decode());
    } catch {
        return;
    }
    if (!validManifest(name, source)) return;
    return { id: name, title: source.title.trim(), type: 'game', published: true, lifecycle: 'unclassified' };
}

export async function discover(catalog) {
    if (catalog?.organization !== organization || !catalog.projects?.length)
        throw Error('World 관리 목록이 필요합니다.');
    const known = new Set(catalog.projects.map((project) => project.id));
    const candidates = [];
    for (let page = 1; page <= maxPages; page++) {
        const response = await request(
            'https://api.github.com/orgs/' + organization + '/repos?type=public&per_page=100&page=' + page,
        );
        if (!response.ok) throw Error('GitHub 조직을 확인할 수 없습니다.');
        const rows = await response.json();
        if (!Array.isArray(rows)) throw Error('잘못된 GitHub 저장소 목록');
        for (const repo of rows) {
            const { name, default_branch: branch } = repo;
            if (
                repo.owner?.login !== organization ||
                repo.private !== false ||
                repo.archived ||
                repo.disabled ||
                repo.fork ||
                repo.is_template ||
                known.has(name) ||
                typeof name !== 'string' ||
                !/^[a-z0-9][a-z0-9_-]*$/.test(name) ||
                typeof branch !== 'string' ||
                branch.split('/').some((part) => !part || part === '.' || part === '..')
            )
                continue;
            known.add(name);
            candidates.push(repo);
        }
        if (rows.length < 100) break;
        if (page === maxPages) throw Error('공개 저장소 목록이 자동 발견 범위를 초과했습니다.');
    }
    // Rotate only when a backlog exists so non-game repositories cannot starve later games.
    const day = Math.floor(Date.now() / 86400000);
    const offset = candidates.length > batchSize ? (day * batchSize) % candidates.length : 0;
    const batch = [...candidates.slice(offset), ...candidates.slice(0, offset)].slice(0, batchSize);
    const additions = [];
    for (let i = 0; i < batch.length; i += 4) {
        const found = await Promise.all(batch.slice(i, i + 4).map(readManifest));
        additions.push(...found.filter(Boolean));
    }
    return additions;
}
