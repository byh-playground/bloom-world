// The browser, CLI, Worker and scheduled jobs all use this decision function.
export const levels = ['active', 'maintained', 'paused', 'legacy', 'unclassified'];
const changes = ['update', 'feature', 'sdk', 'refactor', 'regression', 'modules'];
const known = [...changes, 'qa', 'availability', 'report'];
const hashValid = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
function check(ok, reason) {
    if (!ok) throw Error(reason);
}
export function validate(catalog, policy) {
    check(
        catalog?.organization === 'byh-playground' && Array.isArray(catalog.projects) && catalog.projects.length,
        'World 프로젝트 설정 오류',
    );
    check(policy && Object.keys(policy).length === levels.length, '운영 정책 누락');
    const labels = new Set();
    for (const level of levels) {
        const rule = policy[level];
        check(typeof rule?.label === 'string' && rule.label.trim() && !labels.has(rule.label), '잘못된 등급 ' + level);
        labels.add(rule.label);
        const lists = [rule.include, rule.impacted];
        check(lists.every(Array.isArray), '정책 목록 오류');
        const ops = lists.flat();
        check(
            ops.every((op) => changes.includes(op)) && ops.length === new Set(ops).size,
            '지원하지 않는 작업 또는 중복 정책',
        );
        check(
            [rule.qaHours, rule.availabilityHours].every((n) => [0, 6, 24, 168].includes(n)),
            '검사 주기 오류',
        );
        if (!['active', 'maintained'].includes(level)) {
            check(
                !ops.length && !rule.qaHours && (level === 'legacy' || !rule.availabilityHours),
                '제외 등급 자동화 금지',
            );
        }
        if (level === 'maintained')
            check(!rule.include.length && !ops.includes('feature'), '유지보수는 영향 범위 필요');
    }
    const ids = new Set();
    for (const p of catalog.projects) {
        check(
            /^[a-z0-9][a-z0-9_-]*$/.test(p.id) &&
                typeof p.id === 'string' &&
                !ids.has(p.id) &&
                typeof p.title === 'string' &&
                p.title.trim(),
            '저장소 이름 또는 중복 오류',
        );
        ids.add(p.id);
        if (p.type === 'infrastructure') {
            check(p.lifecycle === undefined, '기반 프로젝트는 게임 등급 변경 불가');
            continue;
        }
        check(
            p.type === 'game' && levels.includes(p.lifecycle) && typeof p.published === 'boolean',
            '게임 설정 오류 ' + p.id,
        );
        if (p.release !== undefined) check(hashValid(p.release?.sha), '잘못된 보존 커밋');
        if (p.reviewRequired !== undefined) check(typeof p.reviewRequired === 'boolean', '재개 점검 오류');
        if (p.lifecycle === 'legacy' && p.published) check(hashValid(p.release?.sha), '레거시 공개 배포 기록 누락');
    }
    return catalog;
}
export function classify(p, policy) {
    if (p.type === 'infrastructure') return '공통 기반';
    return policy[p.lifecycle].label;
}
export function managed(p) {
    return p.type === 'infrastructure' || ['active', 'maintained'].includes(p.lifecycle);
}
export function select(catalog, policy, { operation = 'update', repos = [], hour } = {}) {
    validate(catalog, policy);
    check(known.includes(operation), '알 수 없는 작업: ' + operation);
    check(Array.isArray(repos) && repos.every((id) => catalog.projects.some((p) => p.id === id)), '미등록 영향 대상');
    if (hour !== undefined)
        check(
            ['qa', 'availability'].includes(operation) && Number.isInteger(hour) && hour >= 0 && hour < 168,
            '잘못된 주간 슬롯',
        );
    return catalog.projects
        .filter((p) => {
            const impacted = repos.includes(p.id);
            if (repos.length && !impacted) return false;
            if (operation === 'report') return managed(p);
            if (p.type !== 'game') return false;
            const rule = policy[p.lifecycle];
            if (operation === 'qa' || operation === 'availability') {
                if (operation === 'availability' && !p.published) return false;
                const n = operation === 'qa' ? rule.qaHours : rule.availabilityHours;
                return n > 0 && (hour === undefined || hour % n === 0);
            }
            return rule.include.includes(operation) || (impacted && rule.impacted.includes(operation));
        })
        .map((p) => p.id);
}
export function scope(task, p) {
    return managed(p) && (task.scope === 'managed' || task.scope.includes(p.id));
}
export function plan(catalog, policy, edits, { restore = false } = {}) {
    validate(catalog, policy);
    check(Array.isArray(edits) && edits.length > 0 && edits.length <= catalog.projects.length, '변경 목록 오류');
    const seen = new Set();
    return edits.map((edit) => {
        const { id, lifecycle } = edit;
        const row = catalog.projects.find((p) => p.id === id);
        check(
            row?.type === 'game' && !seen.has(id) && levels.includes(lifecycle) && row.lifecycle !== lifecycle,
            '게임 변경 오류',
        );
        check(restore || lifecycle !== 'unclassified', '미분류 복원은 이력에서만 가능합니다.');
        seen.add(id);
        return { id, from: row.lifecycle, lifecycle };
    });
}
