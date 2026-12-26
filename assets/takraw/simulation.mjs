// Linked at staging time against one immutable Takraw build and its SDK.
import RAPIER from './rapier.mjs';
import { TAKRAW_CONFIG } from './src/config/game.js';
import { TakrawGame } from './src/simulation/game.js';
import * as deterministic from './deterministic.js';
import { playReplay } from './replay.js';
import { inputSize as expectedSize, createTime } from './contract.js';

function createGame(tickRate) {
    return new TakrawGame({ RAPIER, config: TAKRAW_CONFIG, deterministic, time: createTime(tickRate) });
}

function bytes(input) {
    if (input instanceof Uint8Array) return input;
    if (typeof input?.$bytes !== 'string' || input.$bytes.length > 1_200_000) throw Error('bytes');
    return Uint8Array.from(atob(input.$bytes), (char) => char.charCodeAt(0));
}

function simulate(replay) {
    const { tick, tickRate, commands, inputSize, players } = replay;
    if (
        !Number.isSafeInteger(tick) ||
        tick < 0 ||
        tick > 36000 ||
        tickRate !== TAKRAW_CONFIG.simulation.tickRate ||
        inputSize !== expectedSize ||
        !Array.isArray(players) ||
        players.length < 1 ||
        players.length > 2 ||
        !Array.isArray(commands) ||
        commands.length > 10000
    )
        throw Error('format');
    const segment = {
        ...replay,
        initialState: bytes(replay.initialState),
        inputChanges: bytes(replay.inputChanges),
        commands: commands.map((command) => ({ ...command, payload: bytes(command.payload) })),
    };
    // Historical SDK versions assume an intact varint. Reject a truncated one before invoking them.
    for (let i = 0; i < segment.inputChanges.length; ) {
        const start = i;
        while (segment.inputChanges[i++] >= 128) if (i - start > 4) throw Error('delta');
        i += 1 + inputSize;
        if (i > segment.inputChanges.length) throw Error('input');
    }
    const codec = deterministic.createValueCodec();
    const game = createGame(tickRate);
    const frames = new Float32Array((tick + 1) * 28);
    let offset = 0;
    function pose() {
        const { state, physics } = game;
        if (physics.players.length !== 6) throw Error('players');
        for (const player of physics.players) {
            const pos = player.root.translation();
            frames.set([pos.x, pos.y, pos.z], offset);
            offset += 3;
        }
        const ball = physics.ball.translation();
        frames.set([ball.x, ball.y, ball.z, ...state.score, ...state.selected, ...state.sets, state.lastTouch], offset);
        offset += 10;
    }
    try {
        const result = playReplay({
            simulationVersion: TAKRAW_CONFIG.version,
            replay: segment,
            adapter: {
                save: () => codec.encode(game.save()),
                saveInto: (out) => codec.encodeInto(game.save(), out),
                load(state) {
                    game.load(codec.decode(state));
                    pose();
                },
                validateSnapshot: () => true,
                step(context) {
                    game.step(context);
                    pose();
                },
            },
        });
        if (result.tick !== tick || result.hash !== replay.hash || offset !== frames.length) throw Error('hash');
        return { frames, tick, tickRate };
    } finally {
        game.dispose();
    }
}

self.onmessage = async ({ data }) => {
    try {
        if (
            !Array.isArray(data) ||
            !data.length ||
            data.length > 64 ||
            data.reduce((total, item) => total + item.tick, 0) > 36000
        )
            throw Error('range');
        await RAPIER.init();
        const segments = data.map(simulate);
        const { halfWidth, halfLength } = TAKRAW_CONFIG.court;
        self.postMessage(
            { segments, halfWidth, halfLength },
            segments.map((s) => s.frames.buffer),
        );
    } catch (error) {
        self.postMessage({ error: error.message === 'hash' ? 'hash' : 'invalid' });
    }
};
