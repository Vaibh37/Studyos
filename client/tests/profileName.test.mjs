import test from "node:test";
import assert from "node:assert/strict";
import { readProfileName, writeProfileName, clearProfileName, profileNameKey } from "../src/services/profileName.js";

const memory = () => {
  const items = new Map();
  return {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: key => items.delete(key),
  };
};
const alice = { uid: "alice", displayName: "Alice" };
const bob = { uid: "bob", displayName: "Bob" };
test("legacy or another account's profile name never crosses identity boundaries", () => {
  const storage = memory();
  storage.setItem("studyos_name", "Unscoped private name");
  assert.equal(readProfileName(storage, alice), "Alice");
  assert.equal(readProfileName(storage, bob), "Bob");
  assert.equal(readProfileName(storage, null, true), "");
  writeProfileName(storage, alice, false, "Alice's private greeting");
  writeProfileName(storage, bob, false, "Bob's greeting");
  writeProfileName(storage, null, true, "Guest greeting");
  assert.equal(readProfileName(storage, alice), "Alice's private greeting");
  assert.equal(readProfileName(storage, bob), "Bob's greeting");
  assert.equal(readProfileName(storage, null, true), "Guest greeting");
  assert.equal(readProfileName(storage, null), "");
  assert.equal(profileNameKey(null, false), null);
});
test("reset/removal affects only the owner and blank names stay intentionally blank", () => {
  const storage = memory();
  writeProfileName(storage, alice, false, "");
  writeProfileName(storage, bob, false, "B");
  assert.equal(readProfileName(storage, alice), "");
  clearProfileName(storage, alice);
  assert.equal(readProfileName(storage, alice), "Alice");
  assert.equal(readProfileName(storage, bob), "B");
  assert.equal(readProfileName(storage, { uid: "new-alice", displayName: "Alice" }), "Alice");
});

test("unavailable storage falls back to the signed-in name and missing identity never accesses storage", () => {
  const unavailable = {
    getItem() { throw new Error("Storage disabled"); },
    setItem() { assert.fail("unscoped write"); },
    removeItem() { assert.fail("unscoped removal"); },
  };
  assert.equal(readProfileName(unavailable, { uid: "alice", displayName: "  Alice  " }), "Alice");
  assert.equal(readProfileName(unavailable, null, true), "");
  writeProfileName(unavailable, null, false, "private");
  clearProfileName(unavailable, null, false);
  const storage = memory();
  writeProfileName(storage, alice, false, "  " + "a".repeat(60) + "  ");
  assert.equal(readProfileName(storage, alice), "a".repeat(50));
});

test("preserve whole Unicode code points when truncating saved profile names", async () => {
  const storage=memory();
  writeProfileName(storage,alice,false,"a".repeat(49)+"🦊");
  const result=readProfileName(storage,alice);
  assert.equal(result,"a".repeat(49));
  assert.equal(result.isWellFormed(),true);
});

test("normalize null custom names without borrowing names from other identities", async () => {
  const storage=memory();
  writeProfileName(storage,alice,false,null);
  assert.equal(readProfileName(storage,alice),"");
  assert.equal(readProfileName(storage,bob),"Bob");
});

test("show a safe fallback when provider display name is not a string", async () => {
  const storage=memory();
  assert.equal(readProfileName(storage,{uid:"bad",displayName:123}),"");
  assert.equal(readProfileName(storage,{uid:"ok",displayName:"  Name  "}),"Name");
});
