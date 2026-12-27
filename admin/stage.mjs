import { cp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
const here = new URL('./', import.meta.url);
const out = new URL('.site/', here);
// Only staged assets are disposable. Do not republish removed modules on incremental deployments.
await rm(new URL('assets/', out), { recursive: true, force: true });
await mkdir(new URL('management/', out), { recursive: true });
for (const path of ['index.html', 'metrics.html', 'assets', 'management/policy.mjs', 'management/compliance.mjs']) {
    await cp(new URL('../' + path, here), new URL(path, out), { recursive: true });
}
const html = await readFile(new URL('index.html', out), 'utf8');
if (!html.includes('dashboard.js')) throw Error('Missing dashboard');
await writeFile(new URL('.assetsignore', out), '*.map\n');
