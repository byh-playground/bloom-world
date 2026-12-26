import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { inspectRepositories } from './github.mjs';

const read = (path) =>
    readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/^\uFEFF/, '');
const { values } = parseArgs({
    options: {
        targets: { type: 'boolean' },
        check: { type: 'boolean' },
        all: { type: 'boolean' },
        initiative: { type: 'string' },
    },
});
if (values.all && (values.targets || values.initiative !== undefined || values.check)) {
    throw Error('--all은 관찰 저장소까지 조회하는 단독 옵션입니다.');
}
if (values.check && (values.targets || values.initiative !== undefined)) {
    throw Error('--check는 설정만 검사하는 단독 옵션입니다.');
}

const { organization, groups } = JSON.parse(read('projects.json'));
const config = JSON.parse(read('initiatives/index.json'));
const registry = new Map();
const named = (value) => typeof value === 'string' && value.trim() !== '';
if (!/^[a-z0-9-]+$/.test(organization) || !named(organization) || !Array.isArray(groups)) {
    throw Error('조직과 관리 그룹을 확인하세요.');
}
for (const { name, repos } of groups) {
    if (
        !['주력', '상시', '최근'].includes(name) ||
        !repos ||
        typeof repos !== 'object' ||
        Array.isArray(repos)
    ) {
        throw Error(
            '관리 그룹은 주력·상시·최근 이름과 저장소 목록이 필요합니다. 관찰은 자동 분류합니다.',
        );
    }
    for (const [id, title] of Object.entries(repos)) {
        if (!/^[a-z0-9][a-z0-9._-]*$/.test(id) || !named(title))
            throw Error('잘못된 저장소: ' + id);
        if (registry.has(id)) throw Error('중복 저장소: ' + id);
        registry.set(id, { group: name, title });
    }
}
if (!registry.size) throw Error('관리 대상이 없습니다.');

function applies(scope, id) {
    return registry.has(id) && (scope === 'managed' || scope.includes(id));
}
const byId = new Map();
for (const initiative of config.initiatives) {
    const { id, name, check, scope } = initiative;
    if (!named(id) || byId.has(id) || !named(name) || !['relay', 'node26'].includes(check)) {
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
const selected = byId.get(values.initiative);
if (values.initiative !== undefined && !selected)
    throw Error('알 수 없는 과제: ' + values.initiative);
const initiatives = selected ? [selected] : config.initiatives;
const targets = [...registry.keys()].filter((id) => !selected || applies(selected.scope, id));
const followUps = (config.followUps ?? []).filter((item) => {
    if (!registry.has(item.repo)) return false;
    const initiative = byId.get(item.initiative);
    if (
        !initiative ||
        !applies(initiative.scope, item.repo) ||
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
    return !selected || selected === initiative;
});

if (values.targets) {
    console.log(targets.join('\n'));
} else if (values.check) {
    console.log(
        `설정 확인 완료 · 관리 ${targets.length}개 · 과제 ${initiatives.length}개 · 후속 ${followUps.length}건`,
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
            group: entry?.group ?? '관찰',
            managed: !!entry,
            ...repo.summary,
            results: initiatives.map(({ scope, check }) =>
                applies(scope, id) ? repo.checks[check] : '범위 밖',
            ),
        };
    });
    const columns = initiatives.map((item) => item.name);
    const report = {
        time: new Date().toISOString(),
        organization,
        columns,
        initiatives,
        followUps,
        rows,
        warnings,
    };
    const embedded = JSON.stringify(report).replaceAll('<', '\\u003c');
    const html = template.replace('href="../assets/bloom.svg"', 'href="../../assets/bloom.svg"').replace(
        marker,
        () => `<script id="snapshot" type="application/json">${embedded}</script>`,
    );
    writeFileSync(
        new URL('../reports/latest.json', import.meta.url),
        JSON.stringify(report, null, 2) + '\n',
    );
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
        `관리 ${targets.length}개 · 관찰 ${rows.length - targets.length}개 · 후속 ${followUps.length}건 · management/reports/latest.html`,
    );
    if (rows.some((row) => row.managed && row.note === '조회 불가')) process.exitCode = 1;
}
