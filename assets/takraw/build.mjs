// Run after node admin/stage.mjs. No game branch checkout or production data is needed.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sources } from './versions.js';

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(here, '../../admin/.site/assets/takraw');
const takraw = resolve(process.env.TAKRAW_REPO || join(here, '../../../bloom-takraw'));
const kit = resolve(process.env.GAMEKIT_REPO || join(here, '../../../bloom-gamekit'));
const esbuild = createRequire(join(kit, 'package.json'))('esbuild');
if (esbuild.version !== '0.28.2') throw Error('GameKit esbuild 0.28.2가 필요합니다.');
const template = await readFile(join(here, 'simulation.mjs'), 'utf8');
const limit = 32 * 1024 * 1024;
const git = (cwd, ...args) => execFileSync('git', args, { cwd, maxBuffer: limit, encoding: 'utf8' });

// Read only the simulation and its dependencies. No checkout, scripts or plugins from the game.
function readFiles(repo, paths) {
    const data = execFileSync('git', ['cat-file', '--batch'], {
        cwd: repo,
        input: paths.join('\n') + '\n',
        maxBuffer: limit,
    });
    let offset = 0;
    return paths.map((path) => {
        const end = data.indexOf(10, offset);
        const header = data.toString('utf8', offset, end).match(/^[a-f0-9]{40} blob (\d+)$/);
        if (!header) throw Error('고정된 파일을 찾을 수 없습니다. ' + path);
        offset = end + 1 + Number(header[1]) + 1;
        return data.toString('utf8', end + 1, offset - 1);
    });
}

const dist = new Map();
const verify = process.argv.includes('--verify');
const probes = [];
await mkdir(target, { recursive: true });
for (const [build, sha] of Object.entries(sources)) {
    const files = git(takraw, 'ls-tree', '-r', '--name-only', sha, 'src/config', 'src/simulation', 'src/motion')
        .split('\n')
        .filter((file) => file.endsWith('.js'));
    const [html, lock, ...code] = readFiles(
        takraw,
        ['index.html', 'gamekit.lock.json', ...files].map((file) => sha + ':' + file),
    );
    const { distCommit } = JSON.parse(lock);
    if (!html.includes('@dimforge/rapier3d-compat@0.21.0/dist/rapier.mjs') || !/^[\da-f]{40}$/.test(distCommit))
        throw Error('의존 버전을 확인하세요. ' + build);
    const modules = new Map(files.map((path, i) => [path, code[i]]));
    if (!modules.get('src/config/game.js').includes("TAKRAW_VERSION = '" + build + "'"))
        throw Error('게임 버전이 일치하지 않습니다. ' + build);
    if (!dist.has(distCommit))
        dist.set(
            distCommit,
            readFiles(
                kit,
                ['deterministic.js', 'replay.js'].map((file) => distCommit + ':' + file),
            ),
        );
    const [deterministic, replay] = dist.get(distCommit);
    modules.set('deterministic.js', deterministic);
    modules.set('replay.js', replay);
    // The 0.15 game kept its input layout in runtime.js. Up through 0.19
    // the simulator also owned its clock instead of accepting a GameKit tickTime.
    const runtimeLayout = build.startsWith('0.15.');
    if (runtimeLayout && !modules.get('src/config/runtime.js').includes('input: { size: 6,'))
        throw Error('입력 버전을 확인하세요. ' + build);
    modules.set(
        'contract.js',
        (runtimeLayout
            ? 'export const inputSize = 6;'
            : "import { TAKRAW_CONFIG as config } from './src/config/game.js'; export const inputSize = config.input.size;") +
            (/^0\.(15|17|18|19)\./.test(build)
                ? 'export const createTime = () => undefined;'
                : "import { tickTime } from './deterministic.js'; export const createTime = tickRate => tickTime({ tickRate });"),
    );
    modules.set('simulation.mjs', template);
    const buildWorker = (write) =>
        esbuild.build({
            write,
            entryPoints: ['simulation.mjs'],
            bundle: true,
            minify: true,
            format: 'esm',
            outfile: join(target, build + '.js'),
            plugins: [
                {
                    name: 'pinned-source',
                    setup(api) {
                        api.onResolve({ filter: /.*/ }, ({ path, importer }) => {
                            if (path === './rapier.mjs') return { path, external: true };
                            const key = posix.join(posix.dirname(importer), path);
                            if (!modules.has(key)) throw Error('고정되지 않은 모듈 ' + key);
                            return { path: key, namespace: 'source' };
                        });
                        api.onLoad({ filter: /.*/, namespace: 'source' }, ({ path }) => ({
                            contents: modules.get(path),
                        }));
                    },
                },
            ],
        });
    await buildWorker(true);
    if (verify) {
        const fixture = await readFile(join(here, 'fixture.mjs'), 'utf8');
        modules.set('simulation.mjs', 'const self = {};\n' + template + '\n' + fixture);
        const result = await buildWorker(false);
        probes.push(result.outputFiles[0].text.replace('./rapier.mjs', pathToFileURL(join(target, 'rapier.mjs')).href));
    }
}

const tar = await fetch('https://registry.npmjs.org/@dimforge/rapier3d-compat/-/rapier3d-compat-0.21.0.tgz');
if (!tar.ok) throw Error('Rapier 패키지 조회 실패 ' + tar.status);
const input = Buffer.from(await tar.arrayBuffer());
if (
    createHash('sha512').update(input).digest('base64') !==
    'tCl1HPGwOhn5aCQbgqWbOH+Nx/5fnr3IPAnzQuR7zIhC/raqi2yxC6LhvZqjdI2El5hQgY5RDAwDrAjAi2FdPA=='
)
    throw Error('Rapier 0.21.0 패키지 무결성 검사 실패');
const extract = (file) => execFileSync('tar', ['-xzOf', '-', 'package/' + file], { input, maxBuffer: limit });
await writeFile(join(target, 'rapier.mjs'), extract('dist/rapier.mjs'));
await writeFile(join(target, 'rapier-license.txt'), extract('LICENSE'));
console.log('발배구 고정 버전 ' + Object.keys(sources).length + '개 준비 완료');
for (const code of probes) {
    const module = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
    const segment = await module.fixture();
    console.log(segment.simulationVersion, segment.tick, '틱 재현 및 손상 기록 거부 확인');
    if (process.env.TAKRAW_SAMPLE === segment.simulationVersion) {
        console.log(
            JSON.stringify(segment, (k, v) =>
                v instanceof Uint8Array ? { $bytes: Buffer.from(v).toString('base64') } : v,
            ),
        );
    }
}
