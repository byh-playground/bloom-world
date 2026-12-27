import { api, adminMode } from './admin.js';

const $ = (id) => document.getElementById(id);
const game = $('game');
const audience = $('audience');
const days = $('days');
const day = $('day');
const periodNote = $('periodNote');
const recentNote = periodNote.textContent;
const archiveOption = new Option('일별 확정 통계', 'archive');
const archiveRanges = new Map();
const build = $('build');
const query = $('query');
const message = $('message');
const report = $('report');
const number = new Intl.NumberFormat('ko-KR');
const rate = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });
const dayMs = 86400000;
let activeRequest;
let data;
let chartDays = [];

function node(tag, text) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    return el;
}
function duration(ms) {
    if (ms == null) return '—';
    const sec = Math.round(ms / 1000);
    if (sec < 60) return sec + '초';
    return Math.floor(sec / 60) + '분 ' + (sec % 60) + '초';
}

function table(parent, headers, rows, empty = '기록이 없습니다.') {
    if (!rows.length) {
        parent.replaceChildren(node('p', empty));
        return;
    }
    const el = node('table');
    const heading = el.createTHead().insertRow();
    for (const title of headers) {
        const cell = node('th', title);
        cell.scope = 'col';
        heading.append(cell);
    }
    const body = el.createTBody();
    for (const values of rows) {
        const row = body.insertRow();
        for (const value of values) row.insertCell().textContent = value;
    }
    parent.replaceChildren(el);
}
function distribution(parent, key, values, label = (name) => name, filter = '') {
    const rows = Object.entries(values)
        .filter(([name]) => name.toLowerCase().includes(filter))
        .sort((a, b) => b[1] - a[1])
        .map(([name, count]) => [name === 'unknown' ? '미확인' : label(name), number.format(count)]);
    table(parent, [key, key === '이름' ? '횟수' : '세션'], rows, filter ? '검색 결과가 없습니다.' : '기록이 없습니다.');
}

function drawChart() {
    const key = $('measure').value;
    const format = key === 'avgPlayMs' ? duration : number.format;
    const values = chartDays.map((row) => row[key] ?? 0);
    const max = Math.max(...values);
    const container = $('chart');
    if (!max) {
        container.replaceChildren(node('p', '선택한 기간에 표시할 값이 없습니다.'));
        return;
    }
    const axis = node('div');
    axis.className = 'axis';
    axis.append(node('span', format(max)), node('span', format(0)));
    const plot = node('div');
    plot.className = 'plot';
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const width = 1000;
    svg.setAttribute('viewBox', '0 0 1000 168');
    svg.setAttribute('preserveAspectRatio', 'none');
    const step = width / values.length;
    const barWidth = Math.min(80, step * 0.73);
    const ticks = node('div');
    ticks.className = 'ticks';
    for (const [i, value] of values.entries()) {
        const rect = document.createElementNS(ns, 'rect');
        const height = (value / max) * 168;
        rect.setAttribute('x', (i + 0.5) * step - barWidth / 2);
        rect.setAttribute('y', 168 - height);
        rect.setAttribute('width', barWidth);
        rect.setAttribute('height', height);
        rect.setAttribute('rx', Math.min(barWidth / 4, 5));
        const title = document.createElementNS(ns, 'title');
        title.textContent = chartDays[i].day + ' · ' + format(value);
        rect.append(title);
        svg.append(rect);
    }
    const count = Math.min(values.length, 7);
    if (count === values.length) ticks.classList.add('aligned');
    for (let i = 0; i < count; i++) {
        const index = count === 1 ? 0 : Math.round((i * (values.length - 1)) / (count - 1));
        ticks.append(node('span', chartDays[index].day.slice(5).replace('-', '/')));
    }
    plot.append(svg, ticks);
    container.replaceChildren(axis, plot);
}

function renderEvents() {
    if (data)
        distribution(
            $('events'),
            '이름',
            data.daily.events[audience.value],
            undefined,
            $('search').value.trim().toLowerCase(),
        );
}

