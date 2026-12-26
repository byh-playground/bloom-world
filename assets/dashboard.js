const $ = (id) => document.getElementById(id);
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
const tiles = new Map([
    ['bloom-reference', 'tasks'],
    ['bloom-gamekit', 'cube'],
]);
const localIcons = new Set(['bloom-soulmori', 'rally-frontier', 'pinmori', 'bloom-numori', 'bloom-takraw']);
function avatar(row) {
    if (localIcons.has(row.id)) {
        const img = node('img');
        img.src = './assets/projects/' + row.id + '.png';
        img.alt = '';
        return img;
    }
    const name = tiles.get(row.id) || 'folder';
    const el = node('span', 'tile ' + name);
    el.append(icon(name));
    return el;
}
let rows = [],
    observed = [],
    tasks = [],
    todos = [],
    active = '전체',
    order = 0,
    org;
let configFailed = false;
let portals = null,
    activity = new Map(),
    loading = false,
    orgError = false,
    registryError = false;
const descriptions = new Map([
    ['주력', '현재 개발의 중심인 프로젝트입니다.'],
    ['상시', '여러 게임이 함께 사용하는 공통 기반입니다.'],
    ['최근', '주력 프로젝트와 함께 유지보수합니다.'],
    ['관찰', '공통 업데이트 대상에서 제외됩니다.'],
]);
const community = 'https://byh-playground.github.io/bloom-community/';
const repoBase = () => 'https://github.com/' + org + '/';
const sortHeader = $('sort').parentNode;
const applies = (task, row) => row.group !== '관찰' && (task.scope === 'managed' || task.scope.includes(row.id));
const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });
const actionsFor = (row) => todos.filter((item) => item.repo === row.id);
function category(row) {
    const badge = node('span', 'group', row.group);
    badge.dataset.name = row.group;
    return badge;
}
function registration(row) {
    if (!portals) return node('span', '', loading ? '…' : '확인 불가');
    if (!portals.has(row.id) && tiles.has(row.id)) return node('span', '', '—');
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
    $('detail').showModal();
}
function todoSection(t) {
    const section = node('section');
    section.append(node('h3', '', t.summary), node('p', '', t.next));
    if (t.url.startsWith(repoBase() + t.repo + '/')) section.append(link('관련 기록', t.url));
    return section;
}
function openRow(row) {
    const tags = node('div', 'tags');
    tags.append(category(row), registration(row));
    const data = activity.get(row.id);
    const items = [
        tags,
        node('p', '', descriptions.get(row.group)),
        node('p', '', row.id + ' · 최근 푸시 ' + date(row)),
    ];
    const scope = tasks.filter((t) => applies(t, row));
    items.push(
        node('h3', '', '공통 과제'),
        node('p', '', scope.map((t) => t.name).join(' · ') || '기본 공통 업데이트 대상에서 제외됩니다.'),
    );
    items.push(...actionsFor(row).map(todoSection));
    if (data?.archived) items.push(node('p', '', 'GitHub에서 보관된 저장소입니다.'));
    const url = repoBase() + row.id;
    items.push(link('GitHub 저장소', url), link('열린 PR', url + '/pulls'), link('CI', url + '/actions'));
    if (data?.has_pages || portals?.has(row.id))
        items.push(link('공개 페이지', 'https://byh-playground.github.io/' + row.id + '/'));
    show(row.title, items, row);
}
function render() {
    const term = $('search').value.toLowerCase().trim();
    const source = active === '관찰' ? observed : rows;
    const visible = source.filter(
        (r) =>
            (active === '전체' || r.group === active) &&
            (r.title + ' ' + r.id + ' ' + (r.subtitle || '')).toLowerCase().includes(term),
    );
    if (order)
        visible.sort(
            (a, b) => order * (activity.get(a.id)?.pushed_at || '').localeCompare(activity.get(b.id)?.pushed_at || ''),
        );
    sortHeader.setAttribute('aria-sort', order === 1 ? 'ascending' : order === -1 ? 'descending' : 'none');
    $('sort').title = order === -1 ? '오래된 순으로 정렬' : order === 1 ? '기본 순서로 보기' : '최근 푸시 순으로 정렬';
    $('listTitle').textContent = active === '관찰' ? '관찰 프로젝트' : '관리 프로젝트';
    for (const button of $('filters').children)
        button.setAttribute('aria-pressed', String(active === button.textContent));
    $('rows').replaceChildren(
        ...visible.map((row) => {
            const tr = node('tr');
            const button = node('button', 'project');
            const label = node('span');
            label.append(node('b', '', row.title), node('small', '', row.subtitle || row.id));
            button.append(avatar(row), label);
            button.setAttribute('aria-haspopup', 'dialog');
            tr.onclick = () => openRow(row);
            for (const x of [button, category(row), registration(row), date(row), icon('right')]) {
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
          : orgError
            ? '공개 저장소를 확인할 수 없습니다.'
            : '해당 프로젝트가 없습니다.';
    $('summary').textContent =
        visible.length + '개 표시 · ' + (active === '관찰' ? '기본 관리 제외' : '관리 대상 ' + rows.length + '개');
    if (configFailed) return;
    $('notice').textContent =
        [
            orgError ? 'GitHub 최근 활동과 관찰 목록 조회 실패.' : '',
            registryError ? '커뮤니티 등록 정보 조회 실패.' : '',
        ]
            .filter(Boolean)
            .join(' ') + (orgError || registryError ? ' 새로고침으로 다시 시도하세요.' : '');
}
function select(name) {
    active = name;
    $('search').value = '';
    render();
}
function init(config, work) {
    org = config.organization;
    const names = config.groups.map((g) => g.name);
    rows = config.groups.flatMap((g) => Object.entries(g.repos).map(([id, title]) => ({ id, title, group: g.name })));
    tasks = work.initiatives;
    todos = work.followUps.filter((item) => rows.some((row) => row.id === item.repo));
    $('total').textContent = rows.length;
    $('workCount').textContent = tasks.length;
    $('badge').textContent = $('nextCount').textContent = todos.length;
    $('filters').replaceChildren(
        ...['전체', ...names, '관찰'].map((name) => {
            const b = node('button', '', name);
            b.title = descriptions.get(name) || '기본 관리 대상만 표시합니다.';
            b.onclick = () => select(name);
            return b;
        }),
    );
    $('todos').replaceChildren(
        ...todos.map((item) => {
            const row = rows.find((r) => r.id === item.repo);
            const text = node('span', 'todoText');
            text.append(
                node('small', '', row.title + ' · ' + tasks.find((task) => task.id === item.initiative).name),
                node('span', '', item.summary),
            );
            const button = node('button');
            button.setAttribute('aria-haspopup', 'dialog');
            button.append(avatar(row), text, icon('right'));
            button.onclick = () => show(row.title, [todoSection(item)], row);
            return button;
        }),
    );
    if (!todos.length) $('todos').textContent = '남은 후속 작업이 없습니다.';
    $('showManaged').onclick = () => {
        select('전체');
        $('projects').scrollIntoView({ block: 'nearest' });
        $('filters').firstElementChild.focus({ preventScroll: true });
    };
    $('showNext').onclick = () =>
        show('후속 작업', todos.length ? todos.map(todoSection) : [node('p', '', '남은 후속 작업이 없습니다.')]);
    $('showWork').onclick = () =>
        show(
            '공통 과제',
            tasks.map((task) => {
                const section = node('section');
                const affected = rows.filter((r) => applies(task, r));
                section.append(
                    node('h3', '', task.name + ' · ' + affected.length + '개'),
                    node('p', '', task.goal),
                    node('p', '', affected.map((r) => r.title).join(', ')),
                );
                return section;
            }),
        );
    $('search').oninput = render;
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
    render();
}
async function json(url) {
    const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(10000), credentials: 'omit' });
    if (!response.ok) throw Error('HTTP ' + response.status);
    return response.json();
}
async function loadActivity() {
    const found = new Map();
    for (let page = 1; ; page++) {
        const list = await json('https://api.github.com/orgs/' + org + '/repos?type=public&per_page=100&page=' + page);
        for (const repo of list) {
            if (!repo.private && repo.owner.login === org) found.set(repo.name, repo);
        }
        if (list.length < 100) break;
    }
    activity = found;
    const ids = new Set(rows.map((row) => row.id));
    observed = Array.from(found.keys())
        .filter((id) => !ids.has(id))
        .map((id) => ({ id, title: id, subtitle: found.get(id).description || org + '/' + id, group: '관찰' }));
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
async function refresh() {
    if (loading) return;
    $('refresh').disabled = loading = true;
    try {
        const [config, work] = await Promise.all([
            json('./management/projects.json'),
            json('./management/initiatives/index.json'),
        ]);
        init(config, work);
        configFailed = false;
        orgError = registryError = false;
        portals = null;
        activity = new Map();
        observed = [];
        render();
        await Promise.all([
            loadActivity()
                .catch(() => {
                    orgError = true;
                })
                .finally(render),
            loadPortals()
                .catch(() => {
                    registryError = true;
                })
                .finally(render),
        ]);
    } catch (error) {
        configFailed = true;
        $('notice').textContent = '관리 설정을 불러오지 못했습니다. 새로고침으로 다시 시도하세요.';
        if (!rows.length) $('empty').hidden = true;
        else $('notice').textContent += ' 이전 목록을 표시합니다.';
        console.error(error);
    } finally {
        $('refresh').disabled = loading = false;
        if (rows.length && !configFailed) render();
    }
}
$('refresh').onclick = refresh;
refresh();
