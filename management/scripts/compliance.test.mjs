import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { inspectPublic, inspectWorkflow, label } from '../compliance.mjs';

const read = (path) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)));
const policy = read('policies.json');
const catalog = read('projects.json');
const yaml = `jobs:
  ci:
    steps:
      - uses: actions/setup-node@v7
        with:
          node-version: '26'
          check-latest: true
  relay:
    uses: byh-playground/bloom-reference/.github/workflows/game-worker.yml@main
`;
const tree = (...texts) => ({ entries: texts.map((text, i) => ({ name: i + '.yml', object: { text } })) });

test('모든 직접 설정을 검사하고 다른 단계와 주석을 제외한다', () => {
    assert.equal(inspectWorkflow(tree(yaml)).node26.status, 'pass');
    for (const bad of [
        yaml.replace('26', '22'),
        yaml.replace('check-latest: true', 'check-latest: false'),
        yaml.replace('check-latest: true', 'cache: npm\n      - run: echo\n        check-latest: true'),
        yaml.replace('check-latest: true', '# check-latest: true'),
    ]) {
        const result = inspectWorkflow(tree(yaml, bad)).node26;
        assert.equal(result.status, 'violation');
        assert.match(result.detail, /1\.yml/);
    }
    assert.equal(inspectWorkflow(tree(yaml.replace('uses: byh', '# uses: byh'))).relay.status, 'violation');
    assert.equal(inspectWorkflow(tree()).node26.status, 'violation');
    assert.equal(label(inspectWorkflow(null).node26), '확인 불가');
    const partial = tree(yaml);
    partial.entries[0].object.isTruncated = true;
    assert.equal(inspectWorkflow(partial).relay.status, 'unknown');
});

test('완료 이력을 유지하며 위반, 복구, 한도 초과와 리비전 불일치를 구분한다', async () => {
    const work = read('initiatives/index.json');
    const before = structuredClone(work.history);
    const row = catalog.projects.find((r) => r.type === 'game');
    const subset = { ...catalog, projects: [{ ...row, lifecycle: 'active' }] };
    const checks = ['node26', 'relay'].map((id) => ({ id, check: id, scope: 'managed' }));
    let requests = 0;
    async function scan(text, response = text, exact = response) {
        const results = await inspectPublic(subset, policy, checks, async (url, options) => {
            requests++;
            assert.equal(options.credentials, 'omit');
            assert.equal(options.redirect, 'error');
            if (text === null) return new Response('', { status: 429 });
            if (url.includes('/git/blobs/')) return new Response(exact);
            if (url.includes('raw.githubusercontent.com')) return new Response(response);
            return Response.json([
                {
                    name: 'ci.yml',
                    type: 'file',
                    sha: createHash('sha1')
                        .update('blob ' + Buffer.byteLength(text) + '\0' + text)
                        .digest('hex'),
                    download_url:
                        'https://raw.githubusercontent.com/byh-playground/' + row.id + '/main/.github/workflows/ci.yml',
                },
            ]);
        });
        return results.map((r) => r.status);
    }
    assert.deepEqual(await scan(yaml), ['pass', 'pass']);
    assert.equal(requests, 2);
    assert.deepEqual(await scan(yaml.replace('26', '22')), ['violation', 'pass']);
    assert.deepEqual(await scan(yaml.replace('game-worker', 'other')), ['pass', 'violation']);
    assert.deepEqual(await scan(null), ['unknown', 'unknown']);
    assert.deepEqual(await scan(yaml, 'old', yaml), ['pass', 'pass']);
    assert.deepEqual(await scan(yaml, 'old'), ['unknown', 'unknown']);
    assert.deepEqual(await scan(yaml), ['pass', 'pass']);
    requests = 0;
    subset.projects[0].lifecycle = 'paused';
    assert.deepEqual(await scan(yaml), []);
    assert.equal(requests, 0);
    assert.deepEqual(work.history, before);
});
