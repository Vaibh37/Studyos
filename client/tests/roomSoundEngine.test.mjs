import test from "node:test";
import assert from "node:assert/strict";
import { createRoomSoundEngine } from "../src/services/roomSoundEngine.js";
import { normalizeRoomMixer, soloLayers } from "../src/services/roomAmbience.js";

function fakeAudio() {
  const context = { currentTime: 1, sampleRate: 8000, state: "suspended", destination: {}, gains: [], sources: [], filters: [], buffers: [], closed: 0, resumes: 0,
    async resume() { this.resumes++; this.state = "running"; },
    async close() { this.closed++; this.state = "closed"; },
    createGain() {
      const node = { disconnected: 0, gain: { value: 0, targets: [], setTargetAtTime(v,t,c) { this.value = v; this.targets.push([v,t,c]); assert(c > 0); } }, connect(target) { return target; }, disconnect() { this.disconnected++; } };
      this.gains.push(node); return node;
    },
    createBiquadFilter() {
      const node = { frequency: { value: 0 }, disconnected: 0, connect(target) { return target; }, disconnect() { this.disconnected++; } };
      this.filters.push(node); return node;
    },
    createBuffer(ch, length) {
      const buffer = { copyToChannel(data) { assert.equal(data.length, length); } };
      this.buffers.push(buffer); return buffer;
    },
    createBufferSource() {
      const source = { started: 0, stopped: 0, disconnected: 0, start() { this.started++; }, stop() { this.stopped++; }, connect(target) { return target; }, disconnect() { this.disconnected++; } };
      this.sources.push(source); return source;
    },
  };
  return context;
}
test("mixer starts only enabled layers, changes gains without restarting, and disposes every track", async () => {
  const ctx = fakeAudio(), kinds = [];
  const engine = createRoomSoundEngine(ctx, kind => { kinds.push(kind); return new Float32Array(100); });
  let mix = normalizeRoomMixer({ volume: 35, layers: soloLayers("rain") });
  assert.equal(ctx.sources.length, 0);
  await engine.start(mix);
  assert.equal(ctx.resumes, 1);
  assert.deepEqual(kinds, ["rain"]);
  assert.equal(ctx.gains[0].gain.value, .35 * .30);
  assert.equal(ctx.gains[1].gain.value, .7);
  mix = normalizeRoomMixer({ ...mix, layers: { ...mix.layers, ocean: 50 } });
  engine.sync(mix);
  assert.deepEqual(kinds, ["rain", "ocean"]);
  assert.equal(ctx.sources[0].started, 1);
  assert.equal(ctx.gains[1].gain.value, .7);
  assert.equal(ctx.gains[2].gain.value, .35);
  engine.sync({ ...mix, layers: soloLayers("ocean") });
  assert.equal(ctx.gains[1].gain.value, 0);
  engine.sync(mix);
  assert.equal(ctx.sources.length, 2);
  assert(ctx.sources.every(source => source.started === 1 && source.stopped === 0));
  engine.dispose(); engine.dispose();
  assert.equal(ctx.closed, 1);
  assert(ctx.sources.every(source => source.stopped === 1));
  engine.sync({ volume: 100, layers: soloLayers("fan") });
  assert.equal(ctx.sources.length, 2);
});


function fakeClock(ctx) {
  let wall = 0, id = 0;
  const jobs = new Map();
  return {
    schedule(fn, delay) { const key = ++id; jobs.set(key, { fn, due: wall + delay }); return key; },
    cancel(key) { jobs.delete(key); },
    advance(milliseconds, audioSeconds = milliseconds / 1000) {
      wall += milliseconds;
      ctx.currentTime += audioSeconds;
      for (const [key, job] of [...jobs]) {
        if (job.due <= wall && jobs.delete(key)) job.fn();
      }
    },
    pending() { return jobs.size; },
  };
}
const allLayers = { rain: 100, ocean: 100, brown: 100, fan: 100 };
const countAutomation = ctx => ctx.gains.reduce((count, gain) => count + gain.gain.targets.length, 0);
const activeSources = ctx => ctx.sources.filter(source => source.started && !source.stopped).length;

