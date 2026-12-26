// One sequential, bounded series of reads. The webhook continues independently.
const delays = [10000, 15000, 20000, 30000];
const windowMs = 180000;

function waitVisible(visibility, signal, ms) {
    return new Promise((resolve, reject) => {
        let timer;
        function end() {
            clearTimeout(timer);
            visibility.removeEventListener('visibilitychange', changed);
            signal.removeEventListener('abort', end);
            if (signal.aborted) reject(signal.reason);
            else resolve();
        }
        function changed() {
            clearTimeout(timer);
            if (!visibility.hidden) end();
        }
        visibility.addEventListener('visibilitychange', changed);
        signal.addEventListener('abort', end, { once: true });
        if (signal.aborted) end();
        else if (!visibility.hidden) {
            if (!ms) end();
            else timer = setTimeout(changed, ms);
        }
    });
}

export async function watchChange(read, { signal, startedAt, immediate, once, visibility = document }) {
    const remaining = once ? 30000 : Math.min(windowMs, startedAt + windowMs - Date.now());
    if (remaining <= 0) return null;
    const limit = new AbortController();
    const stop = AbortSignal.any([signal, limit.signal]);
    const timer = setTimeout(() => limit.abort(), remaining);
    try {
        for (let attempt = 0; ; attempt++) {
            const delay = (once || immediate) && !attempt ? 0 : delays[Math.min(attempt, delays.length - 1)];
            await waitVisible(visibility, stop, delay);
            stop.throwIfAborted();
            if (visibility.hidden) continue;
            const result = await read(stop);
            stop.throwIfAborted();
            if (result.status !== 'pending') return result;
            if (once) return null;
        }
    } catch (error) {
        if (limit.signal.aborted) return null;
        throw error;
    } finally {
        clearTimeout(timer);
    }
}
