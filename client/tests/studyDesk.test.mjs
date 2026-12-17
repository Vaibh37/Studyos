import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_DESK, DESK_CHOICES, normalizeDesk, readDesk, writeDesk, sameDeskVisualProps } from "../src/services/studyDesk.js";

test("desk preferences reject unrecognized fields and locked accessories", () => {
  assert.deepEqual(normalizeDesk({ activity: "<script>", accessory: "bonsai", encouragement: "yes", progress: 10 }, 3), DEFAULT_DESK);
  assert.equal(normalizeDesk({ accessory: "plant" }, 2).accessory, "books");
  assert.equal(normalizeDesk({ accessory: "plant" }, 3).accessory, "plant");
  assert.equal(normalizeDesk({ accessory: "bonsai" }, 10).accessory, "bonsai");
});
test("desk preferences are scoped by account, recover from invalid storage, and can retain unlocked choices", () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  writeDesk(storage, "alice", { character: "long", accessory: "bonsai", encouragement: true });
  assert.equal(readDesk(storage, "alice").accessory, "bonsai");
  assert.equal(readDesk(storage, "alice").character, "long");
  assert.deepEqual(readDesk(storage, "bob"), DEFAULT_DESK);
  values.set("studyos_desk:alice", "broken");
  assert.deepEqual(readDesk(storage, "alice"), DEFAULT_DESK);
});

test("desk art stays memoized across ticks and equivalent presence snapshots", () => {
  const previous = { status: "running", appearance: DEFAULT_DESK };
  assert.equal(sameDeskVisualProps(previous, { ...previous }), true);
  assert.equal(sameDeskVisualProps(previous, { ...previous, appearance: { ...DEFAULT_DESK } }), true);
  assert.equal(sameDeskVisualProps(previous, { ...previous, appearance: { ...DEFAULT_DESK, encouragement: true } }), true);
  assert.equal(sameDeskVisualProps({ status: "idle" }, { status: "idle", appearance: {} }), true);
});

test("desk art redraws when any visual choice or focus status changes", () => {
  const previous = { status: "running", appearance: DEFAULT_DESK };
  for (const [field, choices] of Object.entries(DESK_CHOICES)) {
    for (const { value } of choices) {
      if (value === DEFAULT_DESK[field]) continue;
      assert.equal(sameDeskVisualProps(previous, { ...previous, appearance: { ...DEFAULT_DESK, [field]: value } }), false, `${field}: ${value}`);
    }
  }
  for (const status of ["paused", "idle", undefined]) {
    assert.equal(sameDeskVisualProps(previous, { ...previous, status }), false);
  }
  assert.equal(sameDeskVisualProps(previous, { status: "running" }), false);
});

test("avoid reading account desk preferences without an identity", async () => {
  const { readDesk, writeDesk, DEFAULT_DESK } = await import("../src/services/studyDesk.js");
  const storage={getItem:()=>JSON.stringify({character:"long",lamp:"round",activity:"typing",accessory:"bonsai",encouragement:true}),setItem:()=>assert.fail("anonymous write")};
  assert.deepEqual(readDesk(storage,null),DEFAULT_DESK);
  assert.deepEqual(readDesk(storage,undefined),DEFAULT_DESK);
  assert.equal(readDesk(storage,"user").character,"long");
  writeDesk(storage,null,{character:"long"});
});

test("tolerate inaccessible optional desk preference writes", async () => {
  const { writeDesk, readDesk, DEFAULT_DESK }=await import("../src/services/studyDesk.js");
  const storage={getItem(){throw Error("blocked")},setItem(){throw Error("blocked")}};
  assert.doesNotThrow(()=>writeDesk(storage,"uid",{accessory:"plant"}));
  assert.deepEqual(readDesk(storage,"uid"),DEFAULT_DESK);
});

test("do not share mutable default desk appearance objects", async () => {
  const { normalizeDesk, DEFAULT_DESK }=await import("../src/services/studyDesk.js");
  const first=normalizeDesk(undefined);first.lamp="round";
  assert.equal(normalizeDesk(undefined).lamp,"angle");
  assert.equal(DEFAULT_DESK.lamp,"angle");
});
