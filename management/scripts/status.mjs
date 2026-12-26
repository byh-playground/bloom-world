import { label } from '../compliance.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { classify, managed, scope, select, validate } from '../policy.mjs';
import { inspectRepositories } from './github.mjs';

const readLocal = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/^\uFEFF/, '');
const { values } = parseArgs({
    options: {
        targets: { type: 'boolean' },
        live: { type: 'boolean' },
        expect: { type: 'string' },
        check: { type: 'boolean' },
        all: { type: 'boolean' },
        initiative: { type: 'string' },
        operation: { type: 'string' },
        repo: { type: 'string', multiple: true },
    },
});
if ((values.all || values.check) && Object.keys(values).length !== 1) {
    throw Error('--all과 --check는 각각 단독으로만 사용할 수 있습니다.');
}
if (!values.targets && (values.operation !== undefined || values.repo !== undefined)) {
    throw Error('--operation과 --repo는 --targets가 필요합니다.');
}
if (values.operation === 'report') throw Error('보고서는 --targets 없이 실행하세요.');

if (values.live && !values.targets) throw Error('--live는 --targets 전용입니다.');
if (values.expect !== undefined && !values.live) throw Error('--expect는 --live 전용입니다.');
const live = values.live ? await (await import('./live-policy.mjs')).livePolicy() : null;
if (live && values.expect !== undefined && values.expect !== live.sha) {
    throw Error('World main이 변경됐습니다. --expect 없이 다시 선정하고 작업 범위를 확인하세요.');
}
const read = live ? live.read : readLocal;
const policy = JSON.parse(read('policies.json'));
const catalog = validate(JSON.parse(read('projects.json')), policy);
const { organization } = catalog;
const config = JSON.parse(read('initiatives/index.json'));
const registry = new Map(catalog.projects.map((project) => [project.id, project]));
const named = (value) => typeof value === 'string' && value.trim() !== '';
const byId = new Map();
const { initiatives, checks, history } = config;
if (![initiatives, checks, history, config.followUps].every(Array.isArray)) throw Error('공통 과제 설정 오류');
for (const initiative of [...initiatives, ...checks]) {
    const { id, name, check, scope } = initiative;
    if (
        !named(id) ||
        byId.has(id) ||
        !named(name) ||
        (checks.includes(initiative) && (id !== check || !['relay', 'node26'].includes(check)))
    ) {
        throw Error('과제 ID, 이름 또는 검사 종류 오류: ' + id);
    }
    if (
        scope !== 'managed' &&
        (!Array.isArray(scope) ||
            !scope.length ||
            new Set(scope).size !== scope.length ||
            scope.some((repo) => !registry.has(repo)))
    ) {
        throw Error('과제 범위는 중복 없는 관리 저장소 목록 또는 managed여야 합니다: ' + id);
    }
    byId.set(id, initiative);
}
const completed = new Set(initiatives.map((item) => item.id));
for (const { id, name, completedOn, targets, evidence } of history) {
    if (
        !named(id) ||
        completed.has(id) ||
        !named(name) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(completedOn) ||
        new Date(completedOn).toISOString().slice(0, 10) !== completedOn ||
        !Array.isArray(targets) ||
        !targets.length ||
        !targets.every(named) ||
        new Set(targets).size !== targets.length ||
        !Array.isArray(evidence) ||
        !evidence.length ||
        !evidence.every((url) =>
            /^https:\/\/github\.com\/byh-playground\/[a-z0-9_-]+\/(pull|actions\/runs|commit)\/[a-f0-9]+$/.test(url),
        )
    )
        throw Error('완료 이력 오류: ' + id);
    completed.add(id);
}
const selected = byId.get(values.initiative);
if (values.initiative !== undefined && !selected) throw Error('알 수 없는 과제: ' + values.initiative);
const rules = selected ? checks.filter((rule) => rule === selected) : checks;
const targets = select(catalog, policy, {
    operation: values.targets ? (values.operation ?? 'update') : 'report',
    repos: values.repo,
}).filter((id) => !selected || scope(selected, registry.get(id)));
const followUps = (config.followUps ?? []).filter((item) => {
    if (!registry.has(item.repo)) throw Error('미등록 후속 작업 저장소: ' + item.repo);
    const initiative = byId.get(item.initiative);
    if (
        !initiative ||
        (initiative.scope !== 'managed' && !initiative.scope.includes(item.repo)) ||
        !named(item.summary) ||
        !named(item.next)
    ) {
        throw Error('후속 작업의 과제 범위와 설명을 확인하세요: ' + item.repo);
    }
    const url = new URL(item.url);
    const prefix = `/${organization}/${item.repo}/`;
    if (
        url.origin !== 'https://github.com' ||
        url.username ||
        url.password ||
        !url.pathname.startsWith(prefix) ||
        !/^(actions\/runs\/\d+|pull\/\d+|issues\/\d+|commit\/[a-f0-9]{7,40}|blob\/.+)(\/.*)?$/.test(
            url.pathname.slice(prefix.length),
        )
    ) {
        throw Error('해당 GitHub 저장소의 근거 링크가 필요합니다: ' + item.repo);
    }
    return (values.all || targets.includes(item.repo)) && (!selected || selected === initiative);
});

if (values.targets) {
    if (live) console.log(JSON.stringify({ sha: live.sha, operation: values.operation ?? 'update', targets }));
    else if (targets.length) console.log(targets.join('\n'));
} else if (values.check) {
    console.log(
        `설정 확인 완료 · 등록 ${registry.size}개 · 관리 ${targets.length}개 · 진행 ${initiatives.length}개 · 완료 ${history.length}개 · 상시 검사 ${checks.length}개 · 후속 ${followUps.length}건`,
    );
} else {
    const marker = '<script id="snapshot" type="application/json"></script>';
    const template = read('index.html');
    if (!template.includes(marker)) throw Error('index.html에 보고서 삽입 위치가 없습니다.');
    const { repos, warnings } = inspectRepositories(organization, targets, values.all);
    const rows = [...repos].map(([id, repo]) => {
        const entry = registry.get(id);
        return {
            id,
            title: entry?.title ?? id,
            group: entry ? classify(entry, policy) : '미등록',
            managed: !!entry && managed(entry),
            ...repo.summary,
            results: rules.map((task) => (entry && scope(task, entry) ? label(repo.checks[task.check]) : '범위 밖')),
        };
    });
    const columns = rules.map((item) => item.name);
    const report = {
        time: new Date().toISOString(),
        organization,
        columns,
        initiatives,
        history,
        checks: rules,
        followUps,
        rows,
        warnings,
    };
    const embedded = JSON.stringify(report).replaceAll('<', '\\u003c');
    const html = template
        .replace('href="../assets/bloom.svg"', 'href="../../assets/bloom.svg"')
        .replace(marker, () => `<script id="snapshot" type="application/json">${embedded}</script>`);
    writeFileSync(new URL('../reports/latest.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
    writeFileSync(new URL('../reports/latest.html', import.meta.url), html);
    console.table(
        rows.map((row) => ({
            분류: row.group,
            저장소: row.id,
            기본CI: row.note || row.ci,
            열린PR: row.prCount,
            ...Object.fromEntries(columns.map((key, i) => [key, row.results[i]])),
        })),
    );
    for (const warning of warnings) console.warn(warning);
    console.log(
        `관리 ${targets.length}개 · 기본 제외 ${rows.length - targets.length}개 · 후속 ${followUps.length}건 · management/reports/latest.html`,
    );
    if (rows.some((row) => row.managed && row.note === '조회 불가')) process.exitCode = 1;
}
