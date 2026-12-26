import { levels, plan } from '../management/policy.mjs';

export const adminMode =
    location.origin === 'https://bloom-world-admin.byh-playground.workers.dev' ||
    (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
        new URLSearchParams(location.search).get('admin') === '1');

export async function api(path, body) {
    const post = body !== undefined;
    const response = await fetch('/api/' + path, {
        method: post ? 'POST' : 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
        headers: post ? { 'Content-Type': 'application/json', 'X-Bloom-Admin': '1' } : {},
        body: post ? JSON.stringify(body) : undefined,
    });
    if (response.status === 204) return {};
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) {
        const error = Error(
            result?.error ||
                (response.status === 401 ? '관리자 로그인이 필요합니다.' : '관리 서버에 연결하지 못했습니다.'),
        );
        error.status = response.status;
        throw error;
    }
    return result;
}
export function createEditor({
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
}) {
    const { user, base, catalog, policy } = state;
    const rows = new Map(catalog.projects.map((p) => [p.id, p]));
    const selected = new Set();
    const draft = new Map();
    const status = $('status');
    const footer = $('draft');
    const bulk = $('bulk');
    const all = $('selectAll');
    let locked = false,
        disposed = false,
        pending = false;
    const beforeUnload = (e) => {
        if (!draft.size || pending) return;
        e.preventDefault();
        e.returnValue = true;
    };
    window.addEventListener('beforeunload', beforeUnload);
    const allowReload = () => !pending && (!draft.size || confirm('작성한 변경을 버리고 계속할까요?'));
    function notice(message, url) {
        status.replaceChildren(node('span', '', message));
        if (url && url.startsWith('https://github.com/byh-playground/bloom-world/'))
            status.append(link('GitHub에서 보기', url));
    }
    function issue(error) {
        notice(error.message || '처리하지 못했습니다.');
        if (error.status === 409) {
            locked = true;
            status.append(
                action('최신 상태 불러오기', () => {
                    if (allowReload()) refresh();
                }),
            );
        } else if ([401, 403].includes(error.status)) {
            locked = true;
            status.append(link('다시 로그인', '/login'));
        }
        if (locked) render();
        status.scrollIntoView({ block: 'nearest' });
    }
    function change(row, to) {
        if (locked || pending) return;
        if (row.lifecycle === to) draft.delete(row.id);
        else draft.set(row.id, to);
    }
    function choices(label, current, initial, handler) {
        const dropdown = node('select', 'changeLevel');
        dropdown.setAttribute('aria-label', label);
        dropdown.dataset.level = current;
        const options = levels.filter((l) => l !== 'unclassified' || initial === 'unclassified');
        if (!current) dropdown.append(new Option('일괄 변경', ''));
        for (const l of options) dropdown.append(new Option(stageName(l), l));
        dropdown.value = current;
        dropdown.disabled = locked || pending;
        dropdown.onchange = () => handler(dropdown.value);
        return dropdown;
    }
    function updateFooter() {
        footer.hidden = !draft.size || pending;
        document.body.classList.toggle('editing', !footer.hidden);
        const count = node('strong', '', draft.size + '개 변경');
        count.setAttribute('role', 'status');
        const reset = action('모두 취소', () => {
            draft.clear();
            selected.clear();
            render();
        });
        const review = action(
            '변경 검토',
            () => {
                const edits = Array.from(draft, ([id, lifecycle]) => ({ id, lifecycle }));
                const changes = plan(catalog, policy, edits);
                preview(changes, { base, edits });
            },
            'primary',
        );
        review.disabled = locked;
        footer.replaceChildren(count, reset, review);
    }
    function checkbox(row) {
        const input = node('input');
        input.type = 'checkbox';
        input.checked = selected.has(row.id);
        input.setAttribute('aria-label', row.title + ' 선택');
        input.disabled = locked || pending;
        input.onchange = () => {
            if (input.checked) selected.add(row.id);
            else selected.delete(row.id);
            updateSelection();
        };
        return input;
    }
    let visible = [];
    function updateSelection() {
        all.checked = !!visible.length && selected.size === visible.length;
        all.indeterminate = selected.size > 0 && !all.checked;
        bulk.hidden = !selected.size;
        if (!selected.size) {
            bulk.replaceChildren();
            return;
        }
        bulk.replaceChildren(
            node('strong', '', selected.size + '개 선택'),
            choices('선택한 게임 일괄 변경', '', '', (to) => {
                if (!to) return;
                for (const row of visible) if (selected.has(row.id)) change(row, to);
                selected.clear();
                render();
            }),
            action('선택 해제', () => {
                selected.clear();
                render();
            }),
        );
    }
    function toolbar(items) {
        visible = items;
        all.hidden = !items.length;
        all.disabled = locked || pending;
        all.onchange = () => {
            selected.clear();
            if (all.checked) for (const row of visible) selected.add(row.id);
            render();
            all.focus();
        };
        $('history').disabled = pending;
        $('refresh').disabled = pending || $('refresh').getAttribute('aria-busy') === 'true';
        updateSelection();
        updateFooter();
    }
    function dropdown(row) {
        const input = choices(row.title + ' 등급', draft.get(row.id) ?? row.lifecycle, row.lifecycle, (to) => {
            change(row, to);
            render();
            document.querySelector('select[data-repo="' + row.id + '"]')?.focus({ preventScroll: true });
        });
        input.dataset.repo = row.id;
        return input;
    }
    function preview(changes, body) {
        const items = [
            node('p', '', '등급만 변경합니다. 서버 운영과 커뮤니티 등록, GitHub 보관 상태는 그대로 유지됩니다.'),
        ];
        const pins = new Map();
        for (const { id, from, lifecycle } of changes) {
            const row = rows.get(id);
            const section = node('section'),
                tags = node('div', 'tags');
            tags.append(category(stageName(from), from), '→', category(stageName(lifecycle), lifecycle));
            section.append(node('h3', '', row.title), tags, node('p', '', policySummary(lifecycle, row.published)));
            if (!body.restore && lifecycle === 'legacy' && row.published) {
                const note = node('p', '', '공개 배포 확인 중…');
                pins.set(id, note);
                section.append(note);
            }
            if (['legacy', 'paused'].includes(from) && ['active', 'maintained'].includes(lifecycle))
                section.append(node('p', '', '개발 재개 전에 버전과 남은 과제를 확인하세요.'));
            items.push(section);
        }
        const apply = action(body.restore ? '이력 복원 적용' : '변경 적용', () => submit(body), 'primary');
        const controls = node('div', 'reviewControls');
        controls.append(
            action('돌아가기', () => $('detail').close()),
            apply,
        );
        if (pins.size) {
            const notice = node('p', '');
            notice.setAttribute('role', 'status');
            const retry = action('배포 다시 확인', checkRelease);
            items.push(notice, retry);
            async function checkRelease() {
                apply.disabled = true;
                retry.hidden = true;
                notice.textContent = '공개 배포 확인 중…';
                try {
                    const releases = await api('releases?ids=' + encodeURIComponent([...pins.keys()].join(',')));
                    if (disposed) return;
                    for (const [id, note] of pins) {
                        const sha = releases[id]?.sha;
                        if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('배포 커밋이 없습니다. 다시 확인하세요.');
                        note.textContent = '보존할 공개 배포 · ' + sha.slice(0, 7);
                    }
                    body.releases = releases;
                    notice.textContent = '적용할 때 같은 배포인지 다시 확인합니다.';
                    apply.disabled = false;
                } catch (error) {
                    for (const note of pins.values()) note.textContent = '';
                    notice.textContent = error.message;
                    retry.hidden = false;
                }
            }
            void checkRelease();
        }
        items.push(controls);
        show((body.restore ? '이력 복원' : '등급 변경') + ' · ' + changes.length + '개', items);
    }
    async function history() {
        $('history').disabled = true;
        try {
            const { entries } = await api('history');
            if (disposed) return;
            const sections = entries.map((entry) => {
                const section = node('section');
                const date = new Date(entry.at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
                section.append(
                    node('h3', '', entry.actor + ' · ' + entry.changes.length + '개'),
                    node('small', '', date + ' KST'),
                );
                const changes = [];
                let conflict = false;
                for (const change of entry.changes) {
                    const row = rows.get(change.id);
                    section.append(
                        node(
                            'p',
                            '',
                            (row?.title || change.id) +
                                ' · ' +
                                stageName(change.from) +
                                ' → ' +
                                stageName(change.lifecycle),
                        ),
                    );
                    if (!row || row.type !== 'game' || row.lifecycle !== change.lifecycle) conflict = true;
                    else changes.push({ id: row.id, from: row.lifecycle, lifecycle: change.from });
                }
                if (entry.url?.startsWith('https://github.com/byh-playground/bloom-world/'))
                    section.append(link('변경 기록', entry.url));
                if (conflict || !changes.length) section.append(node('p', '', '현재 등급과 달라 복원할 수 없습니다.'));
                else if (draft.size)
                    section.append(node('p', '', '작성 중인 변경을 적용하거나 취소한 뒤 복원할 수 있습니다.'));
                else if (!locked)
                    section.append(
                        action('변경 전으로 복원', () => preview(changes, { base, restore: entry.sha }), 'restore'),
                    );
                return section;
            });
            show('등급 변경 이력', sections.length ? sections : [node('p', '', '아직 변경 이력이 없습니다.')]);
        } catch (error) {
            if (!disposed) issue(error);
        } finally {
            if (!disposed) $('history').disabled = pending;
        }
    }

    async function poll(pr) {
        pending = true;
        render();
        notice('변경 요청 #' + pr.number + ' · 검증 중입니다.', pr.url);
        status.scrollIntoView({ block: 'nearest' });
        try {
            for (let attempt = 0; attempt < 45 && !disposed; attempt++) {
                const result = await api('finalize', { number: pr.number });
                if (disposed) return;
                if (result.state === 'merged') {
                    draft.clear();
                    selected.clear();
                    locked = true;
                    notice('변경을 적용했습니다. 공개 화면은 배포 후 갱신됩니다.', result.url || pr.url);
                    await refresh(true);
                    return;
                }
                if (result.state !== 'pending') {
                    locked = result.state === 'conflict';
                    notice(
                        result.message || (locked ? '다른 변경이 먼저 반영되었습니다.' : '변경을 적용하지 못했습니다.'),
                        result.url || pr.url,
                    );
                    if (locked)
                        status.append(
                            action('최신 상태 불러오기', () => {
                                if (allowReload()) refresh();
                            }),
                        );
                    return;
                }
                await new Promise((resolve) => setTimeout(resolve, 4000));
            }
            if (!disposed) resume(pr);
        } catch (error) {
            if (disposed) return;
            if ([401, 403, 409].includes(error.status)) issue(error);
            else resume(pr);
        } finally {
            pending = false;
            if (!disposed) render();
        }
    }
    function resume(pr) {
        locked = true;
        notice('검사가 끝났는지 확인하지 못했습니다.', pr.url);
        status.append(action('상태 다시 확인', () => poll(pr)));
    }
    async function submit(body) {
        if (pending || locked || disposed) return;
        pending = true;
        $('detail').close();
        render();
        notice('변경 요청을 만드는 중입니다.');
        status.scrollIntoView({ block: 'nearest' });
        try {
            const pr = await api('apply', body);
            if (!disposed) await poll(pr);
        } catch (error) {
            pending = false;
            if (!disposed) {
                issue(error);
                render();
            }
        }
    }
    async function logout() {
        if (!allowReload()) return;
        try {
            await api('logout', {});
            draft.clear();
            location.replace('https://byh-playground.github.io/bloom-world/');
        } catch (error) {
            issue(error);
        }
    }
    const historyButton = action('변경 이력', history);
    historyButton.id = 'history';
    const bar = $('adminBar');
    bar.hidden = false;
    bar.replaceChildren(
        node('strong', '', '관리 모드'),
        node('span', '', '@' + user.login),
        historyButton,
        action('로그아웃', logout),
    );
    document.body.classList.add('admin');
    return {
        toolbar,
        checkbox,
        dropdown,
        allowReload,
        changed: (id) => draft.has(id),
        clearSelection: () => selected.clear(),
        destroy() {
            disposed = true;
            window.removeEventListener('beforeunload', beforeUnload);
        },
    };
}
