import { AMBIENT_SOUNDS, createAmbientSamples, normalizeRoomMixer } from "./roomAmbience.js";

const FILTERS = { rain: 2400, ocean: 1300, brown: 480, fan: 850 };
const LAYER_FADE_SECONDS = .07;
// More than seven time constants: the remaining signal is below -62 dB
// before master headroom. Preserve the existing fade before disconnecting.
const RELEASE_AFTER_SECONDS = .5;

// One context + one master bus for all layers. Keep at most four PCM buffers
// for cheap re-enabling, but release muted source/filter/gain graphs after
// their fade. The conservative fixed headroom avoids mixing into clipping.
export function createRoomSoundEngine(context, samples = createAmbientSamples, {
  schedule = setTimeout,
  cancel = clearTimeout,
} = {}) {
  const master = context.createGain();
  master.gain.value = 0;
  master.connect(context.destination);
  const tracks = new Map();
  const buffers = new Map();
  let masterLevel;
  let disposed = false;

  function cancelRelease(track) {
    if (!track.release) return;
    cancel(track.release.timer);
    track.release = null;
  }

  function releaseTrack(kind, track) {
    cancelRelease(track);
    tracks.delete(kind);
    try { track.source.stop(); } catch { /* Already stopped. */ }
    for (const node of [track.source, track.filter, track.gain]) {
      try { node.disconnect(); } catch { /* Already disconnected. */ }
    }
  }

  function releaseAfterFade(kind, track, time) {
    const release = { deadline: time + RELEASE_AFTER_SECONDS, timer: null };
    track.release = release;
    function finish() {
      if (disposed || track.release !== release || tracks.get(kind) !== track || track.volume !== 0) return;
      const remaining = release.deadline - context.currentTime;
      // A running audio clock, not the wall clock, determines when the
      // fade has finished. Suspended/closed contexts cannot be audible.
      if (context.state === "running" && remaining > 0) {
        release.timer = schedule(finish, Math.max(16, Math.ceil(remaining * 1000)));
        return;
      }
      releaseTrack(kind, track);
    }
    release.timer = schedule(finish, RELEASE_AFTER_SECONDS * 1000);
  }

  function sync(mixer) {
    if (disposed) return;
    const value = normalizeRoomMixer(mixer);
    const time = context.currentTime;
    if (masterLevel !== value.volume) {
      master.gain.setTargetAtTime(value.volume / 100 * .30, time, .08);
      masterLevel = value.volume;
    }
    for (const { value: kind } of AMBIENT_SOUNDS) {
      const volume = value.layers[kind];
      let track = tracks.get(kind);
      if (volume && !track) {
        let buffer = buffers.get(kind);
        if (!buffer) {
          const data = samples(kind, context.sampleRate);
          buffer = context.createBuffer(1, data.length, context.sampleRate);
          buffer.copyToChannel(data, 0);
          buffers.set(kind, buffer);
        }
        const source = context.createBufferSource();
        const filter = context.createBiquadFilter();
        const gain = context.createGain();
        source.buffer = buffer;
        source.loop = true;
        filter.type = "lowpass";
        filter.frequency.value = FILTERS[kind];
        gain.gain.value = 0;
        source.connect(filter).connect(gain).connect(master);
        source.start();
        track = { source, filter, gain, volume: undefined, release: null };
        tracks.set(kind, track);
      }
      if (!track || track.volume === volume) continue;
      cancelRelease(track);
      track.gain.gain.setTargetAtTime(volume / 100 * .7, time, LAYER_FADE_SECONDS);
      track.volume = volume;
      if (volume === 0) releaseAfterFade(kind, track, time);
    }
  }
  async function start(mixer) {
    if (disposed) return;
    sync(mixer);
    await context.resume();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const [kind, track] of tracks) releaseTrack(kind, track);
    buffers.clear();
    try { master.disconnect(); } catch { /* Already disconnected. */ }
    if (context.state !== "closed") void context.close().catch(() => {});
  }
  return { start, sync, dispose };
}
