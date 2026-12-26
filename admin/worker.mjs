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
    verifyAdmin,
    signature,
    safeEqual,
    repository,
} from './auth.mjs';
import { management, webhook, registerNewGames } from './changes.mjs';
const security = {
    'cache-control': 'private, no-store',
    'referrer-policy': 'same-origin',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'content-security-policy':
        "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; connect-src 'self' https://api.github.com https://byh-playground.github.io",
};
async function handle(req, env, ctx) {
    const { pathname: path, origin: host } = new URL(req.url);
    const headers = new Headers(security);
    const json = (v, status = 200) => Response.json(v, { headers, status });
    const redirect = (url) => {
        headers.set('location', url);
        return new Response(null, { status: 303, headers });
    };
    const html = (message, status, ok = false) => {
        headers.set('content-type', 'text/html;charset=UTF-8');
        return new Response(
            '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>BLOOM World</title>' +
                (ok ? '<meta http-equiv="refresh" content="0;url=/">' : '') +
                '<main><h1>BLOOM World</h1><p>' +
                message +
                '</p><a href="' +
                (ok ? '/' : home) +
                '">대시보드로 이동</a></main></html>',
            { headers, status },
        );
    };
    const post = req.method === 'POST';
    try {
        required(host === origin || ['localhost', '127.0.0.1'].includes(new URL(req.url).hostname));
        if (path === '/health') return json({ ok: true, configured: ready(env) });
        if (!ready(env))
            return path.startsWith('/api/')
                ? json({ error: 'GitHub App 설치를 완료하세요.' }, 503)
                : html('GitHub App 연결이 필요합니다.', 503);
        if (path === '/webhook' && post) {
            required(+req.headers.get('content-length') < 1500000, 413);
            const raw = await req.text();
            required(safeEqual('sha256=' + signature(env.WEBHOOK_SECRET, raw), req.headers.get('x-hub-signature-256')));
            const body = JSON.parse(raw);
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
            await callback(req, env, headers);
            return html('로그인했습니다.', 200, true);
        }
        const user = session(req, env);
        if (!user && path === '/') return redirect(origin + '/login');
        required(user, 401, '관리자 로그인이 필요합니다.');
        if (path.startsWith('/api/')) {
            const allowed = post ? ['apply', 'finalize', 'logout'] : ['state', 'history', 'status', 'releases'];
            const op = path.slice(5);
            required(allowed.includes(op) && (post || req.method === 'GET'), 405);
            let input = Object.fromEntries(new URL(req.url).searchParams);
            if (post) {
                required(
                    req.headers.get('origin') === host &&
                        req.headers.get('x-bloom-admin') === '1' &&
                        req.headers.get('content-type')?.split(';')[0] === 'application/json',
                );
                if (op === 'logout') {
                    logout(headers);
                    return json({ ok: true });
                }
                const data = await req.text();
                required(data.length <= 65536, 413);
                try {
                    input = JSON.parse(data);
                } catch {
                    throw new Problem(400, '잘못된 요청입니다.');
                }
                required(input && typeof input === 'object' && !Array.isArray(input), 400);
            }
            const token = await installation(env, post);
            await verifyAdmin(token, user);
            return json(await management(op, input, token, user, env));
        }
        required(
            req.method === 'GET' && (path === '/' || path.startsWith('/assets/') || path === '/management/policy.mjs'),
            404,
        );
        const response = await env.ASSETS.fetch(new URL(path === '/' ? '/index.html' : path, host));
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
        return path.startsWith('/api/') ? json({ error: msg }, status) : html(msg, status);
    }
}
export default {
    fetch: handle,
    scheduled(_event, env, ctx) {
        if (ready(env)) ctx.waitUntil(registerNewGames(env));
    },
};
