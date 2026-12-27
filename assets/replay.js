import { checkTimeline, loadPlayer } from './replay-provider.js';

function el(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
}
function clock(time) {
    return Math.floor(time / 60) + ':' + String(Math.floor(time % 60)).padStart(2, '0');
}
function controls(container, track, onSeek) {
    const { seconds, events } = track;
    const controls = el('div'),
        details = el('div'),
        bars = el('canvas');
    controls.className = 'playControls';
    details.className = 'playEvents';
    const play = el('button', '재생'),
        previous = el('button', '이전'),
        next = el('button', '다음');
    const time = el('output'),
        range = el('input'),
        speed = el('select');
    range.type = 'range';
    range.min = '0';
    range.max = String(seconds);
    range.step = 'any';
    range.setAttribute('aria-label', '경기 시점');
    speed.setAttribute('aria-label', '재생 속도');
    for (const value of [0.25, 0.5, 1, 2, 4]) speed.add(new Option(value + '배', String(value)));
    speed.value = '1';
    const actions = events.filter((e) => e.action);
    const jumps = actions.length ? actions : events;
    const label = actions.length ? '명령' : '입력';
    previous.textContent = '이전 ' + label;
    next.textContent = '다음 ' + label;
    controls.append(play, previous, next, speed, time);
    const caption = el(
        'p',
        '입력 변화 ' + (events.length - actions.length).toLocaleString('ko-KR') + '회 · 명령 ' + actions.length + '회',
    );
    caption.className = 'playCaption';
    bars.width = 700;
    bars.height = 42;
    bars.className = 'playBars';
    range.className = 'playRange';
    container.append(caption, bars, range, controls, details);
    const ctx = bars.getContext('2d');
    const counts = new Uint32Array(175);
    const markers = new Set();
    for (const e of events) {
        const i = Math.min(174, Math.floor((e.time / seconds) * 175));
        counts[i]++;
        if (e.action) markers.add(i);
    }
    const peak = Math.max(...counts);
    const chart = document.createElement('canvas');
    chart.width = 700;
    chart.height = 42;
    const g = chart.getContext('2d');
    counts.forEach((count, i) => {
        const h = 36 * Math.sqrt(count / peak);
        g.fillStyle = '#ac9afa';
        g.fillRect(i * 4, 42 - h, 3, h);
        if (markers.has(i)) {
            g.fillStyle = '#077868';
            g.fillRect(i * 4, 0, 3, 5);
        }
    });
    function upper(list, t) {
        let l = 0,
            h = list.length;
        while (l < h) {
            const mid = (l + h) >> 1;
            if (list[mid].time <= t) l = mid + 1;
            else h = mid;
        }
        return l;
    }
    let elapsed = 0,
        frame = 0,
        last = 0,
        shown = -1;
    function seek(t) {
        elapsed = Math.max(0, Math.min(t, seconds));
        range.value = String(elapsed);
        time.textContent = clock(elapsed) + ' / ' + clock(seconds);
        ctx.clearRect(0, 0, 700, 42);
        ctx.drawImage(chart, 0, 0);
        ctx.fillStyle = '#281c74';
        ctx.fillRect(Math.min(697, (700 * elapsed) / seconds), 0, 3, 42);
        onSeek(elapsed);
        const i = upper(events, elapsed) - 1;
        if (i === shown) return;
        shown = i;
        details.replaceChildren(
            ...events.slice(Math.max(0, i - 2), i + 1).map((e) => {
                const row = el('div');
                row.append(el('small', clock(e.time) + ' · ' + e.tick + '틱'), el('span', e.label));
                return row;
            }),
        );
    }
    function pause() {
        cancelAnimationFrame(frame);
        frame = 0;
        play.textContent = '재생';
    }
    function advance(now) {
        seek(elapsed + ((now - last) / 1000) * Number(speed.value));
        last = now;
        if (elapsed >= seconds) pause();
        else frame = requestAnimationFrame(advance);
    }
    play.onclick = () => {
        if (frame) return pause();
        if (elapsed >= seconds) seek(0);
        play.textContent = '일시정지';
        last = performance.now();
        frame = requestAnimationFrame(advance);
    };
    range.oninput = () => {
        pause();
        seek(Number(range.value));
    };
    previous.onclick = () => {
        pause();
        seek(jumps[upper(jumps, elapsed - 0.00001) - 1]?.time ?? 0);
    };
    next.onclick = () => {
        pause();
        seek(jumps[upper(jumps, elapsed)]?.time ?? seconds);
    };
    bars.onclick = (e) => {
        pause();
        seek((e.offsetX / bars.clientWidth) * seconds);
    };
    document.addEventListener('visibilitychange', pause);
    seek(0);
    return () => {
        pause();
        document.removeEventListener('visibilitychange', pause);
    };
}

