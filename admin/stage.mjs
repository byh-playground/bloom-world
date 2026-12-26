import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
const here = new URL('./', import.meta.url);
const out = new URL('.site/', here);
await mkdir(new URL('management/', out), { recursive: true });
for (const path of ['index.html', 'metrics.html', 'assets', 'management/policy.mjs', 'management/compliance.mjs']) {
    await cp(new URL('../' + path, here), new URL(path, out), { recursive: true });
}
const html = await readFile(new URL('index.html', out), 'utf8');
if (!html.includes('dashboard.js')) throw Error('Missing dashboard');
await writeFile(new URL('.assetsignore', out), '*.map\n');

// Repository CI checks the dashboard without checking out game sources.
// Deployments must include all pinned simulation bundles.
if (!process.argv.includes('--check')) await import('../assets/takraw/build.mjs');