test("muted graphs finish their fade, release all nodes, and reuse cached PCM when enabled", async () => {
  const ctx = fakeAudio(), clock = fakeClock(ctx), generated = [];
  const engine = createRoomSoundEngine(ctx, kind => { generated.push(kind); return new Float32Array(100); }, clock);
  const mix = { volume: 40, layers: allLayers };
  await engine.start(mix);
  assert.equal(activeSources(ctx), 4);
  assert.equal(ctx.buffers.length, 4);
  const rainOnly = { ...mix, layers: soloLayers("rain") };
  engine.sync(rainOnly);
  assert.equal(clock.pending(), 3);
  clock.advance(250);
  assert.equal(activeSources(ctx), 4, "never hard-cut the audible fade");
  const before = countAutomation(ctx);
  for (let i = 0; i < 100; i++) engine.sync({ ...rainOnly, volume: i % 2 ? 40 : 60 });
  assert.equal(countAutomation(ctx) - before, 100, "one master event per actual volume change");
  assert.equal(clock.pending(), 3, "master changes must not restart pending releases");
  clock.advance(250);
  assert.equal(activeSources(ctx), 1);
  assert.equal(clock.pending(), 0);
  assert(ctx.sources.slice(1).every(source => source.stopped === 1 && source.disconnected === 1));
  assert(ctx.filters.slice(1).every(node => node.disconnected === 1));
  assert(ctx.gains.slice(2).every(node => node.disconnected === 1));
  engine.sync(mix);
  assert.equal(activeSources(ctx), 4);
  assert.equal(ctx.sources.length, 7);
  assert.equal(ctx.buffers.length, 4);
  assert.deepEqual(generated, ["rain", "ocean", "brown", "fan"]);
  for (let i = 0; i < 3; i++) assert.strictEqual(ctx.sources[4 + i].buffer, ctx.buffers[1 + i]);
  engine.dispose();
  assert.equal(activeSources(ctx), 0);
  assert(ctx.sources.every(source => source.stopped === 1));
});

test("rapid re-enable cancels fade cleanup, and silence does not reschedule unchanged gains", async () => {
  const ctx = fakeAudio(), clock = fakeClock(ctx);
  const engine = createRoomSoundEngine(ctx, () => new Float32Array(100), clock);
  const rain = { volume: 35, layers: soloLayers("rain") };
  const silent = { ...rain, layers: { ...rain.layers, rain: 0 } };
  await engine.start(rain);
  engine.sync(silent);
  clock.advance(200);
  engine.sync(rain);
  assert.equal(clock.pending(), 0);
  clock.advance(400);
  assert.equal(activeSources(ctx), 1);
  assert.equal(ctx.sources.length, 1);
  const before = countAutomation(ctx);
  for (let i = 0; i < 100; i++) engine.sync(rain);
  assert.equal(countAutomation(ctx), before);
  engine.sync(silent);
  clock.advance(500);
  assert.equal(activeSources(ctx), 0);
  engine.dispose();
});

test("cleanup follows the audio clock and handles suspended contexts and disposal", async () => {
  const ctx = fakeAudio(), clock = fakeClock(ctx);
  const engine = createRoomSoundEngine(ctx, () => new Float32Array(100), clock);
  const rain = { volume: 35, layers: soloLayers("rain") };
  const silent = { ...rain, layers: { ...rain.layers, rain: 0 } };
  await engine.start(rain);
  engine.sync(silent);
  clock.advance(500, .1);
  assert.equal(activeSources(ctx), 1, "early wall timer cannot truncate the fade");
  assert.equal(clock.pending(), 1);
  clock.advance(450, .45);
  assert.equal(activeSources(ctx), 0);
  engine.sync(rain);
  engine.sync(silent);
  ctx.state = "suspended";
  clock.advance(500, 0);
  assert.equal(activeSources(ctx), 0, "silent suspended context needs no fade");
  ctx.state = "running";
  engine.sync(rain);
  engine.sync(silent);
  assert.equal(clock.pending(), 1);
  engine.dispose(); engine.dispose();
  assert.equal(clock.pending(), 0);
  clock.advance(1000);
  assert.equal(ctx.closed, 1);
  assert(ctx.sources.every(source => source.stopped === 1));
  engine.sync(rain);
  assert.equal(ctx.sources.length, 3);
});

test("prevent disposed audio engine from restarting", async () => {
  const context = fakeAudio();
  const engine = createRoomSoundEngine(context);
  await engine.dispose();
  const resumes = context.resumes;
  await engine.start({ rain: 50 });
  assert.equal(context.resumes, resumes);
  assert.equal(context.state, "closed");
});
