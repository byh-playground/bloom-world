import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { select } from '../policy.mjs';

const root = new URL('../', import.meta.url);
const policy = JSON.parse(readFileSync(new URL('policies.json', root)));
const projects = ['active', 'maintained', 'paused', 'unclassified', 'legacy'].map((lifecycle) => ({
    id: lifecycle,
    title: lifecycle,
    lifecycle,
    type: 'game',
    published: true,
    ...(lifecycle === 'legacy' ? { release: { sha: 'a'.repeat(40) } } : {}),
}));
projects.push({ id: 'infra', title: 'infra', type: 'infrastructure' });
const catalog = { organization: 'byh-playground', projects };

test('작업별 대상과 영향 범위의 교집합을 적용한다', () => {
    for (const operation of ['update', 'sdk', 'refactor', 'modules', 'regression']) {
        assert.deepEqual(select(catalog, policy, { operation }), ['active']);
        assert.deepEqual(select(catalog, policy, { operation, repos: projects.map((p) => p.id) }), [
            'active',
            'maintained',
        ]);
        assert.deepEqual(select(catalog, policy, { operation, repos: ['maintained', 'legacy'] }), ['maintained']);
    }
    assert.deepEqual(select(catalog, policy, { operation: 'feature', repos: ['maintained'] }), []);
    assert.deepEqual(select(catalog, policy, { operation: 'report' }), ['active', 'maintained', 'infra']);
    assert.throws(() => select(catalog, policy, { repos: ['unknown'] }));
    assert.throws(() => select(catalog, policy, { operation: 'other' }));
});

test('주간·일간·6시간과 비공개 제외 정책을 구분한다', () => {
    const targets = (operation, hour) => select(catalog, policy, { operation, hour });
    assert.deepEqual(targets('qa', 0), ['active', 'maintained']);
    assert.deepEqual(targets('qa', 24), ['active']);
    assert.deepEqual(targets('qa', 6), []);
    assert.deepEqual(targets('availability', 0), ['active', 'maintained', 'legacy']);
    assert.deepEqual(targets('availability', 24), ['active', 'maintained']);
    assert.deepEqual(targets('availability', 6), ['active']);
    assert.deepEqual(targets('availability', 1), []);
    const unpublished = {
        ...catalog,
        projects: projects.map((p) => (p.id === 'legacy' ? { ...p, published: false } : p)),
    };
    assert.deepEqual(select(unpublished, policy, { operation: 'availability' }), ['active', 'maintained']);
    assert.throws(() => targets('availability', 168));
});

test('CLI는 빈 목록일 때 GitHub에 접속하지 않고, 설정이 없거나 손상되면 중단한다', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'bloom-selector-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const folder of ['scripts', 'initiatives', 'reports']) mkdirSync(join(dir, folder));
    for (const file of ['scripts/status.mjs', 'scripts/github.mjs', 'compliance.mjs', 'policy.mjs', 'index.html', 'policies.json']) {
        copyFileSync(new URL(file, root), join(dir, file));
    }
    function write(file, data) {
        writeFileSync(join(dir, file), JSON.stringify(data));
    }
    write('projects.json', catalog);
    write('initiatives/index.json', {
        initiatives: [], history: [], checks: [{ id: 'relay', name: '릴레이', check: 'relay', scope: ['maintained', 'paused'] }],
        followUps: [
            {
                repo: 'paused',
                initiative: 'relay',
                summary: '보존',
                next: '확인',
                url: 'https://github.com/byh-playground/paused/pull/1',
            },
        ],
    });
    function run(...args) {
        const result = spawnSync(process.execPath, [join(dir, 'scripts/status.mjs'), ...args], {
            encoding: 'utf8',
            env: { PATH: dir, SystemRoot: process.env.SystemRoot },
            timeout: 15000,
        });
        assert.ifError(result.error);
        return result;
    }
    function output(...args) {
        const result = run(...args);
        assert.equal(result.status, 0, result.stderr);
        return result.stdout.trim();
    }
    assert.equal(output('--targets'), 'active');
    assert.equal(output('--targets', '--initiative', 'relay'), '');
    assert.equal(
        output('--targets', '--initiative', 'relay', '--operation', 'sdk', '--repo', 'maintained', '--repo', 'paused'),
        'maintained',
    );
    assert.equal(output('--targets', '--operation', 'qa', '--repo', 'paused'), '');
    assert.notEqual(run('--targets', '--all').status, 0);
    assert.notEqual(run('--operation', 'update').status, 0);
    assert.notEqual(run('--targets', '--operation', 'report').status, 0);
    assert.notEqual(run('--targets', '--initiative', 'missing').status, 0);
    write('projects.json', {
        ...catalog,
        projects: projects
            .filter((p) => ['maintained', 'paused'].includes(p.id))
            .map((p) => ({ ...p, lifecycle: 'paused' })),
    });
    output('--check');
    output();
    const report = JSON.parse(readFileSync(join(dir, 'reports/latest.json')));
    assert.deepEqual(report.rows, []);
    assert.deepEqual(report.followUps, []);
    assert.equal(JSON.parse(readFileSync(join(dir, 'initiatives/index.json'))).followUps.length, 1);
    write('policies.json', { ...policy, paused: { ...policy.paused, include: ['update'] } });
    assert.notEqual(run('--targets').status, 0);
    rmSync(join(dir, 'policies.json'));
    assert.notEqual(run('--targets').status, 0);
});

test('원격 설정은 한 커밋으로 고정하고 누락·선택기 불일치 시 중단한다', async () => {
    const { readRevision } = await import('./live-policy.mjs');
    const sha = 'b'.repeat(40);
    const base = 'https://raw.githubusercontent.com/byh-playground/bloom-world/' + sha + '/management/';
    const get = async (url, options) => {
        assert.equal(options.redirect, 'error');
        assert.equal(options.credentials, 'omit');
        assert.ok(url.startsWith(base));
        return new Response(readFileSync(new URL(url.slice(base.length), root)));
    };
    const snapshot = await readRevision(sha, get);
    assert.equal(snapshot.sha, sha);
    assert.equal(JSON.parse(snapshot.read('projects.json')).organization, 'byh-playground');
    assert.throws(() => snapshot.read('missing'));
    await assert.rejects(readRevision('main', get), /커밋/);
    await assert.rejects(
        readRevision(sha, async () => new Response('', { status: 503 })),
        /503/,
    );
    await assert.rejects(
        readRevision(sha, async () => new Response('incorrect')),
        /선택기/,
    );
});
