// The game never selects an arbitrary host. No code from a match is executable.
const revision = /^[a-f0-9]{40}$/;
export function resolveBuild(manifest, game, build) {
    if (
        !/^[a-z0-9][a-z0-9_-]*$/.test(game) ||
        manifest?.protocol !== 1 ||
        manifest.game !== game ||
        !manifest.builds ||
        !Object.hasOwn(manifest.builds, build)
    )
        throw Error('지원하는 재생 패키지가 없습니다.');
    const info = manifest.builds[build];
    if (
        !info ||
        !revision.test(info.revision) ||
        !revision.test(info.sdk) ||
        !Array.isArray(info.sources) ||
        info.sources.length < 1 ||
        info.sources.length > 6 ||
        info.sources.some(
            (item) => !/^[a-zA-Z0-9_-][\w.-]{0,119}\.js$/.test(item.file) || !/^[a-f0-9]{64}$/.test(item.sha256),
        )
    )
        throw Error('게임 재생 패키지 형식이 잘못되었습니다.');
    return info;
}
async function read(url, signal, limit) {
    const res = await fetch(url, {
        signal,
        cache: 'no-cache',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
    });
    if (!res.ok || Number(res.headers.get('content-length')) > limit) throw Error('재생 모듈을 읽을 수 없습니다.');
    const body = await res.arrayBuffer();
    if (body.byteLength > limit) throw Error('재생 모듈 크기를 확인하세요.');
    return body;
}
export async function loadPlayer(game, build, signal, metadata) {
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(game)) throw Error('게임을 확인하세요.');
    const root = 'https://byh-playground.github.io/' + game + '/replay/';
    const manifest = JSON.parse(new TextDecoder().decode(await read(root + 'manifest.json', signal, 1024 * 1024)));
    const info = resolveBuild(manifest, game, build);
    metadata(info);
    return Promise.all(
        info.sources.map(async ({ file, sha256 }) => {
            const bytes = await read(root + file + '?sha256=' + sha256, signal, 8 * 1024 * 1024);
            const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
            if (Array.from(hash, (n) => n.toString(16).padStart(2, '0')).join('') !== sha256)
                throw Error('게임 재생 모듈과 배포 목록의 버전이 다릅니다.');
            return bytes;
        }),
    );
}
export function checkTimeline({ seconds, events }) {
    if (
        !Number.isFinite(seconds) ||
        seconds <= 0 ||
        seconds > 86400 ||
        !Array.isArray(events) ||
        !events.length ||
        events.length > 150000
    )
        return false;
    return events.every(
        (e, i) =>
            e &&
            Number.isFinite(e.time) &&
            e.time >= 0 &&
            e.time <= seconds &&
            (!i || events[i - 1].time <= e.time) &&
            typeof e.action === 'boolean' &&
            Number.isSafeInteger(e.tick) &&
            e.tick >= 0 &&
            typeof e.label === 'string' &&
            e.label.length <= 512,
    );
}
