import { timeline } from './timeline.js';

function el(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
}
function clock(time) {
    return Math.floor(time / 60) + ':' + String(Math.floor(time % 60)).padStart(2, '0');
}
function describe(event, takraw) {
    const { data, action, player } = event;
    const prefix = 'P' + player + ' · ';
    if (takraw) {
        if (action) {
            const command = { 1: '점프', 2: '발차기', 4: '재시작', 6: '발차기 해제' }[data[0]];
            if (command)
                return (
                    prefix +
                    command +
                    (data[0] === 6 && data.length >= 3 ? ' · ' + (data[1] + 256 * data[2]) + 'ms' : '')
                );
        } else if (data.length === 5) {
            const [x, y, buttons, ax, ay] = new Int8Array(data);
            return (
                prefix +
                '이동 (' +
                x +
                ', ' +
                y +
                ') · 조준 (' +
                ax +
                ', ' +
                ay +
                ')' +
                (buttons & 1 ? ' · 점프' : '') +
                (buttons & 2 ? ' · 발차기' : '')
            );
        }
    }
    return (
        prefix +
        (action ? '명령 ' : '입력 ') +
        Array.from(data.subarray(0, 12), (n) => n.toString(16).padStart(2, '0')).join(' ') +
        (data.length > 12 ? ' …' : '')
    );
}

export function mountReplay(container, gameId, record) {
    let track;
    try {
        track = timeline(record.replay);
    } catch {
        container.replaceChildren(
            el('p', '이 기록은 시간축 재생을 지원하지 않거나 불완전합니다. 원본은 JSON으로 확인할 수 있습니다.'),
        );
        return () => {};
    }
    const { seconds, events } = track;
    const court = el('div'),
        controls = el('div'),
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
    container.append(court, caption, bars, range, controls, details);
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
        adapter = null,
        disposed = false,
        frame = 0,
        last = 0,
        shown = -1,
        isTakraw = false;
    function seek(t) {
        elapsed = Math.max(0, Math.min(t, seconds));
        range.value = String(elapsed);
        time.textContent = clock(elapsed) + ' / ' + clock(seconds);
        ctx.clearRect(0, 0, 700, 42);
        ctx.drawImage(chart, 0, 0);
        ctx.fillStyle = '#281c74';
        ctx.fillRect(Math.min(697, (700 * elapsed) / seconds), 0, 3, 42);
        adapter?.seek(elapsed);
        const i = upper(events, elapsed) - 1;
        if (i === shown) return;
        shown = i;
        details.replaceChildren(
            ...events.slice(Math.max(0, i - 2), i + 1).map((e) => {
                const row = el('div');
                row.append(el('small', clock(e.time) + ' · ' + e.tick + '틱'), el('span', describe(e, isTakraw)));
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
    const unsupported = '이 빌드는 입력 시간축만 지원합니다.';
    court.textContent = unsupported;
    if (gameId === 'bloom-takraw') {
        court.textContent = '경기 화면을 준비하고 있습니다.';
        import('./takraw/index.js')
            .then(({ supportsTakraw, mountTakraw }) => {
                if (disposed) return;
                if (!supportsTakraw(record.build)) {
                    court.textContent = unsupported;
                    return;
                }
                isTakraw = /^0\.(31|32)\./.test(record.build);
                shown = -1;
                court.replaceChildren();
                adapter = mountTakraw(court, record);
                seek(elapsed);
            })
            .catch(() => {
                if (!disposed) court.textContent = '경기 화면을 준비하지 못했습니다. 입력 시간축을 확인하세요.';
            });
    }
    seek(0);
    return () => {
        disposed = true;
        pause();
        document.removeEventListener('visibilitychange', pause);
        adapter?.dispose();
    };
}
