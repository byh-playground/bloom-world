import { classify } from '../management/policy.mjs';
import { required, Problem } from './auth.mjs';

async function read(query) {
    try {
        return await query();
    } catch {
        throw new Problem(502, '지표 서버에 연결하지 못했습니다. 잠시 후 다시 시도하세요.');
    }
}

// World owns project metadata. The collector owns the allowlist and aggregation.
// No database binding, connection records, owner labels or collector credentials here.
export async function metricsResource(path, params, reader, catalog, policy) {
    required(reader, 503, '게임 지표 연결이 필요합니다.');
    const games = catalog.projects.filter((p) => p.type === 'game');
    const list = path === '/api/metrics';
    const game = path.split('/')[3];
    required(list || games.some((p) => p.id === game), 404, '게임을 찾을 수 없습니다.');
    const [, , , , resource, key] = path.split('/');
    const replays = resource === 'replays';
    const fields = replays ? ['days', 'build', 'cursor', 'audience'] : ['days', 'day', 'build'];
    required(
        [...params.keys()].every(
            (keyName) => !list && !key && fields.includes(keyName) && params.getAll(keyName).length === 1,
        ),
        400,
        '조회 조건을 확인하세요.',
    );
    const day = params.get('day');
    if (day !== null) {
        const start = Date.parse(day + 'T00:00:00Z');
        required(
            !params.has('days') &&
                /^\d{4}-\d{2}-\d{2}$/.test(day) &&
                Number.isFinite(start) &&
                new Date(start).toISOString().slice(0, 10) === day,
            400,
            '확정 날짜를 확인하세요.',
        );
    }
    const days = day !== null ? '1' : (params.get('days') ?? '7');
    const build = params.get('build');
    required(
        /^(?:[1-9]|[1-8][0-9]|90)$/.test(days) && (build === null || (build.length <= 64 && build.trim().length > 0)),
        400,
        '조회 기간이나 버전을 확인하세요.',
    );
    const enabled = new Set(await read(() => reader.games()));
    if (list) {
        const { games: ranges } = await read(() => reader.retention());
        const dates = new Map(ranges.map((item) => [item.game, item]));
        return {
            projects: games
                .map((p) => ({
                    id: p.id,
                    title: p.title,
                    group: classify(p, policy),
                    enabled: enabled.has(p.id),
                    firstDay: enabled.has(p.id) ? (dates.get(p.id)?.firstDay ?? null) : null,
                    lastDay: enabled.has(p.id) ? (dates.get(p.id)?.lastDay ?? null) : null,
                }))
                .sort((a, b) => Number(b.enabled) - Number(a.enabled)),
        };
    }
    required(enabled.has(game), 404, '수집 서버에 등록되지 않은 게임입니다.');
    if (replays && key) {
        let id;
        try {
            id = decodeURIComponent(key);
        } catch {
            throw new Problem(400, '잘못된 경기 ID입니다.');
        }
        required(id.length > 0 && id.length <= 64, 400, '경기 ID를 확인하세요.');
        const match = await read(() => reader.replay({ game, id }));
        required(match && match.id === id, 404, '리플레이를 찾을 수 없습니다.');
        const { mode, build, recordedAt, recordedEngine, replay } = match;
        return { id, mode, build, recordedAt, recordedEngine, replay };
    }
    if (replays) {
        const audience = params.get('audience') ?? 'users';
        const cursor = params.get('cursor');
        required(
            ['users', 'owner', 'dev', 'bot'].includes(audience) && (cursor === null || /^[\w-]{1,640}$/.test(cursor)),
            400,
            '조회 조건을 확인하세요.',
        );
        const page = await read(() => reader.listReplays({ game, days: Number(days), audience, build, cursor }));
        required(page.error !== 'cursor', 400, '목록을 처음부터 다시 조회하세요.');
        return {
            items: page.items.map(({ id, mode, build, recordedAt, recordedEngine, bytes }) => ({
                id,
                mode,
                build,
                recordedAt,
                recordedEngine,
                bytes,
            })),
            nextCursor: page.nextCursor,
        };
    }
    const result = await read(() =>
        day !== null ? reader.archive({ game, day, build }) : reader.report({ game, days: Number(days), build }),
    );
    if (day !== null) required(result, 404, '선택한 날짜와 버전에 확정된 통계가 없습니다.');
    const { stats, daily } = result;
    if (day !== null)
        required(
            stats?.since === Date.parse(day + 'T00:00:00+09:00') &&
                daily?.since === stats.since &&
                Array.isArray(daily?.daily) &&
                daily.daily.every((row) => row.day === day),
            502,
            '확정 날짜가 일치하지 않습니다.',
        );
    required(
        [stats, daily].every((item) => item?.game === game && item.days === Number(days) && item.build === build) &&
            !stats.owner?.keys &&
            Array.isArray(daily.daily),
        502,
        '지표 응답을 확인할 수 없습니다.',
    );
    return { stats, daily };
}

// Queries cross the existing authenticated service binding. No maintenance method is exposed.
export async function storageResource(reader, resource, catalog) {
    required(reader, 503, '저장소 연결을 확인하세요.');
    const result = await read(() => reader.storage(resource));
    if (resource === 'retention') {
        const { games, ...rollup } = await read(() => reader.retention());
        return { ...result, rollup };
    }
    if (resource !== 'projects') return result;
    const enabled = new Set(await read(() => reader.games()));
    const names = new Map(catalog.projects.filter((p) => p.type === 'game').map((p) => [p.id, p.title]));
    const projects = result.projects.map((row) => ({ ...row, title: names.get(row.id) ?? row.id }));
    const included = new Set(projects.map((p) => p.id));
    for (const [id, title] of names) {
        if (!included.has(id) && enabled.has(id))
            projects.push({
                id,
                title,
                logicalBytes: 0,
                replayBytes: 0,
                archiveBytes: 0,
                sessionBytes: 0,
                eventBytes: 0,
                matchBytes: 0,
                replayCount: 0,
                oldestAt: null,
                change7Bytes: null,
                change30Bytes: null,
            });
    }
    return { projects };
}
