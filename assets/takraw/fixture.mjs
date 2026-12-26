// Added only to an in-memory test build, never to deployed modules.
export async function fixture() {
    await RAPIER.init();
    const tickRate = TAKRAW_CONFIG.simulation.tickRate;
    const game = createGame(tickRate);
    const codec = deterministic.createValueCodec();
    try {
        const initialState = codec.encode(game.save());
        const tick = 50;
        const input = new Uint8Array(expectedSize);
        input.set([20, 40]);
        game.load(codec.decode(initialState));
        for (let t = 0; t < tick; t++) {
            game.step({
                tick: t,
                tickRate,
                inputs: [{ playerId: 'probe', input, commands: [], predicted: false }],
                replaying: true,
                resimulating: true,
            });
        }
        const segment = {
            version: '0.3.0-dev',
            simulationVersion: TAKRAW_CONFIG.version,
            seed: 0,
            players: ['probe'],
            inputSize: expectedSize,
            tickRate,
            initialState,
            tick,
            commands: [],
            inputChanges: Uint8Array.of(0, 0, ...input),
            hash: deterministic.hashBytes(codec.encode(game.save())),
        };
        const frames = simulate(segment).frames;
        if (!frames.every(Number.isFinite) || !frames.subarray(0, 21).some((n, i) => n !== frames[28 * tick + i]))
            throw Error('코트 좌표가 올바르지 않습니다.');
        for (const damaged of [{ hash: segment.hash ^ 1 }, { inputChanges: Uint8Array.of(128) }]) {
            let rejected = false;
            try {
                simulate({ ...segment, ...damaged });
            } catch {
                rejected = true;
            }
            if (!rejected) throw Error('손상된 기록이 통과했습니다.');
        }
        return segment;
    } finally {
        game.dispose();
    }
}
