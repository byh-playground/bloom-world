import { inspectPublic } from '../management/compliance.mjs';
import { classify, levels, scope, select, validate } from '../management/policy.mjs';
import { adminMode, api, createEditor } from './admin.js';

const $ = (id) => document.getElementById(id);
const world = 'https://byh-playground.github.io/bloom-world/';
const community = 'https://byh-playground.github.io/bloom-community/';
function openWikiSection() {
    if (/^#s(?:10|[1-9])$/.test(location.hash)) location.replace((adminMode ? world : './') + 'wiki/' + location.hash);
}
openWikiSection();
window.addEventListener('hashchange', openWikiSection);
function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
}
function icon(name) {
    const svg = document.querySelector('.icon').cloneNode(true);
    svg.firstElementChild.setAttribute('href', './assets/icons.svg#' + name);
    return svg;
}
function link(text, url) {
    const a = node('a', '', text);
    a.href = url;
    a.append(icon('arrow'));
    return a;
}
function action(text, run, style = 'subtle') {
    const b = node('button', style, text);
    b.onclick = run;
    return b;
}
const tiles = new Map([
    ['bloom-reference', 'tasks'],
    ['bloom-gamekit', 'cube'],
    ['bloom-world', 'book'],
    ['bloom-community', 'game'],
    ['bloom-publisher', 'code'],
]);
const localIcons = new Set([
    'bloom-soulmori',
    'rally-frontier',
    'pinmori',
    'bloom-numori',
    'bloom-takraw',
    'bloom-janggimori',
    'budmori-io',
    'squish-born',
    'yarn-mayhem',
    'bloom-bounko',
    'bloom-pickaxe',
    'bloom-duck-bowling',
]);
function avatar(row) {
    if (localIcons.has(row.id)) {
        const img = node('img');
        img.src = './assets/projects/' + row.id + '.png';
        img.alt = '';
        return img;
    }
    const name = tiles.get(row.id) || (row.type === 'game' ? 'game' : 'folder');
    const el = node('span', 'tile ' + name);
    el.append(icon(name));
    return el;
}
let state, editor;
let games = [],
    infra = [],
    observed = [],
    tasks = [],
    todos = [],
    kind = 'games',
    active = 'all',
    order = 0;
let portals = null,
    activity = new Map(),
    loading = false,
    orgError = false,
    registryError = false;
const repoBase = () => 'https://github.com/' + state.catalog.organization + '/';
const sortHeader = $('sort').parentNode;
const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });
const labels = { games: '게임', infrastructure: '공통 기반', observed: '기타 저장소' };
const names = {
    update: '공통 업데이트',
    feature: '신규 기능',
    sdk: 'SDK',
    refactor: '리팩터링',
    regression: '회귀검사',
    modules: '모듈 업데이트',
    qa: '정기 QA',
    availability: '공개 실행 확인',
};
function cadence(hours) {
    if (!hours) return '제외';
    return hours >= 168 ? '매주' : hours >= 24 ? '매일' : hours + '시간마다';
}
function policySummary(level, published = true) {
    const rule = state.policy[level];
    const text = [];
    if (rule.include.length) text.push(rule.include.map((op) => names[op]).join(' · ') + ' 대상');
    if (rule.impacted.length) text.push(rule.impacted.map((op) => names[op]).join(' · ') + '는 영향이 있을 때만 적용');
    if (!text.length) text.push('자동 업데이트 제외');
    text.push('정기 QA ' + cadence(rule.qaHours), '공개 실행 확인 ' + cadence(published ? rule.availabilityHours : 0));
    return text.join(' / ');
}
function stageName(level) {
    return state.policy[level].label;
}
function category(label, level) {
    const badge = node('span', 'group', label);
    badge.dataset.level = level;
    return badge;
}
function registration(row) {
    if (row.type === 'infrastructure') return node('span', '', '—');
    if (!portals) return node('span', '', loading ? '…' : '확인 불가');
    const on = portals.has(row.id);
    return node('span', 'status' + (on ? ' on' : ''), on ? '등록' : '미등록');
}
function date(row) {
    const value = activity.get(row.id)?.pushed_at;
    if (!value) return loading ? '…' : '—';
    return formatter.format(new Date(value)).replaceAll('-', '.');
}
function show(title, items, row) {
    const heading = node('h2', '', title);
    heading.id = 'modalTitle';
    const intro = node('div', 'intro');
    if (row) intro.append(avatar(row));
    intro.append(heading);
    $('content').replaceChildren(intro, ...items);
    if (!$('detail').open) $('detail').showModal();
    $('detail').scrollTop = 0;
    $('close').focus();
}
function todoSection(t) {
    const section = node('section');
    section.append(node('h3', '', t.summary), node('p', '', t.next));
    if (t.url.startsWith(repoBase() + t.repo + '/')) section.append(link('관련 기록', t.url));
    return section;
}