function render() {
    if (!data) return;
    const { stats, daily } = data;
    const group = audience.value;
    const totals = stats[group];
    const byDate = new Map(daily.daily.filter((row) => row.audience === group).map((row) => [row.day, row]));
    chartDays = Array.from({ length: stats.days }, (_, i) => {
        const day = date.format(stats.since + dayMs * i);
        // The service omits days without sessions. A missing mean has no denominator.
        return byDate.get(day) ?? { day, sessions: 0, lines: 0, newLines: 0, matches: 0 };
    });
    const span = stats.days === 1 ? chartDays[0].day : chartDays[0].day + ' – ' + chartDays.at(-1).day;
    $('range').textContent = span + ' KST · ' + (stats.build ?? '전체 버전');
    report.hidden = !totals.sessions;
    message.textContent = totals.sessions ? '' : '해당 기간과 조건에 기록된 세션이 없습니다.';
    if (!totals.sessions) return;
    $('summary').replaceChildren(
        ...[
            ['세션', number.format(totals.sessions)],
            ['평균 플레이 시간', duration(totals.avgPlayMs)],
            ['평균 체류 시간', duration(totals.avgWallMs)],
            ['접속 회선', number.format(totals.lines)],
            ['재방문 회선', number.format(totals.returningLines)],
            ['기록된 경기', number.format(totals.matches)],
        ].map(([title, value]) => {
            const item = node('div');
            item.append(node('dt', title), node('dd', value));
            return item;
        }),
    );
    drawChart();
    table(
        $('daysTable'),
        ['날짜', '세션', '회선', '신규 회선', '평균 플레이', '중앙값', '경기'],
        chartDays
            .toReversed()
            .map((r) => [
                r.day,
                number.format(r.sessions),
                number.format(r.lines),
                number.format(r.newLines),
                duration(r.avgPlayMs),
                duration(r.medianPlayMs),
                number.format(r.matches),
            ]),
    );
    table(
        $('modes'),
        ['모드', '시작', '완료', '완주율'],
        Object.entries(daily.completion[group]).map(([name, m]) => [
            name,
            number.format(m.starts),
            number.format(m.matches),
            m.rate == null ? '—' : rate.format(m.rate),
        ]),
    );
    renderEvents();
    const env = daily.contexts[group];
    $('contexts').replaceChildren(
        ...[
            ['국가', daily.countries[group]],
            ['언어', env.locale],
            ['화면 크기', env.viewport],
            ['주 입력', env.touch, (name) => (name === 'true' ? '터치' : name === 'false' ? '터치 외' : name)],
        ].map(([title, items, label]) => {
            const region = node('div');
            region.className = 'scroll';
            distribution(region, title, items, label);
            return region;
        }),
    );
}

const replayList = $('replayList');
const player = $('replayPlayer');
const download = $('download');
const more = $('more');
const replayMessage = $('replayMessage');
const recordedTime = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    dateStyle: 'medium',
    timeStyle: 'medium',
    hour12: false,
});
let listRequest;
let selection;
let unmount;

function clearSelection() {
    selection?.abort();
    unmount?.();
    unmount = null;
    download.hidden = true;
    download.onclick = null;
    $('replayName').textContent = '';
    replayList.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    player.replaceChildren(node('p', '목록에서 경기를 선택하면 해당 리플레이를 불러옵니다.'));
}

function clearReplays() {
    listRequest?.abort();
    clearSelection();
    $('replays').hidden = true;
    $('replayLayout').hidden = true;
    replayList.replaceChildren();
    replayList.parentElement.scrollTop = 0;
    $('replayCount').textContent = '';
    replayMessage.replaceChildren();
    more.hidden = true;
    more.onclick = null;
}

