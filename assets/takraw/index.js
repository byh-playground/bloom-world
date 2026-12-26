import { sources } from './versions.js';

export function supportsTakraw(build) {
    return typeof build === 'string' && Object.hasOwn(sources, build);
}

const sides = ['#5d41e8', '#be4b35'];
const roles = ['리', '세', '공'];
function draw(canvas, court, seconds) {
    const ctx = canvas.getContext('2d');
    let segment;
    for (segment of court.segments) {
        const duration = segment.tick / segment.tickRate;
        if (seconds < duration || segment === court.segments.at(-1)) break;
        seconds -= duration;
    }
    const start = Math.min(segment.tick, Math.floor(seconds * segment.tickRate)) * 28;
    const f = segment.frames.subarray(start, start + 28);
    const { halfWidth, halfLength } = court;
    const unit = 38,
        cx = 360,
        cy = 199;
    const w = halfLength * unit,
        h = halfWidth * unit;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = '#f6f6ff';
    ctx.fillRect(0, 0, 720, 370);
    ctx.lineWidth = 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 21px system-ui';
    ctx.fillStyle = '#212957';
    ctx.fillText(f[21] + '   :   ' + f[22], cx, 29);
    for (let i = 0; i < 2; i++) {
        const sign = i ? 1 : -1;
        ctx.fillStyle = sides[i];
        ctx.fillText((i ? 'B' : 'A') + '팀', cx + sign * 87, 29);
        ctx.fillStyle = i ? '#ffdfd3' : '#ddd9ff';
        ctx.fillRect(cx, cy - h, sign * w, h * 2);
        ctx.strokeStyle = '#fff';
        ctx.beginPath();
        ctx.arc(cx + sign * (w - 2.45 * unit), cy, 0.3 * unit, 0, Math.PI * 2);
        ctx.stroke();
        for (const edge of [-1, 1]) {
            ctx.beginPath();
            ctx.arc(cx, cy + edge * h, 0.9 * unit, 0, Math.PI * 2);
            ctx.stroke();
        }
    }
    ctx.strokeStyle = '#8389ac';
    ctx.strokeRect(cx - w, cy - h, w * 2, h * 2);
    ctx.strokeStyle = '#32395a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx, cy - h - 6);
    ctx.lineTo(cx, cy + h + 6);
    ctx.stroke();
    for (let i = 0; i < 6; i++) {
        const team = i < 3 ? 0 : 1;
        const x = cx + unit * f[i * 3],
            z = cy + unit * f[i * 3 + 2];
        if (i === f[23 + team]) {
            ctx.beginPath();
            ctx.arc(x, z, 21, 0, 2 * Math.PI);
            ctx.strokeStyle = sides[team];
            ctx.lineWidth = 2;
            ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(x, z, 17, 0, 2 * Math.PI);
        ctx.fillStyle = sides[team];
        ctx.fill();
        ctx.fillStyle = 'white';
        ctx.font = 'bold 17px system-ui';
        ctx.fillText(roles[i % 3], x, z);
    }
    const x = cx + f[18] * unit,
        z = cy + f[20] * unit;
    ctx.beginPath();
    ctx.arc(x, z, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#24234566';
    ctx.fill();
    const y = z - Math.min(45, Math.max(0, f[19]) * 6);
    ctx.beginPath();
    ctx.moveTo(x, z);
    ctx.lineTo(x, y);
    ctx.strokeStyle = '#585778';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.fillStyle = '#ffdf54';
    ctx.fill();
    ctx.strokeStyle = '#5b3e19';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#353955';
    ctx.fillText('공 높이 ' + f[19].toFixed(1) + ' m', cx, 350);
    canvas.setAttribute('aria-label', '발배구 코트 · A팀 ' + f[21] + '점, B팀 ' + f[22] + '점');
}

export function mountTakraw(container, record) {
    const status = document.createElement('p');
    const canvas = document.createElement('canvas');
    canvas.width = 1440;
    canvas.height = 740;
    canvas.style.cssText = 'display:block;width:100%;height:auto;border-radius:12px';
    canvas.setAttribute('role', 'img');
    container.replaceChildren(status);
    let worker,
        timer,
        frames,
        seconds = 0;
    function stop() {
        clearTimeout(timer);
        worker?.terminate();
        worker = null;
    }
    function fail(reason) {
        stop();
        status.textContent = reason;
    }
    function seek(time) {
        seconds = Number.isFinite(time) ? Math.max(time, 0) : 0;
        if (frames) draw(canvas, frames, seconds);
    }
    if (!supportsTakraw(record.build)) {
        fail('이 버전은 코트 재생을 지원하지 않습니다.');
    } else {
        status.textContent = '원본 물리 엔진으로 경기를 재현하고 결과를 확인하고 있습니다.';
        try {
            worker = new Worker(new URL('./' + record.build + '.js', import.meta.url), { type: 'module' });
            timer = setTimeout(() => fail('경기 계산 시간이 초과되어 코트 재생을 중단했습니다.'), 60000);
            worker.onerror = () => fail('이 버전의 경기 재생 모듈을 불러올 수 없습니다.');
            worker.onmessage = ({ data }) => {
                stop();
                if (data.error) {
                    fail(
                        data.error === 'hash'
                            ? '원본 기록과 최종 상태가 달라 코트 재생을 중단했습니다.'
                            : '입력 기록이나 게임 버전이 맞지 않아 코트를 표시할 수 없습니다.',
                    );
                    return;
                }
                frames = data;
                status.textContent = '최종 상태 일치 · 리시버(리) · 세터(세) · 공격수(공) · 원 테두리는 선택 선수';
                container.replaceChildren(canvas, status);
                seek(seconds);
            };
            worker.postMessage(record.replay.segments);
        } catch {
            fail('경기 재생 모듈을 시작할 수 없습니다.');
        }
    }
    return {
        seek,
        dispose() {
            stop();
            frames = null;
            canvas.remove();
            status.remove();
        },
    };
}
