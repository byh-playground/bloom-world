import {
    origin,
    home,
    Problem,
    required,
    ready,
    login,
    logout,
    session,
    callback,
    installation,
    ensureHook,
    verifyAdmin,
    signature,
    safeEqual,
    repository,
} from './auth.mjs';
import { recover } from './recovery.mjs';
import { readResource, submit, webhook, registerNewGames } from './changes.mjs';
const security = {
    'cache-control': 'private, no-store',
    'referrer-policy': 'same-origin',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'content-security-policy':
        "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; connect-src 'self' https://api.github.com https://raw.githubusercontent.com https://byh-playground.github.io",
};
async function handle(req, env, ctx) {
    const { pathname: path, origin: host } = new URL(req.url);
    const headers = new Headers(security);
    if (path === '/assets/replay-sandbox.html') {
        headers.set('x-frame-options', 'SAMEORIGIN');
        headers.set(
            'content-security-policy',
            "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; worker-src blob:; connect-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-scripts",
        );
    }
    const json = (v, status = 200) => Response.json(v, { headers, status });
    const redirect = (url) => {
        headers.set('location', url);
        return new Response(null, { status: 303, headers });
    };
    const html = (message, status, destination = null) => {
        headers.set('content-type', 'text/html;charset=UTF-8');
        return new Response(
            '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>BLOOM World</title>' +
                (destination ? '<meta http-equiv="refresh" content="0;url=' + destination + '">' : '') +
                '<main><h1>BLOOM World</h1><p>' +
                message +
                '</p><a href="' +
                (destination || home) +
                '">대시보드로 이동</a></main></html>',
            { headers, status },
        );
    };
    const post = req.method === 'POST';
    try {
        required(host === origin || ['localhost', '127.0.0.1'].includes(new URL(req.url).hostname));
        if (path === '/health') return json({ ok: true, configured: ready(env) });
        if (!ready(env)) throw new Problem(503, 'GitHub App 연결이 필요합니다.');
        if (path === '/webhooks/github' && post) {
            required(+req.headers.get('content-length') < 1500000, 413);
            const raw = await req.text();
            required(safeEqual('sha256=' + signature(env.WEBHOOK_SECRET, raw), req.headers.get('x-hub-signature-256')));
            let body;
            try {
                body = JSON.parse(raw);
            } catch {
                throw new Problem(400, '잘못된 이벤트입니다.');
            }
            required(body && typeof body === 'object', 400);
            if (
                req.headers.get('x-github-event') === 'workflow_run' &&
                body.action === 'completed' &&
                body.repository?.full_name === repository &&
                body.workflow_run?.conclusion === 'success'
            ) {
                ctx.waitUntil(webhook(env, body.workflow_run));
            }
            return json({ ok: true });
        }
        if (!post && path === '/login') return redirect(login(env, headers));
        if (!post && path === '/callback') {
            const destination = await callback(req, env, headers);
            return html('로그인했습니다.', 200, destination);
        }
        const user = session(req, env);
        if (!user && path === '/metrics' && req.method === 'GET')
            return redirect(login(env, headers, true, new URL(req.url).searchParams.get('game')));
        if (!user && path === '/') return redirect(origin + '/login');
        required(user, 401, '관리자 로그인이 필요합니다.');
        if (path.startsWith('/api/')) {
            const reads = [
                '/api/session',
                '/api/metrics',
                '/api/storage',
                '/api/storage/projects',
                '/api/storage/history',
                '/api/storage/retention',
                '/api/storage/cleanups',
                '/api/projects',
                '/api/lifecycle-policies',
                '/api/initiatives',
                '/api/deployments',
                '/api/lifecycle-changes',
            ];
            const detail =
                /^\/api\/(?:projects\/[a-z0-9][a-z0-9_-]*(?:\/metrics|\/replays(?:\/[^/]+)?)?|lifecycle-changes\/[1-9]\d*)$/.test(
                    path,
                );
            required(reads.includes(path) || detail, 404, '등록되지 않은 API 경로입니다.');
            const allowed =
                path === '/api/session'
                    ? ['GET', 'DELETE']
                    : path === '/api/lifecycle-changes'
                      ? ['GET', 'POST']
                      : ['GET'];
            if (!allowed.includes(req.method)) {
                headers.set('allow', allowed.join(', '));
                throw new Problem(405, '허용되지 않은 요청 방식입니다.');
            }
            if (req.method === 'GET') {
                const token = await installation(env, false);
                await verifyAdmin(token, user);
                return json(await readResource(path, new URL(req.url).searchParams, token, user, env.METRICS));
            }
            required(req.headers.get('origin') === host && req.headers.get('x-bloom-admin') === '1');
            if (req.method === 'DELETE') {
                logout(headers);
                return new Response(null, { status: 204, headers });
            }
            required(
                req.headers.get('content-type')?.split(';')[0] === 'application/json',
                415,
                'JSON 요청이 필요합니다.',
            );
            const data = await req.text();
            required(data.length <= 65536, 413);
            let input;
            try {
                input = JSON.parse(data);
            } catch {
                throw new Problem(400, '잘못된 JSON 요청입니다.');
            }
            required(input && typeof input === 'object' && !Array.isArray(input), 400);
            const token = await installation(env, true);
            await verifyAdmin(token, user);
            const change = await submit(input, req.headers.get('Idempotency-Key'), token, user, env);
            headers.set('location', '/api/lifecycle-changes/' + change.id);
            return json(change, 202);
        }
        required(
            req.method === 'GET' &&
                (path === '/' ||
                    path === '/metrics' ||
                    path.startsWith('/assets/') ||
                    path === '/management/policy.mjs' ||
                    path === '/management/compliance.mjs'),
            404,
        );
        const response = await env.ASSETS.fetch(
            new URL(path === '/' ? '/index.html' : path === '/metrics' ? '/metrics.html' : path, host),
        );
        headers.set(
            'content-type',
            path.endsWith('.mjs')
                ? 'text/javascript;charset=utf-8'
                : response.headers.get('content-type') || 'application/octet-stream',
        );
        return new Response(response.body, { headers, status: response.status });
    } catch (e) {
        const status = e instanceof Problem ? e.status : 500;
        const msg = e instanceof Problem ? e.message : '요청이 완료되지 않았습니다. 잠시 후 다시 시도하세요.';
        if (path.startsWith('/api/') || path.startsWith('/webhooks/')) {
            headers.set('content-type', 'application/problem+json');
            const title =
                {
                    400: '잘못된 요청',
                    401: '로그인 필요',
                    403: '접근 거부',
                    404: '리소스 없음',
                    405: '메서드 오류',
                    409: '변경 충돌',
                    413: '본문 크기 초과',
                    415: '형식 오류',
                    502: '외부 서비스 오류',
                    503: '서비스 준비 중',
                }[status] ?? '서버 오류';
            return json({ type: 'about:blank', title, status, detail: msg, instance: path }, status);
        }
        return html(msg, status);
    }
}
export default {
    fetch: handle,
    scheduled(_event, env, ctx) {
        if (!ready(env)) return;
        if (_event.cron === '13 23 * * *') ctx.waitUntil(registerNewGames(env));
        else ctx.waitUntil(ensureHook(env).then(() => recover(env)));
    },
};