const projectTitle = (id) => state.catalog.projects.find((row) => row.id === id)?.title ?? id;
function showHistory() {
    const items = state.work.history
        .toSorted((a, b) => b.completedOn.localeCompare(a.completedOn))
        .map((entry) => {
            const section = node('section');
            section.append(
                node('h3', '', entry.name),
                node('p', '', entry.completedOn + ' 완료 · 당시 대상 ' + entry.targets.length + '개'),
                node('p', '', entry.targets.map(projectTitle).join(', ')),
            );
            for (const url of entry.evidence) {
                if (!url.startsWith(repoBase())) continue;
                const [repo, type, ...rest] = url.slice(repoBase().length).split('/');
                section.append(link(projectTitle(repo) + (type === 'pull' ? ' #' + rest[0] : ' 검증 기록'), url));
            }
            return section;
        });
    show('과제 완료 이력', items.length ? items : [node('p', '', '완료된 과제가 없습니다.')]);
}
const verdicts = { violation: '위반', unknown: '확인 불가', pass: '통과' };
function showChecks(results) {
    const sections = state.work.checks.map((rule) => {
        const section = node('section');
        const rows = results.filter((row) => row.check === rule.id);
        const passed = rows.filter((row) => row.status === 'pass');
        section.append(
            node(
                'h3',
                '',
                rule.name + (rows.length ? ' · ' + passed.length + '/' + rows.length + ' 통과' : ' · 대상 없음'),
            ),
            node('p', '', rule.goal),
        );
        for (const row of rows) {
            if (row.status === 'pass') continue;
            const line = node('p');
            line.append(
                node('strong', row.status, verdicts[row.status] + ' · ' + projectTitle(row.repo)),
                node('br'),
                row.detail,
            );
            section.append(line);
        }
        if (passed.length)
            section.append(node('p', '', '통과 · ' + passed.map((r) => projectTitle(r.repo)).join(', ')));
        return section;
    });
    show('상시 검사', sections.length ? sections : [node('p', '', '상시 검사 규칙이 없습니다.')]);
}
async function loadChecks({ catalog, policy, work }) {
    const summary = $('checkSummary');
    const panel = $('compliance');
    const button = $('showChecks');
    button.disabled = true;
    panel.classList.remove('hasViolation');
    summary.textContent = '확인 중…';
    let results;
    try {
        results = await inspectPublic(catalog, policy, work.checks);
    } catch {
        summary.textContent = '확인 불가 · 새로고침으로 다시 시도하세요.';
        return;
    }
    const failed = results.filter((r) => r.status === 'violation');
    const unknown = results.filter((r) => r.status === 'unknown');
    const passed = results.length - failed.length - unknown.length;
    summary.replaceChildren(
        node(
            'strong',
            results.length ? 'pass' : '',
            results.length ? '통과 ' + passed + '/' + results.length : '검사 대상 없음',
        ),
        node('strong', failed.length ? 'violation' : '', '위반 ' + failed.length),
        node('strong', unknown.length ? 'unknown' : '', '확인 불가 ' + unknown.length),
    );
    if (failed.length) {
        panel.classList.add('hasViolation');
        const first = failed[0];
        const rule = work.checks.find((item) => item.id === first.check);
        const more = failed.length > 1 ? ' 외 ' + (failed.length - 1) + '건' : '';
        summary.append(node('span', 'violation', projectTitle(first.repo) + ' · ' + rule.name + more));
    }
    button.onclick = () => showChecks(results);
    button.disabled = false;
}
function openRow(row) {
    const tags = node('div', 'tags');
    tags.append(category(row.group, row.lifecycle), registration(row));
    const data = activity.get(row.id);
    const items = [tags, node('p', '', row.id + ' · 최근 푸시 ' + date(row))];
    if (row.type === 'game') {
        items.push(node('h3', '', '현재 운영 정책'), node('p', '', policySummary(row.lifecycle, row.published)));
        if (row.reviewRequired) items.push(node('p', '', '재개 점검 필요 · 고정 버전과 이전 후속 작업을 확인하세요.'));
        if (row.lifecycle === 'legacy' && row.release?.sha)
            items.push(
                link(
                    '보존한 배포 커밋 ' + row.release.sha.slice(0, 7),
                    repoBase() + row.id + '/commit/' + row.release.sha,
                ),
            );
    }
    if (adminMode && row.type === 'game') items.push(link('게임 지표', '/metrics?game=' + encodeURIComponent(row.id)));
    const affected = tasks.filter((t) => scope(t, row));
    items.push(
        node('h3', '', '진행 중인 공통 과제'),
        node('p', '', affected.map((t) => t.name).join(' · ') || '현재 적용되는 과제가 없습니다.'),
    );
    items.push(...todos.filter((t) => t.repo === row.id).map(todoSection));
    if (data?.archived) items.push(node('p', '', 'GitHub에서 보관된 저장소입니다.'));
    const url = repoBase() + row.id;
    items.push(link('GitHub 저장소', url), link('열린 PR', url + '/pulls'), link('CI', url + '/actions'));
    if (row.published || data?.has_pages || portals?.has(row.id))
        items.push(link('공개 페이지', 'https://byh-playground.github.io/' + row.id + '/'));
    show(row.title, items, row);
}
function renderCoverage() {
    const items = ['update', 'sdk', 'qa', 'availability'].map((op) => {
        const ids = select(state.catalog, state.policy, { operation: op });
        const impacted = state.catalog.projects.filter(
            (row) => row.lifecycle && state.policy[row.lifecycle].impacted.includes(op),
        );
        const button = action(names[op], () => {
            const sections = [
                node(
                    'p',
                    '',
                    ids.length
                        ? games
                              .filter((row) => ids.includes(row.id))
                              .map((row) => row.title)
                              .join(' · ')
                        : '자동으로 포함되는 게임이 없습니다.',
                ),
            ];
            if (impacted.length)
                sections.push(
                    node('h3', '', '영향이 있을 때만 포함'),
                    node('p', '', impacted.map((row) => row.title).join(' · ')),
                );
            show(names[op], sections);
        });
        button.append(node('strong', '', ids.length + '개'), icon('right'));
        return button;
    });
    $('coverage').replaceChildren(
        ...items,
        node('p', '', '현재 적용된 등급 기준입니다. 유지보수 게임은 변경의 영향을 받을 때만 업데이트합니다.'),
    );
    $('showPolicy').onclick = () =>
        show(
            '등급별 자동 작업',
            levels.map((level) => {
                const section = node('section');
                section.append(category(stageName(level), level), node('p', '', policySummary(level)));
                return section;
            }),
        );
}
function render() {
    if (!state) return;
    const term = $('search').value.toLowerCase().trim();
    const source = kind === 'games' ? games : kind === 'infrastructure' ? infra : observed;
    const visible = source.filter(
        (r) =>
            (kind !== 'games' || active === 'all' || r.lifecycle === active) &&
            (r.title + ' ' + r.id + ' ' + (r.subtitle || '')).toLowerCase().includes(term),
    );
    if (order)
        visible.sort(
            (a, b) => order * (activity.get(a.id)?.pushed_at || '').localeCompare(activity.get(b.id)?.pushed_at || ''),
        );
    sortHeader.setAttribute('aria-sort', order === 1 ? 'ascending' : order === -1 ? 'descending' : 'none');
    $('sort').title = order === -1 ? '오래된 순으로 정렬' : order === 1 ? '기본 순서로 보기' : '최근 푸시 순으로 정렬';
    $('listTitle').textContent =
        kind === 'games' ? '게임 등급' : kind === 'infrastructure' ? '공통 기반' : '미등록 저장소';
    $('gamePolicies').hidden = kind !== 'games';
    for (const button of $('kinds').children) button.setAttribute('aria-pressed', String(kind === button.value));
    for (const button of $('filters').children) button.setAttribute('aria-pressed', String(active === button.value));
    const pending = games.filter((g) => g.lifecycle === 'unclassified').length;
    $('scopeNote').textContent =
        active === 'all'
            ? pending
                ? '미분류 ' + pending + '개는 자동 업데이트와 정기 게임 검사에서 제외됩니다.'
                : '등급 변경은 커뮤니티 등록과 서버 운영에 영향을 주지 않습니다.'
            : policySummary(active);
    editor?.toolbar(kind === 'games' ? visible : []);
    $('rows').replaceChildren(
        ...visible.map((row) => {
            const tr = node('tr');
            const button = action('', () => openRow(row), 'project');
            const label = node('span');
            label.append(node('b', '', row.title), node('small', '', row.subtitle || row.id));
            button.append(avatar(row), label);
            button.setAttribute('aria-haspopup', 'dialog');
            tr.onclick = (e) => {
                if (!e.target.closest('button,input,select,label,option')) openRow(row);
            };
            const name = node('td'),
                wrap = node('div', 'rowLabel');
            const editable = !!editor && row.type === 'game';
            if (editable) wrap.append(editor.checkbox(row));
            wrap.append(button);
            name.append(wrap);
            tr.append(name);
            const badge = editable ? editor.dropdown(row) : category(row.group, row.lifecycle);
            if (editable && editor.changed(row.id)) tr.classList.add('changed');
            for (const x of [badge, registration(row), date(row), icon('right')]) {
                const td = node('td');
                td.append(x);
                tr.append(td);
            }
            return tr;
        }),
    );
    $('empty').hidden = visible.length > 0;
    $('empty').textContent = loading
        ? '목록을 불러오는 중…'
        : term
          ? '검색 결과가 없습니다.'
          : orgError && kind === 'observed'
            ? '공개 저장소를 확인할 수 없습니다.'
            : '해당 프로젝트가 없습니다.';
    $('summary').textContent =
        visible.length + '개 표시 · ' + (kind === 'observed' ? '관리 제외' : labels[kind] + ' ' + source.length + '개');
    $('notice').textContent =
        [orgError ? 'GitHub 최근 활동 조회 실패.' : '', registryError ? '커뮤니티 등록 정보 조회 실패.' : '']
            .filter(Boolean)
            .join(' ') + (orgError || registryError ? ' 새로고침으로 다시 시도하세요.' : '');
}
function filter(type, level = 'all') {
    kind = type;
    active = level;
    $('search').value = '';
    editor?.clearSelection();
    render();
}
function init(data) {
    validate(data.catalog, data.policy);
    if (![data.work.initiatives, data.work.followUps, data.work.checks, data.work.history].every(Array.isArray))
        throw Error('공통 과제 설정을 확인하세요.');
    if (adminMode && (!data.user?.login || !/^[a-f0-9]{40}$/.test(data.base)))
        throw Error('관리 권한을 확인하지 못했습니다.');
    state = data;
    const rows = data.catalog.projects.map((row) => ({ ...row, group: classify(row, data.policy) }));
    games = rows.filter((row) => row.type === 'game');
    infra = rows.filter((row) => row.type === 'infrastructure');
    tasks = data.work.initiatives;
    const sources = [...tasks, ...data.work.checks];
    $('showHistory').disabled = false;
    $('showHistory').onclick = showHistory;
    $('historyCount').textContent = data.work.history.length;
    todos = data.work.followUps.filter((item) =>
        rows.some((row) => row.id === item.repo && sources.some((t) => t.id === item.initiative && scope(t, row))),
    );
    $('total').textContent = games.length;
    $('workCount').textContent = tasks.length;
    $('badge').textContent = $('nextCount').textContent = todos.length;
    $('kinds').replaceChildren(
        ...Object.entries(labels).map(([key, label]) => {
            const b = action(label, () => filter(key), '');
            b.value = key;
            return b;
        }),
    );
    $('filters').replaceChildren(
        ...['all', ...levels].map((level) => {
            const count = games.filter((r) => level === 'all' || r.lifecycle === level).length;
            const b = action(level === 'all' ? '전체' : stageName(level), () => filter('games', level), '');
            b.append(node('small', '', count));
            b.value = level;
            return b;
        }),
    );
    $('todos').replaceChildren(
        ...todos.map((item) => {
            const row = rows.find((r) => r.id === item.repo);
            const text = node('span', 'todoText');
            text.append(
                node('small', '', row.title + ' · ' + sources.find((task) => task.id === item.initiative).name),
                node('span', '', item.summary),
            );
            const button = action('', () => show(row.title, [todoSection(item)], row), '');
            button.setAttribute('aria-haspopup', 'dialog');
            button.append(avatar(row), text, icon('right'));
            return button;
        }),
    );
    if (!todos.length) $('todos').textContent = '남은 후속 작업이 없습니다.';
    $('showManaged').onclick = () => {
        filter('games');
        $('projects').scrollIntoView({ block: 'nearest' });
        $('filters').firstElementChild.focus({ preventScroll: true });
    };
    $('showNext').onclick = () =>
        show('후속 작업', todos.length ? todos.map(todoSection) : [node('p', '', '남은 후속 작업이 없습니다.')]);
    $('showWork').onclick = () =>
        show(
            '진행 중인 공통 과제',
            !tasks.length
                ? [node('p', '', '진행 중인 공통 과제가 없습니다.')]
                : tasks.map((task) => {
                      const section = node('section');
                      const affected = rows.filter((r) => scope(task, r));
                      section.append(
                          node('h3', '', task.name + ' · ' + affected.length + '개'),
                          node('p', '', task.goal),
                          node('p', '', affected.map((r) => r.title).join(', ') || '현재 적용 대상이 없습니다.'),
                      );
                      return section;
                  }),
        );
    if (adminMode) {
        editor?.destroy();
        editor = createEditor({
            $,
            action,
            node,
            show,
            link,
            render,
            category,
            stageName,
            policySummary,
            refresh,
            state,
        });
    }
    renderCoverage();
    render();
}
async function json(url) {
    const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(10000), credentials: 'omit' });
    if (!response.ok) throw Error('HTTP ' + response.status);
    return response.json();
}
async function loadActivity() {
    const found = new Map();
    const org = state.catalog.organization;
    for (let page = 1; ; page++) {
        const list = await json('https://api.github.com/orgs/' + org + '/repos?type=public&per_page=100&page=' + page);
        for (const repo of list) {
            if (!repo.private && repo.owner.login === org) found.set(repo.name, repo);
        }
        if (list.length < 100) break;
    }
    activity = found;
    const ids = new Set(state.catalog.projects.map((row) => row.id));
    observed = Array.from(found.keys())
        .filter((id) => !ids.has(id))
        .map((id) => ({ id, title: id, subtitle: found.get(id).description || org + '/' + id, group: '미등록' }));
}
async function loadPortals() {
    const map = await json(community + 'village/plaza.tmj');
    const sites = map.layers.find((layer) => layer.name === 'Games').objects.filter((o) => o.type === 'Game');
    const ids = new Set();
    for (const site of sites) {
        const root = site.properties.find((p) => p.name === 'root').value;
        if (!/^\/[\w-]+\/$/.test(root)) throw Error('Invalid community root');
        ids.add(root.slice(1, -1));
    }
    portals = ids;
}
async function loadPublic() {
    const [catalog, policy, work] = await Promise.all([
        json('./management/projects.json'),
        json('./management/policies.json'),
        json('./management/initiatives/index.json'),
    ]);
    return { catalog, policy, work };
}
async function loadAdmin() {
    const { revision, projects, organization, policy, initiatives, checks, history, followUps, user } = await api(
        'projects?include=policy,initiatives,session',
    );
    return {
        base: revision,
        catalog: { projects, organization },
        policy,
        work: { initiatives, checks, history, followUps },
        user,
    };
}
let refreshQueued = false;
let storage;
async function loadStorage() {
    if (!adminMode) return;
    try {
        const { createStorage } = await import('./storage.js');
        storage = createStorage({ $, action, api, icon, link, node, show });
        await storage.load();
    } catch {
        $('storageCard')?.remove();
        const unavailable = node('p', 'card', '저장소 화면을 불러오지 못했습니다. 페이지를 다시 열어 주세요.');
        unavailable.id = 'storageCard';
        $('status').before(unavailable);
    }
}
async function refresh(afterMerge = false) {
    if (loading) {
        if (afterMerge) refreshQueued = true;
        return;
    }
    let configFailed = false;
    storage?.destroy();
    $('storageCard')?.remove();
    $('refresh').disabled = loading = true;
    $('refresh').setAttribute('aria-busy', 'true');
    try {
        const data = adminMode ? await loadAdmin() : await loadPublic();
        orgError = registryError = false;
        portals = null;
        activity = new Map();
        observed = [];
        $('notice').textContent = '';
        if (!afterMerge) $('status').replaceChildren();
        init(data);
        await Promise.all([
            loadStorage(),
            loadChecks(data),
            loadActivity().catch(() => {
                orgError = true;
            }),
            loadPortals().catch(() => {
                registryError = true;
            }),
        ]);
    } catch (error) {
        configFailed = true;
        $('checkSummary').textContent = '확인 불가 · 관리 설정을 확인하세요.';
        $('showChecks').disabled = true;
        $('compliance').classList.remove('hasViolation');
        $('notice').textContent = adminMode
            ? error.message
            : '관리 설정을 불러오지 못했습니다. 새로고침으로 다시 시도하세요.';
        if (!state) $('empty').hidden = true;
        if (adminMode) $('notice').append(link('GitHub 로그인', '/login'));
    } finally {
        $('refresh').disabled = loading = false;
        $('refresh').removeAttribute('aria-busy');
        if (refreshQueued) {
            refreshQueued = false;
            void refresh(true);
        } else if (!configFailed) render();
    }
}
$('search').oninput = () => {
    editor?.clearSelection();
    render();
};
$('sort').onclick = () => {
    order = order === 0 ? -1 : order === -1 ? 1 : 0;
    render();
};
$('close').onclick = () => $('detail').close();
$('detail').onclick = (e) => {
    if (e.target !== $('detail')) return;
    const { left, right, top, bottom } = $('detail').getBoundingClientRect();
    if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) $('detail').close();
};
$('refresh').onclick = () => {
    if (!editor || editor.allowReload()) refresh();
};
if (adminMode) {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = './assets/storage.css';
    document.head.append(style);
    $('adminLink').textContent = '공개 화면';
    const metrics = node('a', 'adminLink', '게임 지표');
    metrics.href = '/metrics';
    $('adminLink').before(metrics);
    $('adminLink').closest('.actions').classList.add('withMetrics');
    $('adminLink').href = world;
}
refresh();
