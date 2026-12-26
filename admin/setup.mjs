// One-time registration on the operator's computer. Never serve this file as a Worker endpoint.
import { createServer } from 'node:http';
import { createPrivateKey, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const organization = 'byh-playground';
const worker = 'https://bloom-world-admin.byh-playground.workers.dev';
const root = fileURLToPath(new URL('../', import.meta.url));
const nonce = () => randomBytes(32).toString('base64url');
const permissions = { contents: 'write', pull_requests: 'write', actions: 'read', checks: 'read' };

async function exchange(code) {
    const response = await fetch('https://api.github.com/app-manifests/' + code + '/conversions', {
        method: 'POST',
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'bloom-world-admin-setup' },
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
    });
    if (response.status !== 201) throw Error('GitHub registration failed');
    return response.json();
}

function secrets(app) {
    if (
        app.owner?.login !== organization ||
        !Number.isSafeInteger(app.id) ||
        typeof app.slug !== 'string' ||
        !/^[a-z0-9-]+$/.test(app.slug)
    )
        throw Error('Unexpected app');
    if (![app.client_id, app.client_secret, app.webhook_secret, app.pem].every((v) => typeof v === 'string' && v))
        throw Error('Incomplete credentials');
    const key = createPrivateKey(app.pem);
    if (key.asymmetricKeyType !== 'rsa') throw Error('Expected an RSA signing key');
    return {
        APP_ID: String(app.id),
        CLIENT_ID: app.client_id,
        CLIENT_SECRET: app.client_secret,
        APP_PRIVATE_KEY: key.export({ type: 'pkcs1', format: 'pem' }),
        WEBHOOK_SECRET: app.webhook_secret,
        SESSION_SECRET: nonce(),
    };
}