// The dashboard never decodes game commands or loads a game script into the page.
export function mountReplay(container, game, record) {
    const controller = new AbortController();
    const { signal } = controller;
    let port,
        stopControls,
        ready = false,
        waiting = false,
        pending,
        ended = false;
    const screen = el('canvas'),
        status = el('p', '게임 재생 모듈을 확인하고 있습니다.');
    screen.hidden = true;
    screen.className = 'replayScreen';
    screen.setAttribute('role', 'img');
    screen.setAttribute('aria-label', '검증된 경기 화면');
    const info = el('div', '기록 빌드 ' + record.build + ' · 기록 환경 ' + (record.recordedEngine || '미확인'));
    info.className = 'replayVersions';
    const box = el('iframe');
    box.hidden = true;
    box.setAttribute('sandbox', 'allow-scripts');
    box.title = '격리된 경기 재생';
    container.append(info, screen, status);
    const timer = setTimeout(() => fail('재생 준비 시간이 초과됐습니다.'), 120000);
    function close() {
        ended = true;
        clearTimeout(timer);
        port?.close();
        box.remove();
    }
    function fail(text) {
        if (signal.aborted || ended) return;
        close();
        screen.hidden = true;
        status.textContent = text + (stopControls ? ' 입력 시간축은 확인할 수 있습니다.' : '');
    }
    function seek(seconds) {
        if (ended) return;
        if (!ready || waiting) {
            pending = seconds;
            return;
        }
        waiting = true;
        pending = undefined;
        port.postMessage({ protocol: 1, type: 'seek', seconds });
    }
    function handle({ data }) {
        if (ended || signal.aborted) return;
        if (data?.protocol !== 1) return fail('재생 규격이 일치하지 않습니다.');
        if (data.type === 'error')
            return fail(
                data.code === 'hash'
                    ? '저장된 최종 상태와 재현 결과가 다릅니다. 기록 당시와 같은 브라우저 버전에서 다시 확인하세요.'
                    : '게임에서 이 기록을 재생할 수 없습니다.',
            );
        if (data.type === 'timeline' && !stopControls && checkTimeline(data)) {
            stopControls = controls(container, data, seek);
            status.textContent = '게임에서 저장된 결과와 재현 결과를 대조하고 있습니다.';
            if (data.truncated) info.append(el('strong', '일부 구간만 저장된 기록'));
            return;
        }
        if (data.type === 'ready' && stopControls && !ready && typeof data.legend === 'string') {
            status.textContent = '최종 상태 일치 · ' + data.legend.slice(0, 260);
            ready = true;
            waiting = true;
            return;
        }
        if (data.type === 'frame' && ready && waiting && data.bitmap instanceof ImageBitmap) {
            const { bitmap } = data;
            if (!bitmap.width || !bitmap.height || bitmap.width > 4096 || bitmap.height > 4096) {
                bitmap.close();
                return fail('화면 크기가 지원 범위를 벗어났습니다.');
            }
            clearTimeout(timer);
            if (screen.width !== bitmap.width) screen.width = bitmap.width;
            if (screen.height !== bitmap.height) screen.height = bitmap.height;
            screen.getContext('2d').drawImage(bitmap, 0, 0);
            bitmap.close();
            screen.hidden = false;
            waiting = false;
            if (pending !== undefined) seek(pending);
            return;
        }
        fail('재생 모듈에서 잘못된 응답을 받았습니다.');
    }
    function metadata(build) {
        if (ended || signal.aborted) return;
        info.replaceChildren(
            ...[
                '기록 빌드 ' + record.build,
                '기록 환경 ' + (record.recordedEngine || '미확인'),
                '제품 ' + (build.productVersion ?? '특정 불가'),
                '시뮬레이션 ' + (build.simulationVersion ?? '미기록'),
                '재생 원본 ' + build.revision.slice(0, 8),
                '게임킷 ' + build.sdk.slice(0, 8),
            ].map((t) => el('span', t)),
        );
    }
    loadPlayer(game, record.build, AbortSignal.any([signal, AbortSignal.timeout(30000)]), metadata)
        .then((sources) => {
            if (ended || signal.aborted) return;
            box.onload = () => {
                if (ended || signal.aborted) return;
                const channel = new MessageChannel();
                port = channel.port1;
                port.onmessage = handle;
                box.contentWindow.postMessage(
                    { record: { mode: record.mode, build: record.build, replay: record.replay }, sources },
                    '*',
                    [channel.port2, ...sources],
                );
            };
            box.src = './assets/replay-sandbox.html';
            container.append(box);
        })
        .catch(() => fail('이 빌드의 재생 모듈을 확인할 수 없습니다. 게임의 배포 상태를 확인하세요.'));
    return () => {
        controller.abort();
        close();
        stopControls?.();
    };
}
