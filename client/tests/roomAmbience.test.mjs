import assert from "node:assert/strict";
import test from "node:test";
import { AMBIENT_SOUNDS, createAmbientSamples, readRoomSound, writeRoomSound, readRoomScenery, writeRoomScenery, readRoomSelection, writeRoomSelection } from "../src/services/roomAmbience.js";
const memory = () => {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) };
};
test("room ambience remembers audio and per-room scenery without sharing account preferences", () => {
  const storage = memory();
  assert.deepEqual(readRoomSound(storage, "a"), { kind:"rain", volume:35 });
  writeRoomSound(storage,"a",{kind:"ocean",volume:60});
  assert.deepEqual(readRoomSound(storage,"a"),{kind:"ocean",volume:60});
  assert.deepEqual(readRoomSound(storage,"b"),{kind:"rain",volume:35});
  writeRoomScenery(storage,"a","public:quiet","rain");
  assert.equal(readRoomScenery(storage,"a","public:quiet","none",["none","rain"]),"rain");
  assert.equal(readRoomScenery(storage,"a","public:cloud","cloud",["cloud","rain"]),"cloud");
  assert.equal(readRoomScenery(storage,"b","public:quiet","none",["none","rain"]),"none");
  writeRoomSound(storage,"a",{kind:"unknown",volume:900});
  assert.deepEqual(readRoomSound(storage,"a"),{kind:"rain",volume:35});
});
test("four distinct ambient loops are finite, bounded, seamless and non-silent", () => {
  const sampleRate = 8000;
  const outputs = [];
  for (const {value} of AMBIENT_SOUNDS) {
    let state = 12345678;
    const random = () => { state = (Math.imul(state,1664525)+1013904223) >>> 0; return state / 4294967296; };
    const samples = createAmbientSamples(value,sampleRate,random);
    assert.equal(samples.length,sampleRate*(value==="ocean"?12:8));
    assert(samples.every(x=>Number.isFinite(x)&&Math.abs(x)<=1));
    assert(samples.some(x=>Math.abs(x)>.005));
    assert(Math.abs(samples[0]-samples.at(-1))<.5);
    outputs.push(samples.slice(100,150).join(","));
  }
  assert.equal(new Set(outputs).size,4);
});

test("last room can restore only within the same account and tab; explicit leave clears it", () => {
  const tab = memory(), otherTab = memory();
  writeRoomSelection(tab,"alice","public:quiet");
  assert.equal(readRoomSelection(tab,"alice"),"public:quiet");
  assert.equal(readRoomSelection(tab,"bob"),null);
  assert.equal(readRoomSelection(otherTab,"alice"),null);
  writeRoomSelection(tab,"alice",null);
  assert.equal(readRoomSelection(tab,"alice"),null);
  writeRoomSelection(tab,"alice","unknown-room");
  assert.equal(readRoomSelection(tab,"alice"),null);
});

test("V6 mixer upgrades legacy solo choices, bounds volumes and isolates local preferences", async () => {
  const { readRoomMixer, writeRoomMixer, normalizeRoomMixer, canPlayRoomMixer, soloLayers } = await import("../src/services/roomAmbience.js");
  const storage = memory();
  writeRoomSound(storage, "alice", { kind: "ocean", volume: 42 });
  assert.deepEqual(readRoomMixer(storage, "alice"), { kind: "ocean", volume: 42, layers: soloLayers("ocean") });
  const mixed = normalizeRoomMixer({ layers: { rain: 150, ocean: 40.7, brown: -5, fan: "70", unknown: 5 }, volume: 120 });
  assert.deepEqual(mixed, { kind: "mix", layers: { rain: 100, ocean: 41, brown: 0, fan: 0 }, volume: 100 });
  writeRoomMixer(storage, "alice", mixed);
  assert.deepEqual(readRoomMixer(storage, "alice"), mixed);
  assert.deepEqual(readRoomMixer(storage, "bob"), { kind: "rain", volume: 35, layers: soloLayers("rain") });
  assert(!canPlayRoomMixer(normalizeRoomMixer({ volume: 35, layers: {} })));
  assert(canPlayRoomMixer(mixed));
});

test("room mixer normalizes unknown layers and recognizes an entirely muted mix", async () => {
  const { normalizeRoomMixer, canPlayRoomMixer } = await import("../src/services/roomAmbience.js");
  const mixer=normalizeRoomMixer({volume:Infinity,layers:{rain:-20,ocean:NaN,brown:0,fan:"100",unknown:100}});
  assert.deepEqual(mixer.layers,{rain:0,ocean:0,brown:0,fan:0});
  assert.equal(mixer.volume,35);assert.equal(canPlayRoomMixer(mixer),false);
  assert.equal(normalizeRoomMixer({layers:{rain:101}}).kind,"rain");
});

test("do not access shared anonymous room preference storage", async () => {
  const m=await import("../src/services/roomAmbience.js");
  let calls=0;const storage={getItem(){calls++;return '"public:quiet"'},setItem(){calls++},removeItem(){calls++}};
  assert.equal(m.readRoomSelection(storage,undefined),null);
  assert.equal(m.readRoomScenery(storage,null,"public:quiet","none",["none"]),"none");
  assert.deepEqual(m.readRoomSound(storage,""),{kind:"rain",volume:35});
  assert.equal(m.readRoomMixer(storage,null).kind,"rain");
  m.writeRoomSelection(storage,null,"public:quiet");m.writeRoomScenery(storage,null,"public:quiet","rain");m.writeRoomSound(storage,null,{kind:"rain",volume:30});
  assert.equal(calls,0);
});

test("use the same deterministic rain loop when a saved audio type is unknown", async () => {
  const seed=()=>{let n=1;return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296}};
  assert.deepEqual(createAmbientSamples("invalid",1000,seed()),createAmbientSamples("rain",1000,seed()));
});

test("recover optional ambience from corrupt preference data", async () => {
  const store={getItem(){return "{malformed"},setItem(){throw Error("blocked")},removeItem(){throw Error("blocked")}};
  assert.deepEqual(readRoomSound(store,"u"),{kind:"rain",volume:35});assert.equal(readRoomSelection(store,"u"),null);
  assert.doesNotThrow(()=>writeRoomSelection(store,"u",null));assert.doesNotThrow(()=>writeRoomSound(store,"u",{kind:"rain",volume:5}));
});

test("round fractional mixer gains without carrying arbitrary extra layers", async () => {
  const {normalizeRoomMixer}=await import("../src/services/roomAmbience.js");
  const mix=normalizeRoomMixer({volume:35.6,layers:{rain:12.6,ocean:-1,brown:105,fan:NaN,unknown:100}});
  assert.equal(mix.volume,36);assert.deepEqual(mix.layers,{rain:13,ocean:0,brown:100,fan:0});
});
