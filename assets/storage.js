const states = { normal: '정상', warning: '용량 경고', cleanup: '정리 중', emergency: '본문 저장 중단' };
const reasons = {
    no_replays: '용량을 줄이기 위해 정리할 리플레이 본문이 없습니다.',
    no_progress: '본문을 지웠지만 실제 사용량이 줄지 않아 추가 정리를 멈췄습니다.',
    batch_limit: '이번 정리의 처리 한도에 도달했습니다. 다음 점검에서 계속합니다.',
    failed: '최근 자동 정리에 실패했습니다. 수집 서버의 실행 기록을 확인하세요.',
};
const tabs = { projects: '게임별 용량', history: '사용량 추이', retention: '보관 정책', cleanups: '정리 이력' };
const clock = new Intl.DateTimeFormat('ko-KR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    hour12: false,
    timeZone: 'Asia/Seoul',
});
const decimal = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });
const count = (value) => decimal.format(value) + '건';
const timestamp = (value) => (value == null ? '기록 없음' : clock.format(value));
const dayMs = 86400000;
function size(value) {
    if (!Number.isFinite(value)) return '미측정';
    const bytes = Math.abs(value);
    if (bytes === 0) return '0 MB';
    if (bytes < 1000) return decimal.format(bytes) + ' B';
    return bytes < 1000000 ? decimal.format(bytes / 1000) + ' kB' : decimal.format(bytes / 1000000) + ' MB';
}
function change(value) {
    if (!Number.isFinite(value)) return '표본 없음';
    return (value > 0 ? '+' : value < 0 ? '−' : '') + size(value);
}
function estimate(value, delta) {
    if (value === 0) return '기준 도달';
    return delta > 0 && Number.isFinite(value) ? '약 ' + decimal.format(value) + '일 후' : '예측 불가';
}
function elapsed(oldest, measured) {
    if (oldest == null || oldest > measured) return '—';
    const days = Math.floor((measured - oldest) / dayMs);
    return days === 0 ? '하루 미만' : decimal.format(days) + '일';
}
function cleanupReason(reason) {
    return reason === 'age' ? '기간 만료' : reason === 'capacity' ? '용량 확보' : '사유 미확인';
}

