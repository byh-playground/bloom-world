// Unattended checks read only the public default branches. Never publish a report.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { inspectPublic } from '../compliance.mjs';
import { select } from '../policy.mjs';

const read = (name) => JSON.parse(readFileSync(new URL('../' + name, import.meta.url)));
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const selected = JSON.parse(
    execFileSync(process.execPath, [
        'management/scripts/status.mjs',
        '--live',
        '--targets',
        '--operation',
        'qa',
        '--expect',
        head,
    ]),
);
console.log(selected);
const catalog = read('projects.json');
const policy = read('policies.json');
const { checks } = read('initiatives/index.json');
const allowed = new Set(selected.targets);
const games = catalog.projects.filter((p) => p.type === 'game');
const targets = select(catalog, policy, { operation: 'report' });
if (games.some((p) => targets.includes(p.id) && !allowed.has(p.id))) throw Error('관리 대상이 변경됐습니다.');
// Hosted runners share anonymous API quotas. Keep the short-lived,
// read-only workflow token off the raw CDN and all browser requests.
async function readWorkflow(url, options) {
    const target = new URL(url);
    const headers = new Headers(options.headers);
    const token = process.env.AUDIT_READ_TOKEN;
    if (token && target.origin === 'https://api.github.com' && target.pathname.startsWith('/repos/byh-playground/')) {
        headers.set('authorization', 'Bearer ' + token);
    }
    const response = await fetch(url, { ...options, headers, redirect: 'error' });
    if (!response.ok) console.warn(target.pathname, response.status, 'remaining', response.headers.get('x-ratelimit-remaining'));
    return response;
}
const results = await inspectPublic(catalog, policy, checks, readWorkflow);
console.table(results);
if (results.some((item) => item.status !== 'pass')) process.exitCode = 1;
