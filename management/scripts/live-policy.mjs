// Only data is read from GitHub. Never execute scripts fetched at runtime.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const repo = 'byh-playground/bloom-world';
const inputs = ['projects.json', 'policies.json', 'initiatives/index.json', 'policy.mjs'];

export async function livePolicy() {
    const ref = execFileSync(
        'git',
        [
            '-c',
            'credential.interactive=false',
            'ls-remote',
            '--exit-code',
            'https://github.com/' + repo + '.git',
            'refs/heads/main',
        ],
        { encoding: 'utf8', timeout: 20000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
    );
    const sha = ref.match(/^([a-f0-9]{40})\s+refs\/heads\/main\s*$/)?.[1];
    if (!sha) throw Error('World main 커밋을 확인할 수 없습니다.');
    return readRevision(sha);
}

export async function readRevision(sha, get = fetch) {
    if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('잘못된 커밋');
    const data = new Map();
    await Promise.all(
        inputs.map(async (path) => {
            const response = await get(
                'https://raw.githubusercontent.com/' + repo + '/' + sha + '/management/' + path,
                {
                    redirect: 'error',
                    signal: AbortSignal.timeout(15000),
                    credentials: 'omit',
                    cache: 'no-store',
                },
            );
            if (!response.ok) throw Error('World ' + path + ' 조회 실패 (' + response.status + ')');
            data.set(path, (await response.text()).replaceAll('\r\n', '\n'));
        }),
    );
    const selector = readFileSync(new URL('../policy.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    if (data.get('policy.mjs') !== selector)
        throw Error('World 선택기가 다릅니다. 최신 main으로 동기화한 뒤 다시 확인하세요.');
    return {
        sha,
        read(path) {
            if (!data.has(path)) throw Error('World 설정 누락: ' + path);
            return data.get(path);
        },
    };
}