// Summary and detail requests are scoped to one authenticated dashboard load.
export function createStorage({ $, action, api, icon, link, node, show }) {
    const card = node('section', 'card');
    card.id = 'storageCard';
    card.setAttribute('aria-label', '저장소');
    $('status').before(card);
    const scope = new AbortController();
    const dialog = $('detail');
    let panelRequest;
    let summary;
    function grid(items, style = 'storageGrid') {
        const list = node('dl', style);
        for (const [label, value] of items) {
            const group = node('div');
            group.append(node('dt', '', label), node('dd', '', value));
            list.append(group);
        }
        return list;
    }
    function text(value) {
        return node('p', 'storageNote', value);
    }
    function showUsage() {
        const s = summary;
        const state = node('strong', 'storageState', states[s.status] ?? '상태 확인 필요');
        const heading = node('h2');
        heading.append(icon('cube'), '저장소', state);
        const amount = node('div', 'storageUsage');
        const gauge = node('progress');
        gauge.max = s.limitBytes;
        gauge.value = s.usedBytes;
        gauge.setAttribute('aria-label', 'D1 전체 사용량');
        const total = node('span');
        total.append(
            node('b', '', size(s.usedBytes)),
            ' / ' + size(s.limitBytes) + ' · ' + decimal.format((100 * s.usedBytes) / s.limitBytes) + '%',
        );
        amount.append(total, gauge);
        const info = node('div', 'storageInfo');
        info.append(
            node('span', '', '7일 순증감 ' + change(s.change7Bytes)),
            node('small', '', '측정 ' + timestamp(s.measuredAt) + ' KST'),
        );
        const open = action('저장소 관리', details);
        open.id = 'showStorage';
        open.setAttribute('aria-haspopup', 'dialog');
        open.append(icon('right'));
        card.dataset.status = s.status;
        card.replaceChildren(heading, amount, info, open);
        if (s.reason) card.append(text(reasons[s.reason] ?? '정리 상태를 확인하세요.'));
    }
    function errorView(target, error, retry) {
        if ([401, 403].includes(error.status)) {
            if ($('storageReport')) dialog.close();
            summary = null;
            card.removeAttribute('data-status');
            card.replaceChildren(text('저장소를 확인하려면 다시 로그인하세요.'), link('다시 로그인', '/login'));
            return;
        }
        target.replaceChildren(text('저장소 정보를 불러오지 못했습니다.'), action('다시 시도', retry));
    }
    async function load() {
        card.replaceChildren(text('저장소 사용량을 확인하고 있습니다.'));
        try {
            const result = await api('storage', { signal: scope.signal });
            if (scope.signal.aborted) return;
            if (!Number.isFinite(result.usedBytes) || !(result.limitBytes > 0)) throw Error('storage');
            summary = result;
            showUsage();
        } catch (error) {
            if (!scope.signal.aborted) errorView(card, error, load);
        }
    }
    function overview() {
        const s = summary;
        const top = node('div', 'storageOverview');
        const label = node('strong', '', s.database + ' · ' + states[s.status]);
        const note = text('측정 ' + timestamp(s.measuredAt) + ' KST · 최근 자동 점검 ' + timestamp(s.checkedAt));
        top.append(
            label,
            note,
            grid([
                ['D1 실사용량', size(s.usedBytes)],
                ['남은 용량', size(s.remainingBytes)],
                ['전체 한도', size(s.limitBytes)],
                ['공용 공간', size(s.sharedBytes)],
            ]),
            grid([
                ['7일 순증감', change(s.change7Bytes)],
                ['30일 순증감', change(s.change30Bytes)],
                ['자동 정리 예상', estimate(s.daysToCleanup, s.change7Bytes)],
                ['한도 도달 예상', estimate(s.daysToLimit, s.change7Bytes)],
            ]),
            text(
                '도달 시점은 최근 7일의 순증가가 계속될 때의 예상입니다. 표본이 없거나 사용량이 늘지 않으면 예측하지 않습니다.',
            ),
        );
        if (s.paused || s.skipped)
            top.append(
                text(
                    (s.paused ? '새 리플레이 본문 저장을 중단했습니다. ' : '') +
                        '저장 중단으로 건너뛴 본문은 총 ' +
                        count(s.skipped) +
                        '입니다.',
                ),
            );
        if (s.reason) top.append(text(reasons[s.reason] ?? '최근 정리 상태를 확인하세요.'));
        const last = s.lastCleanup;
        top.append(
            text(
                last
                    ? '최근 정리 · ' +
                          timestamp(last.cleanedAt) +
                          ' KST · ' +
                          cleanupReason(last.reason) +
                          ' · ' +
                          count(last.removedCount) +
                          ' 삭제 · 실제 확보 ' +
                          size(last.freedBytes)
                    : '최근 정리 기록이 없습니다.',
            ),
        );
        return top;
    }
    function projectDetails({ projects }) {
        const s = summary;
        const area = node('div');
        area.append(
            grid([
                ['세션', size(s.sessionBytes)],
                ['이벤트', size(s.eventBytes)],
                ['경기 정보', size(s.matchBytes)],
                ['리플레이 본문', size(s.replayBytes) + ' · ' + count(s.replayCount)],
            ]),
            text(
                '게임별 용량은 저장된 값의 논리 크기입니다. D1 전체 사용량에는 인덱스 등 공용 공간도 포함됩니다. 게임을 선택하면 항목별 용량과 보관 상태를 볼 수 있습니다.',
            ),
        );
        if (!projects.length) area.append(text('게임별 사용 기록이 없습니다.'));
        for (const row of projects) {
            const group = node('details', 'storageProject');
            const title = node('summary');
            title.append(
                node('strong', '', row.title || row.id),
                node('b', '', size(row.logicalBytes)),
                node('span', '', '7일 ' + change(row.change7Bytes)),
                node('span', '', '30일 ' + change(row.change30Bytes)),
            );
            const share = s.replayBytes > 0 ? decimal.format((100 * row.replayBytes) / s.replayBytes) + '%' : '—';
            group.append(
                title,
                grid([
                    ['세션', size(row.sessionBytes)],
                    ['이벤트', size(row.eventBytes)],
                    ['경기 정보', size(row.matchBytes)],
                    ['리플레이 본문', size(row.replayBytes)],
                    ['리플레이 수', count(row.replayCount)],
                    ['한 건당 평균', row.replayCount ? size(row.replayBytes / row.replayCount) : '—'],
                    ['전체 본문 중 비중', share],
                    ['최장 보관 기간', elapsed(row.oldestAt, s.measuredAt)],
                ]),
            );
            area.append(group);
        }
        return area;
    }
    function trend({ history }) {
        if (!history.length) return text('아직 기록된 일별 표본이 없습니다.');
        const area = node('div');
        const first = history[0].day;
        const last = history.at(-1).day;
        const dayIndex = (day) => (Date.parse(day) - Date.parse(first)) / dayMs;
        const extent = dayIndex(last) + 1;
        const top = Math.max(1000000, Math.ceil(Math.max(...history.map((row) => row.usedBytes)) / 1000000) * 1000000);
        const ns = 'http://www.w3.org/2000/svg';
        const chart = document.createElementNS(ns, 'svg');
        chart.setAttribute('viewBox', '0 0 900 132');
        chart.setAttribute('preserveAspectRatio', 'none');
        chart.setAttribute('aria-hidden', 'true');
        chart.classList.add('storageTrend');
        const step = 900 / extent;
        const width = Math.min(70, step * 0.8);
        for (const row of history) {
            const bar = document.createElementNS(ns, 'rect');
            const height = (132 * row.usedBytes) / top;
            bar.setAttribute('x', (dayIndex(row.day) + 0.5) * step - width / 2);
            bar.setAttribute('y', 132 - height);
            bar.setAttribute('height', height);
            bar.setAttribute('width', width);
            const title = document.createElementNS(ns, 'title');
            title.textContent = row.day + ' · ' + size(row.usedBytes);
            bar.append(title);
            chart.append(bar);
        }
        area.append(
            text('D1 실사용량 · ' + first + (first === last ? '' : ' ~ ' + last) + ' KST · 세로축 0 ~ ' + size(top)),
            chart,
            text('표본이 없는 날짜는 비워 둡니다.'),
        );
        const list = node('div', 'storageRows');
        for (const item of history.toReversed()) {
            const group = node('div', 'storageRow');
            group.append(
                node('strong', '', item.day),
                node('span', '', '전체 ' + size(item.usedBytes)),
                node('span', '', '본문 ' + size(item.replayBytes)),
                node('span', '', count(item.replayCount)),
            );
            list.append(group);
        }
        area.append(list);
        return area;
    }
    function retention(p) {
        const area = node('div');
        area.append(
            grid([
                ['용량 경고', size(p.warningBytes)],
                ['본문 정리 시작', size(p.cleanupBytes)],
                ['신규 본문 저장 중단', size(p.emergencyBytes)],
                ['정리 종료 및 저장 재개', size(p.targetBytes) + ' 이하'],
            ]),
            text(
                '수신 시각부터 최대 ' +
                    p.retentionDays +
                    '일 보관하며 ' +
                    p.intervalMinutes +
                    '분마다 점검합니다. 1 MB는 1,000,000바이트입니다.',
            ),
            text(
                '만료된 본문부터 정리합니다. 정리 기준에 도달하면 게임에 관계없이 수신 시각이 가장 이른 본문부터 지우므로 보관 기간이 짧아질 수 있습니다.',
            ),
            text(
                '각 묶음을 지운 뒤 실제 사용량을 다시 확인합니다. 목표에 도달할 때까지 정리와 저장 중단 상태를 유지합니다. 경기 ID와 결과, 점수, 일반 통계는 보존합니다.',
            ),
        );
        return area;
    }
    function cleanups({ cleanups }) {
        if (!cleanups.length) return text('정리 기록이 없습니다.');
        const area = node('div');
        area.append(
            text(
                '최근 정리부터 표시합니다. 실제 확보 용량은 정리 전후의 D1 사용량 차이입니다. 정리 후 값이 없으면 미측정으로 표시합니다.',
            ),
        );
        for (const row of cleanups) {
            const group = node('div', 'storageCleanup');
            group.append(
                node(
                    'strong',
                    '',
                    timestamp(row.cleanedAt) +
                        ' KST · ' +
                        cleanupReason(row.reason) +
                        ' · ' +
                        count(row.removedCount) +
                        ' 삭제',
                ),
                grid([
                    ['삭제한 본문', size(row.removedBytes)],
                    ['정리 전', size(row.beforeBytes)],
                    ['정리 후', size(row.afterBytes)],
                    ['실제 확보', size(row.freedBytes)],
                ]),
            );
            area.append(group);
        }
        return area;
    }
    function details() {
        const root = node('div');
        root.id = 'storageReport';
        const switches = node('div', 'storageTabs');
        switches.setAttribute('role', 'group');
        switches.setAttribute('aria-label', '저장소 상세 항목');
        const body = node('div', 'storagePanel');
        body.setAttribute('aria-live', 'polite');
        const views = { projects: projectDetails, history: trend, retention, cleanups };
        const pages = new Map();
        async function open(key) {
            panelRequest?.abort();
            for (const button of switches.children)
                button.setAttribute('aria-pressed', String(button.dataset.key === key));
            if (pages.has(key)) {
                body.replaceChildren(pages.get(key));
                return;
            }
            panelRequest = new AbortController();
            const { signal } = panelRequest;
            body.replaceChildren(text('불러오는 중입니다.'));
            try {
                const data = await api('storage/' + key, { signal });
                if (signal.aborted) return;
                const view = views[key](data);
                pages.set(key, view);
                body.replaceChildren(view);
            } catch (error) {
                if (!signal.aborted) errorView(body, error, () => open(key));
            }
        }
        for (const [key, name] of Object.entries(tabs)) {
            const button = action(name, () => open(key), '');
            button.dataset.key = key;
            switches.append(button);
        }
        root.append(overview(), switches, body);
        show('저장소 관리', [root]);
        dialog.addEventListener(
            'close',
            () => {
                panelRequest?.abort();
                root.remove();
            },
            { once: true, signal: scope.signal },
        );
        void open('projects');
    }
    function destroy() {
        scope.abort();
        panelRequest?.abort();
        if ($('storageReport')) {
            dialog.close();
            $('storageReport').remove();
        }
        card.remove();
    }
    return { load, destroy };
}
