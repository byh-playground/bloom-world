import { createHmac, randomBytes, createHash, timingSafeEqual, createSign } from 'node:crypto';
import { Buffer } from 'node:buffer';
export const origin = 'https://bloom-world-admin.byh-playground.workers.dev',
    home = 'https://byh-playground.github.io/bloom-world/',
    repository = 'byh-playground/bloom-world';
const adminId = 22827425,
    repoId = 1402575619;
export class Problem extends Error {
    constructor(status, msg) {
        super(msg);
        this.status = status;
    }
}
export function required(ok, status = 403, msg = '허용되지 않은 요청입니다.') {
    if (!ok) throw new Problem(status, msg);
}
export function ready(env) {
    return ['APP_ID', 'APP_PRIVATE_KEY', 'CLIENT_ID', 'CLIENT_SECRET', 'WEBHOOK_SECRET', 'SESSION_SECRET'].every(
        (k) => env[k],
    );
}
export function safeEqual(a, b) {
    if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return false;
    const l = Buffer.from(a),
        r = Buffer.from(b);
    return l.length === r.length && timingSafeEqual(l, r);
}
export function signature(secret, text) {
    return createHmac('sha256', secret).update(text).digest('hex');
}
const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
function seal(env, key, values, seconds) {
    const data = encode({ ...values, until: Date.now() + seconds * 1000 });
    return data + '.' + signature(env.SESSION_SECRET, key + '.' + data);
}
function read(req, env, key) {
    const c =
        (req.headers.get('cookie') || '')
            .split(/;\s*/)
            .find((k) => k.startsWith('__Host-' + key + '='))
            ?.split('=')[1] || '';
    const [data, mac] = c.split('.');
    if (!safeEqual(mac, signature(env.SESSION_SECRET, key + '.' + data))) return null;
    const v = JSON.parse(Buffer.from(data, 'base64url').toString());
    return v.until > Date.now() ? v : null;
}
function cookie(h, k, v, s) {
    h.append(
        'Set-Cookie',
        '__Host-' +
            k +
            '=' +
            v +
            '; Secure; HttpOnly; Path=/; SameSite=' +
            (k === 'flow' ? 'Lax' : 'Strict') +
            '; Max-Age=' +
            s,
    );
}
export function session(req, env) {
    const u = read(req, env, 'admin');
    return u?.id === adminId ? { id: u.id, login: u.login } : null;
}
export function logout(h) {
    cookie(h, 'admin', '', 0);
}
export function login(env, h, metrics = false, game = null) {
    const state = randomBytes(32).toString('hex'),
        verifier = randomBytes(48).toString('base64url');
    cookie(
        h,
        'flow',
        seal(
            env,
            'flow',
            { state, verifier, metrics, game: metrics && /^[a-z0-9_-]{1,90}$/.test(game ?? '') ? game : null },
            600,
        ),
        600,
    );
    return (
        'https://github.com/login/oauth/authorize?' +
        new URLSearchParams({
            client_id: env.CLIENT_ID,
            redirect_uri: origin + '/callback',
            state,
            code_challenge: createHash('sha256').update(verifier).digest('base64url'),
            code_challenge_method: 'S256',
        })
    );
}
export async function api(token, path, method = 'GET', body) {
    const res = await fetch('https://api.github.com' + path, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: {
            authorization: 'Bearer ' + token,
            'user-agent': 'bloom-world-admin',
            accept: 'application/vnd.github+json',
            'content-type': 'application/json',
            'x-github-api-version': '2022-11-28',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok)
        throw new Problem(
            res.status === 404 ? 404 : [409, 422, 405].includes(res.status) ? 409 : 502,
            'GitHub 요청을 처리하지 못했습니다 (' + res.status + ').',
        );
    return [202, 204].includes(res.status) ? null : res.json();
}
export async function callback(req, env, h) {
    const params = new URL(req.url).searchParams;
    const flow = read(req, env, 'flow');
    required(
        flow && safeEqual(flow.state, params.get('state')) && params.get('code'),
        403,
        '로그인 요청이 만료되었거나 올바르지 않습니다.',
    );
    cookie(h, 'flow', '', 0);
    const response = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        redirect: 'error',
        headers: { accept: 'application/json', 'user-agent': 'bloom-world-admin' },
        body: new URLSearchParams({
            client_id: env.CLIENT_ID,
            client_secret: env.CLIENT_SECRET,
            code: params.get('code'),
            redirect_uri: origin + '/callback',
            code_verifier: flow.verifier,
        }),
    });
    required(response.ok, 502, 'GitHub 로그인을 확인할 수 없습니다.');
    const { access_token: token } = await response.json();
    required(token);
    const { id, login: handle } = await api(token, '/user');
    required(id === adminId);
    const repo = await api(token, '/repos/' + repository);
    required(repo.id === repoId && repo.permissions?.admin);
    cookie(h, 'admin', seal(env, 'admin', { id, login: handle }, 1800), 1800);
    return flow.metrics ? '/metrics' + (flow.game ? '?game=' + flow.game : '') : '/';
}
export function jwt(env) {
    const now = Math.floor(Date.now() / 1000);
    const data =
        encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({ iat: now - 60, exp: now + 480, iss: env.APP_ID });
    return data + '.' + createSign('RSA-SHA256').update(data).sign(env.APP_PRIVATE_KEY, 'base64url');
}
// Never share an in-flight fetch between Worker requests. Reuse only
// completed read credentials and still verify the administrator each time.
let readCredential;
// Reconcile the GitHub App notification URL before opening a signed change.
// Read requests never run configuration changes.
export async function ensureHook(env) {
    const app = jwt(env);
    const endpoint = '/app/hook/config';
    const config = await api(app, endpoint);
    const url = origin + '/webhooks/github';
    if (config.url === url && config.content_type === 'json' && String(config.insecure_ssl) === '0') return;
    required(new URL(config.url).origin === origin, 409, 'GitHub App의 웹훅 주소를 확인하세요.');
    const saved = await api(app, endpoint, 'PATCH', {
        url,
        content_type: 'json',
        insecure_ssl: '0',
        secret: env.WEBHOOK_SECRET,
    });
    required(
        saved.url === url && saved.content_type === 'json' && String(saved.insecure_ssl) === '0',
        502,
        'GitHub 웹훅 설정을 확인하지 못했습니다.',
    );
}

export async function installation(env, write) {
    if (!write && readCredential?.app === env.APP_ID && readCredential.until > Date.now()) return readCredential.token;
    const token = jwt(env);
    const app = await api(token, '/repos/' + repository + '/installation');
    required(String(app.app_id) === String(env.APP_ID) && app.account?.login === 'byh-playground');
    const access = write ? 'write' : 'read';
    const result = await api(token, '/app/installations/' + app.id + '/access_tokens', 'POST', {
        repository_ids: [repoId],
        permissions: { contents: access, pull_requests: access, actions: 'read', checks: 'read' },
    });
    required(result.token, 502, '설치 권한을 확인할 수 없습니다.');
    if (!write && result.expires_at)
        readCredential = {
            app: env.APP_ID,
            token: result.token,
            until: Math.min(Date.parse(result.expires_at) - 60000, Date.now() + 240000),
        };
    return result.token;
}
export async function verifyAdmin(token, user) {
    const actor = await api(
        token,
        '/repos/' + repository + '/collaborators/' + encodeURIComponent(user.login) + '/permission',
    );
    required(actor.user?.id === adminId && actor.permission === 'admin');
}
