import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { timeline } from '../assets/timeline.js';

const packed = (...values) => ({ $bytes: Buffer.from(values).toString('base64') });
const sample = {
    players: ['one'],
    inputSize: 1,
    tickRate: 60,
    tick: 180,
    inputChanges: packed(0, 0, 13, 129, 1, 0, 25),
    commands: [{ tick: 60, playerId: 'one', payload: packed(2) }],
};
test('참가자 교체 구간과 긴 입력 간격, 명령의 시점을 보존한다', () => {
    const { events, seconds } = timeline({ segments: [sample, { ...sample, baseTick: 180 }] });
    assert.equal(seconds, 6);
    assert.deepEqual(
        events.map((e) => e.tick),
        [0, 60, 129, 180, 240, 309],
    );
    assert.equal(events[1].action, true);
    assert.equal(events[1].time, 1);
    assert.equal(events[2].data[0], 25);
    assert.equal(events[4].time, 4);
    assert.equal(timeline(sample).seconds, 3);
});
test('손상된 입력과 명령, 과도한 시뮬레이션 요청은 재생 전에 중단한다', () => {
    for (const patch of [
        { inputChanges: packed(128) },
        { inputChanges: packed(0, 0) },
        { tick: 1e10 },
        { tickRate: 0 },
        { players: ['one', 'two'] },
        { commands: [{ tick: 999, playerId: 'one', payload: packed(1) }] },
    ])
        assert.throws(() => timeline({ ...sample, ...patch }));
});

test('고정 GameKit 입력 판독기를 사용한다', () => {
    const source = readFileSync(new URL('../assets/vendor/replay-changes.js', import.meta.url), 'utf8').replaceAll(
        '\r\n',
        '\n',
    );
    assert.equal(
        createHash('sha256').update(source).digest('hex'),
        '07d3858f531fc0e8d0841b1c7896e534257462815d2703c3d82f152ce65b9c0f',
    );
});
