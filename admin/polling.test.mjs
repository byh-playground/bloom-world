import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { watchChange } from '../assets/polling.js';

function fixture(t) {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const scope = new AbortController();
    const visibility = new EventTarget();
    const options = { startedAt: Date.now(), visibility, signal: scope.signal };
    const calls = [];
    return {
        options,
        calls,
        scope,
        async read() {
            calls.push(Date.now() - options.startedAt);
            return { status: 'pending' };
        },
        async tick(ms) {
            t.mock.timers.tick(ms);
            await setImmediate();
        },
        async hide(hidden) {
            visibility.hidden = hidden;
            visibility.dispatchEvent(new Event('visibilitychange'));
            await setImmediate();
        },
    };
}

test('10·15·20·30초 간격으로 조회하고 완료 뒤 중단한다', async (t) => {
    const f = fixture(t);
    const result = watchChange(async () => {
        const row = await f.read();
        return f.calls.length === 5 ? { status: 'merged' } : row;
    }, f.options);
    await f.tick(9999);
    assert.equal(f.calls.length, 0);
    for (const ms of [1, 15000, 20000, 30000, 30000]) await f.tick(ms);
    assert.equal((await result).status, 'merged');
    await f.tick(180000);
    assert.deepEqual(f.calls, [10000, 25000, 45000, 75000, 105000]);
});

test('숨김은 중지, 다시 표시하면 한 번 즉시 조회하고 겹치지 않는다', async (t) => {
    const f = fixture(t);
    let release;
    const result = watchChange(async () => {
        await f.read();
        return new Promise((resolve) => {
            release = resolve;
        });
    }, f.options);
    await f.hide(true);
    await f.tick(20000);
    assert.deepEqual(f.calls, []);
    await f.hide(false);
    await f.hide(true);
    await f.hide(false);
    await f.tick(30000);
    assert.deepEqual(f.calls, [20000]);
    release({ status: 'failed' });
    assert.equal((await result).status, 'failed');
});

test('3분 뒤 수동 확인은 한 번만 수행하고 이미 만료된 요청은 다시 시작하지 않는다', async (t) => {
    const f = fixture(t);
    const result = watchChange(f.read, f.options);
    await f.hide(true);
    await f.tick(180000);
    assert.equal(await result, null);
    await f.hide(false);
    assert.equal(await watchChange(f.read, { ...f.options, immediate: true }), null);
    assert.deepEqual(f.calls, []);
    assert.equal(await watchChange(f.read, { ...f.options, once: true }), null);
    await f.tick(180000);
    assert.deepEqual(f.calls, [180000]);
});

test('새로 연 창은 대기 중인 요청을 즉시 확인하고 화면 정리 뒤 재조회하지 않는다', async (t) => {
    const f = fixture(t);
    const result = watchChange(f.read, { ...f.options, immediate: true });
    await f.tick(0);
    f.scope.abort();
    await assert.rejects(result, { name: 'AbortError' });
    await f.tick(180000);
    assert.deepEqual(f.calls, [0]);
});