async function ready() {
    const response = await fetch(worker + '/health', { redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) return false;
    const data = await response.json();
    return data.ok === true && data.configured === false;
}

// Do not pass credentials to a shell, argv, a temporary file or logs.
async function upload(values) {
    if (!(await ready())) return false;
    const windows = process.platform === 'win32';
    const command = windows ? process.execPath : 'npx';
    const prefix = windows ? [join(dirname(command), 'node_modules/npm/bin/npx-cli.js')] : [];
    return new Promise((done) => {
        const child = spawn(
            command,
            [
                ...prefix,
                '--yes',
                'wrangler@4.171.0',
                'secret',
                'bulk',
                '--config',
                'admin/wrangler.jsonc',
                '--name',
                'bloom-world-admin',
            ],
            {
                cwd: root,
                stdio: ['pipe', 'ignore', 'ignore'],
                windowsHide: true,
                env: { ...process.env, WRANGLER_LOG: 'error', WRANGLER_SEND_METRICS: 'false' },
                timeout: 120000,
            },
        );
        child.once('error', () => done(false));
        child.once('close', (code) => done(code === 0));
        child.stdin.on('error', () => done(false));
        child.stdin.end(JSON.stringify(values) + '\n');
    });
}

function page(res, status, title, content) {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>BLOOM World 관리 앱 설치</title>
        <style>body{font:16px/1.65 system-ui;color:#252044;background:#f6f7fc;margin:10vh auto;padding:0 20px;max-width:620px}
        h1{font-size:25px}button{background:#6745d8;font:inherit;color:white;border:0;padding:12px 22px;border-radius:10px;cursor:pointer}</style>
        <main><b>BLOOM WORLD</b><h1>${title}</h1>${content}</main></html>`);
}

export async function startSetup(convert = exchange, publish = upload) {
    const start = '/start/' + nonce();
    const state = nonce();
    const cookie = 'bloom_setup_' + nonce().slice(0, 12) + '=' + nonce();
    let step = 'new';
    let values;
    let install;
    const server = createServer(async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        // Keep the same-origin retry POST verifiable without forwarding the registration code or state.
        res.setHeader('Referrer-Policy', 'origin');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader(
            'Content-Security-Policy',
            "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://github.com",
        );
        const deny = () =>
            page(res, 403, '등록 요청을 확인할 수 없습니다.', '처음 연 브라우저에서만 설치를 진행해 주세요.');
        if (req.headers.host !== host) return deny();
        const path = req.url.split('?')[0];
        const sameBrowser = (req.headers.cookie ?? '').split('; ').includes(cookie);
        if (req.method === 'GET' && path === start && (step === 'new' || (step === 'register' && sameBrowser))) {
            step = 'register';
            const manifest = {
                name: 'BLOOM World Admin ' + randomBytes(4).toString('hex'),
                url: 'https://byh-playground.github.io/bloom-world/',
                public: false,
                hook_attributes: { url: worker + '/webhooks/github', active: true },
                callback_urls: [worker + '/callback'],
                setup_url: worker + '/login',
                redirect_url: origin + '/callback',
                default_events: ['workflow_run'],
                default_permissions: permissions,
            };
            res.setHeader('Set-Cookie', cookie + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600');
            return page(
                res,
                200,
                'GitHub 관리 앱 등록',
                `
                <p>byh-playground 조직의 비공개 앱을 만듭니다. 코드를 읽고 변경 PR을 올리며 검사 결과를 확인합니다. 생성한 키는 이 컴퓨터에서 Cloudflare Worker로 전송됩니다.</p>
                <p>GitHub에서 <b>Create GitHub App</b>을 선택하세요. 설치 단계에서는 <b>Only select repositories</b>를 선택하고 <b>byh-playground/bloom-world</b> 하나만 지정하세요. 승인 후 관리 화면으로 연결됩니다.</p>
                <form method="post" action="https://github.com/organizations/${organization}/settings/apps/new?state=${state}">
                <input type="hidden" name="manifest" value="${JSON.stringify(manifest).replaceAll('"', '&quot;')}">
                <button>GitHub에서 앱 등록하기</button></form>`,
            );
        }
        if (!sameBrowser) return deny();
        if (req.method === 'GET' && path === '/callback' && step === 'register') {
            const params = new URLSearchParams(req.url.slice(path.length));
            const code = params.get('code');
            if (params.get('state') !== state || !code || !/^[a-zA-Z0-9_-]{1,256}$/.test(code)) return deny();
            step = 'converting';
            try {
                const app = await convert(code);
                values = secrets(app);
                install = 'https://github.com/apps/' + app.slug + '/installations/new';
            } catch {
                step = 'failed';
                return page(
                    res,
                    502,
                    '앱 등록 확인 실패',
                    'GitHub 조직 설정에서 앱의 생성 여부와 소유자를 확인해 주세요. Worker에 키를 전송하지 않았습니다.',
                );
            }
        } else if (req.method !== 'POST' || path !== '/retry' || req.headers.origin !== origin || step !== 'retry') {
            return deny();
        }
        step = 'sending';
        if (!(await publish(values).catch(() => false))) {
            step = 'retry';
            return page(
                res,
                502,
                'Worker 설정 전송 실패',
                '<p>이 창과 터미널을 유지하고 Wrangler 로그인과 Worker 배포 상태를 확인하세요. 같은 키를 다시 전송할 수 있습니다.</p><form method="post" action="/retry"><button>다시 전송</button></form>',
            );
        }
        step = 'complete';
        values = null;
        res.setHeader('Set-Cookie', cookie.split('=')[0] + '=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
        res.writeHead(303, { Location: install });
        res.end();
        server.close();
    });
    await new Promise((done, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', done);
    });
    const host = '127.0.0.1:' + server.address().port;
    const origin = 'http://' + host;
    const timeout = setTimeout(() => server.close(), 3600000);
    server.once('close', () => clearTimeout(timeout));
    return { server, url: origin + start };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    if (!(await ready().catch(() => false)))
        throw Error('Worker가 이미 설정되었거나 상태를 확인하지 못했습니다. 앱 등록을 시작하지 않습니다.');
    const setup = await startSetup();
    console.log('같은 컴퓨터의 브라우저에서 1시간 내에 여세요. 다른 사람에게 공유하지 마세요.');
    console.log(setup.url);
}
