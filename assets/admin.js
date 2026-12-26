import { watchChange } from './polling.js';
import { levels, plan } from '../management/policy.mjs';

export const adminMode =
    location.origin === 'https://bloom-world-admin.byh-playground.workers.dev' ||
    (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
        new URLSearchParams(location.search).get('admin') === '1');

export async function api(path, { method = 'GET', body, key, signal } = {}) {
    const timeout = AbortSignal.timeout(30000);
    const response = await fetch('/api/' + path, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: {
            ...(method !== 'GET' ? { 'X-Bloom-Admin': '1' } : {}),
            ...(body ? { 'Content-Type': 'application/json' } : {}),
            ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 204 && method === 'DELETE') return {};
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) {
        const error = Error(
            result?.detail ||
                result?.title ||
                (response.status === 401 ? '관리자 로그인이 필요합니다.' : '관리 서버에 연결하지 못했습니다.'),
        );
        error.status = response.status;
        throw error;
    }
    if (method === 'POST') {
        const location = response.headers.get('Location');
        if (
            response.status !== 202 ||
            !Number.isSafeInteger(result.id) ||
            result.id <= 0 ||
            !location ||
            new URL(location, response.url).href !== new URL('/api/lifecycle-changes/' + result.id, response.url).href
        ) {
            throw Error('변경 요청의 상태 주소를 확인하지 못했습니다.');
        }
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
                preview(changes, {
                    baseRevision: base,
                    changes: edits
                        .map(({ id, lifecycle }) => ({ projectId: id, lifecycle }))
                        .sort((a, b) => a.projectId.localeCompare(b.projectId)),
                });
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
            if (!body.restoreRevision && lifecycle === 'legacy' && row.published) {
                const note = node('p', '', '공개 배포 확인 중…');
                pins.set(id, note);
                section.append(note);
            }
            if (['legacy', 'paused'].includes(from) && ['active', 'maintained'].includes(lifecycle))
                section.append(node('p', '', '개발 재개 전에 버전과 남은 과제를 확인하세요.'));
            items.push(section);
        }
        const apply = action(body.restoreRevision ? '이력 복원 적용' : '변경 적용', () => submit(body), 'primary');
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
                    const { deployments } = await api(
                        'deployments?ids=' + encodeURIComponent([...pins.keys()].sort().join(',')),
                    );
                    if (disposed) return;
                    for (const [id, note] of pins) {
                        const sha = deployments[id]?.sha;
                        if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('배포 커밋이 없습니다. 다시 확인하세요.');
                        note.textContent = '보존할 공개 배포 · ' + sha.slice(0, 7);
                    }
                    body.deployments = Object.fromEntries([...pins.keys()].sort().map((id) => [id, deployments[id]]));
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
        show((body.restoreRevision ? '이력 복원' : '등급 변경') + ' · ' + changes.length + '개', items);
    }
    async function history() {
        $('history').disabled = true;
        try {
            const { entries } = await api('lifecycle-changes');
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
                    const row = rows.get(change.projectId);
                    section.append(
                        node(
                            'p',
                            '',
                            (row?.title || change.projectId) +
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
                        action(
                            '변경 전으로 복원',
                            () => preview(changes, { baseRevision: base, restoreRevision: entry.sha }),
                            'restore',
                        ),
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

    // Store only the accepted request number and a digest of an uncertain submission.
    // A reload never replays a write. An explicit retry reuses the original key.
    const storageKey = 'bloom-world-change:' + user.id;
    const scope = new AbortController();
    function stored() {
        try {
            return JSON.parse(sessionStorage.getItem(storageKey));
        } catch {
            return null;
        }
    }
    let saved = stored();
    function remember(value) {
        saved = value;
        try {
            if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
            else sessionStorage.removeItem(storageKey);
        } catch {
            // In restricted browser profiles the in-memory request still prevents duplicate clicks.
        }
    }
    async function keyFor(body) {
        const bytes = new TextEncoder().encode(JSON.stringify(body));
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join('.');
        if (saved?.digest !== digest) remember({ digest, key: crypto.randomUUID() });
        return saved.key;
    }
    function resume(pr) {
        locked = true;
        notice(
            '자동 조회를 멈췄습니다. 서버가 10분마다 누락된 웹훅을 확인합니다. 계속 대기 중이면 PR에서 관리 검사를 다시 실행하세요.',
            pr.url,
        );
        status.append(action('상태 다시 확인', () => monitor(pr, { once: true })));
    }
    async function monitor(pr, options = {}) {
        if (disposed || pending) return;
        pending = true;
        render();
        notice('변경 요청 #' + pr.id + ' · 검증 중입니다.', pr.url);
        status.scrollIntoView({ block: 'nearest' });
        try {
            const result = await watchChange(
                async (signal) => {
                    const data = await api('lifecycle-changes/' + pr.id, { signal });
                    if (
                        data.id !== pr.id ||
                        !['pending', 'failed', 'closed', 'conflict', 'merged'].includes(data.status)
                    )
                        throw Error('상태 응답을 확인하지 못했습니다.');
                    if (!disposed && data.status === 'pending' && data.message)
                        notice('변경 요청 #' + pr.id + ' · ' + data.message, data.url || pr.url);
                    return data;
                },
                { signal: scope.signal, startedAt: pr.startedAt, ...options },
            );
            if (disposed) return;
            if (!result) return resume(pr);
            remember(null);
            draft.clear();
            selected.clear();
            locked = true;
            if (result.status === 'merged') {
                notice('변경을 적용했습니다. 공개 화면은 배포 후 갱신됩니다.', result.url || pr.url);
                await refresh(true);
                return;
            }
            const messages = {
                conflict: '다른 변경이 먼저 반영되었습니다.',
                closed: '변경 요청이 종료되었습니다.',
                failed: '변경을 적용하지 못했습니다.',
            };
            notice(result.message || messages[result.status], result.url || pr.url);
            status.append(action('최신 상태 불러오기', () => refresh()));
        } catch (error) {
            if (disposed) return;
            if ([401, 403].includes(error.status)) issue(error);
            else if (error.status === 404) {
                remember(null);
                locked = true;
                notice(error.message, pr.url);
                status.append(action('최신 상태 불러오기', () => refresh()));
            } else resume(pr);
        } finally {
            pending = false;
            if (!disposed) render();
        }
    }
    async function submit(body) {
        if (pending || locked || disposed) return;
        pending = true;
        $('detail').close();
        render();
        notice('변경 요청을 만드는 중입니다.');
        status.scrollIntoView({ block: 'nearest' });
        try {
            const key = await keyFor(body);
            const result = await api('lifecycle-changes', { method: 'POST', body, key, signal: scope.signal });
            const pr = { id: result.id, url: result.url, startedAt: Date.now() };
            remember(pr);
            pending = false;
            if (!disposed) await monitor(pr, { immediate: result.status !== 'pending' });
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
            await api('session', { method: 'DELETE' });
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
    if (Number.isSafeInteger(saved?.id) && saved.id > 0 && Number.isFinite(saved.startedAt)) {
        queueMicrotask(() => monitor(saved, { immediate: true }));
    }
    return {
        toolbar,
        checkbox,
        dropdown,
        allowReload,
        changed: (id) => draft.has(id),
        clearSelection: () => selected.clear(),
        destroy() {
            disposed = true;
            scope.abort();
            window.removeEventListener('beforeunload', beforeUnload);
        },
    };
}