function downloadRecord(gameId, record) {
    const link = node('a');
    const blob = new Blob([JSON.stringify(record)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = [gameId, record.id].join('-').replace(/[^a-zA-Z0-9_-]/g, '_') + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function replayFailure(target, error, retry) {
    if (error.status === 401 || error.status === 403) return fail(error);
    const button = node('button', '다시 시도');
    button.onclick = retry;
    target.replaceChildren(node('span', error.status ? error.message : '리플레이를 불러오지 못했습니다.'), button);
}

async function openReplay(gameId, item, button) {
    clearSelection();
    selection = new AbortController();
    const { signal } = selection;
    button.setAttribute('aria-pressed', 'true');
    $('replayName').textContent = item.mode + ' · ' + recordedTime.format(item.recordedAt);
    player.replaceChildren(node('p', '경기 기록을 불러오는 중입니다.'));
    if (matchMedia('(max-width: 820px)').matches) $('replayPreview').scrollIntoView({ block: 'nearest' });
    try {
        const record = await api('projects/' + encodeURIComponent(gameId) + '/replays/' + encodeURIComponent(item.id), {
            signal,
        });
        if (signal.aborted) return;
        if (record.id !== item.id || record.build !== item.build || record.replay == null)
            throw Error('잘못된 경기 기록');
        download.onclick = () => downloadRecord(gameId, record);
        download.hidden = false;
        const { mountReplay } = await import('./replay.js');
        if (signal.aborted) return;
        player.replaceChildren();
        unmount = mountReplay(player, gameId, record);
    } catch (error) {
        if (!signal.aborted) replayFailure(player, error, () => openReplay(gameId, item, button));
    }
}

function replayChoice(gameId, item) {
    const button = node('button');
    button.setAttribute('aria-pressed', 'false');
    const bytes = item.bytes < 1024 ? number.format(item.bytes) + ' B' : (item.bytes / 1024).toFixed(1) + ' KiB';
    const details = node('span');
    details.append(node('strong', item.mode), node('span', bytes));
    button.append(
        details,
        node(
            'small',
            recordedTime.format(item.recordedAt) +
                ' · 기록 빌드 ' +
                item.build +
                (item.recordedEngine ? ' · ' + item.recordedEngine : ''),
        ),
    );
    button.onclick = () => openReplay(gameId, item, button);
    return button;
}

function loadReplays(gameId, params) {
    clearReplays();
    $('replays').hidden = false;
    listRequest = new AbortController();
    const { signal } = listRequest;
    const filter = new URLSearchParams(params);
    filter.set('audience', audience.value);
    async function nextPage(cursor) {
        more.hidden = true;
        replayMessage.textContent = '경기 목록을 불러오는 중입니다.';
        if (cursor) filter.set('cursor', cursor);
        try {
            const page = await api('projects/' + encodeURIComponent(gameId) + '/replays?' + filter, { signal });
            if (signal.aborted) return;
            const choices = page.items.map((item) => replayChoice(gameId, item));
            replayList.append(...choices);
            const count = replayList.childElementCount;
            $('replayLayout').hidden = !count;
            $('replayCount').textContent = count ? '최근 경기부터 ' + number.format(count) + '건 표시 · KST' : '';
            replayMessage.textContent = count ? '' : '이 조건에 저장된 리플레이가 없습니다.';
            if (cursor) choices[0]?.focus();
            more.hidden = !page.nextCursor;
            more.onclick = () => nextPage(page.nextCursor);
        } catch (error) {
            if (!signal.aborted) replayFailure(replayMessage, error, () => nextPage(cursor));
        }
    }
    nextPage();
}

function clearReport() {
    data = null;
    report.hidden = true;
    chartDays = [];
    $('range').textContent = '';
    $('search').value = '';
    for (const id of ['summary', 'chart', 'daysTable', 'modes', 'events', 'contexts']) $(id).replaceChildren();
}

function fail(error, retry) {
    clearReport();
    if (error.status === 401 || error.status === 403) {
        activeRequest?.abort();
        clearReplays();
        query.hidden = true;
        game.replaceChildren();
        const login = node('a', '관리자 로그인');
        login.href = adminMode ? location.href : 'https://bloom-world-admin.byh-playground.workers.dev/metrics';
        message.replaceChildren('게임 지표는 월드 관리자로 로그인한 뒤 조회할 수 있습니다.', login);
        return;
    }
    const button = node('button', '다시 시도');
    button.onclick = retry;
    message.replaceChildren(error.status ? error.message : '게임 지표를 불러오지 못했습니다.', button);
}

let appliedFilters;
function selectPeriod() {
    const range = archiveRanges.get(game.value);
    if (range) {
        if (!archiveOption.isConnected) days.append(archiveOption);
        day.min = range.firstDay;
        day.max = range.lastDay;
        day.value = range.lastDay;
    } else {
        if (days.value === archiveOption.value) days.value = '7';
        archiveOption.remove();
        day.value = '';
    }
}

async function load() {
    activeRequest?.abort();
    appliedFilters = null;
    const controller = new AbortController();
    activeRequest = controller;
    clearReport();
    const url = new URL(location.href);
    url.searchParams.set('game', game.value);
    history.replaceState(null, '', url);
    const archive = days.value === archiveOption.value;
    $('archiveDate').hidden = !archive;
    day.disabled = !archive;
    query.classList.toggle('archive', archive);
    periodNote.textContent = recentNote;
    if (archive) {
        clearReplays();
        periodNote.textContent =
            '조회 범위 · ' +
            (day.min === day.max ? day.min : day.min + ' ~ ' + day.max) +
            ' (KST). 하루씩 조회하며 집계 대상은 확정 당시 기준입니다. 재방문은 이틀 이상 접속해야 집계되어 하루 통계에서는 0입니다. 리플레이 본문은 제공되지 않습니다.';
        if (!day.reportValidity()) {
            message.textContent = '조회 범위 안의 날짜를 선택하세요.';
            $('submit').disabled = false;
            return;
        }
    } else if (archiveRanges.has(game.value)) {
        periodNote.textContent += ' 이전 기록을 보려면 기간에서 ‘일별 확정 통계’를 선택하세요.';
    }
    const params = new URLSearchParams(archive ? { day: day.value } : { days: days.value });
    if (build.value.trim()) params.set('build', build.value.trim());
    appliedFilters = params;
    if (!archive) loadReplays(game.value, params);
    $('submit').disabled = true;
    message.textContent = '게임 지표를 불러오는 중입니다.';
    try {
        const response = await api('projects/' + encodeURIComponent(game.value) + '/metrics?' + params, {
            signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        data = response;
        render();
    } catch (error) {
        if (controller.signal.aborted) return;
        if (archive && error.status === 404) {
            message.textContent = '선택한 날짜와 버전에 확정된 통계가 없습니다.';
        } else fail(error, load);
    } finally {
        if (activeRequest === controller) $('submit').disabled = false;
    }
}

async function init() {
    if (!adminMode) return fail({ status: 401 });
    message.textContent = '연결된 게임을 불러오는 중입니다.';
    try {
        const { projects } = await api('metrics');
        const requested = new URLSearchParams(location.search).get('game');
        const enabled = projects.filter((p) => p.enabled);
        for (const project of enabled) {
            if (project.firstDay && project.lastDay) archiveRanges.set(project.id, project);
        }
        if (!enabled.length) {
            message.textContent = '지표 수집 서버에 연결된 게임이 없습니다.';
            return;
        }
        game.replaceChildren(
            ...projects.map((project) => {
                const option = new Option(
                    project.title + ' · ' + (project.enabled ? project.group : '미연결'),
                    project.id,
                );
                option.disabled = !project.enabled;
                return option;
            }),
        );
        query.hidden = false;
        if (requested && !enabled.some((p) => p.id === requested)) {
            game.selectedIndex = -1;
            message.textContent = '해당 게임은 조회할 수 없습니다. 연결된 게임을 선택하세요.';
            return;
        }
        game.value = requested || enabled[0].id;
        selectPeriod();
        await load();
    } catch (error) {
        fail(error, init);
    }
}

query.onsubmit = (event) => {
    event.preventDefault();
    if (game.value) load();
};
game.onchange = () => {
    build.value = '';
    selectPeriod();
    load();
};
days.onchange = () => {
    if (game.value) load();
};
day.onchange = () => {
    if (game.value) load();
};
audience.onchange = () => {
    render();
    if (game.value && appliedFilters?.has('days')) loadReplays(game.value, appliedFilters);
};
window.addEventListener('pagehide', () => {
    activeRequest?.abort();
    clearReplays();
    clearReport();
});
$('measure').onchange = drawChart;
$('search').oninput = renderEvents;
window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
});
init();
