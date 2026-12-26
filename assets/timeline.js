import { replayChanges } from './vendor/replay-changes.js';

function bytes(value) {
    if (value instanceof Uint8Array) return value;
    if (typeof value?.$bytes !== 'string') throw Error('저장된 바이트를 읽을 수 없습니다.');
    return Uint8Array.from(atob(value.$bytes), (c) => c.charCodeAt(0));
}
function check(ok) {
    if (!ok) throw Error('기록 범위 또는 형식을 확인할 수 없습니다.');
}

// Match input and command ticks are local to each roster segment.
export function timeline(replay) {
    const events = [];
    let seconds = 0;
    const parts = replay.segments ?? [replay];
    check(Array.isArray(parts) && parts.length > 0 && parts.length <= 512);
    let cost = 0;
    for (const s of parts) {
        const { tick, tickRate, players, commands } = s;
        check(Number.isSafeInteger(tick) && tick >= 0 && Number.isFinite(tickRate) && tickRate > 0 && tickRate <= 1000);
        check(Array.isArray(players) && players.length > 0 && players.length <= 64 && Array.isArray(commands));
        cost += tick * players.length;
        check(cost <= 1000000 && s.inputSize <= 4096 && s.inputSize >= 0);
        const inputChanges = bytes(s.inputChanges);
        const start = seconds;
        const base = s.baseTick ?? 0;
        check(Number.isSafeInteger(base) && base >= 0);
        const initial = new Set();
        function add(t, player, data, action) {
            check(events.length < 150000 && Number.isSafeInteger(t) && t >= 0 && t < tick && player >= 0);
            events.push({ time: start + t / tickRate, tick: base + t, player: player + 1, data, action });
        }
        for (const change of replayChanges({ ...s, inputChanges })) {
            if (change.tick === 0) initial.add(change.player);
            add(change.tick, change.player, change.input, false);
        }
        check(!tick || initial.size === players.length);
        for (const command of commands)
            add(command.tick, players.indexOf(command.playerId), bytes(command.payload), true);
        seconds += tick / tickRate;
    }
    check(events.length && seconds > 0 && seconds <= 86400);
    return { events: events.sort((a, b) => a.time - b.time), seconds };
}
