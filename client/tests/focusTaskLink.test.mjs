import test from "node:test";
import assert from "node:assert/strict";
import { createFocusTaskLink } from "../src/services/focusTaskLinkCore.js";

const alice = { uid: "alice" };
const bob = { uid: "bob" };
function fixture(user = alice) {
  const rows = [{ _id: "owned", title: "Private task", completed: false }];
  const guest = { _id: "guest-task", completed: false };
  const calls = [];
  const link = createFocusTaskLink({
    getUser: () => user,
    readAccountTasks: async options => { calls.push(["read", options]); return rows; },
    getGuestTask: async id => { calls.push(["guest", id]); return id === guest._id ? guest : null; },
    updateGuestTask: async (id, changes) => { calls.push(["guest-write", id, changes]); return { ...guest, ...changes }; },
    updateAccountTask: async (id, changes) => { calls.push(["account-write", id, changes]); return { ...rows[0], ...changes }; },
    notify: () => calls.push(["notify"]),
  });
  return { calls, rows, link, changeUser: value => { user = value; } };
}

test("read never writes, missing and completed records never trigger a mutation", async () => {
  const f = fixture();
  assert.equal((await f.link.readFocusTask(false, alice, "owned")).title, "Private task");
  assert.deepEqual(await f.link.completeFocusTask(false, alice, "not-owned"), { missing: true });
  f.rows[0].completed = true;
  assert.deepEqual(await f.link.completeFocusTask(false, alice, "owned"), { completed: true });
  assert(f.calls.every(call => call[0] === "read"));
});

test("explicit account completion patches only the owned ID and notifies after verification", async () => {
  const f = fixture();
  assert.deepEqual(await f.link.completeFocusTask(false, alice, "owned"), { completed: true });
  assert.deepEqual(f.calls, [["read", { fresh: true }], ["account-write", "owned", { completed: true }], ["notify"]]);
});

test("guest storage is isolated and stale identities fail before accessing data", async () => {
  const f = fixture(null);
  await f.link.completeFocusTask(true, null, "guest-task");
  assert.deepEqual(f.calls, [["guest", "guest-task"], ["guest-write", "guest-task", { completed: true }], ["notify"]]);
  f.changeUser(bob);
  await assert.rejects(f.link.completeFocusTask(true, null, "guest-task"), /sign-in changed/);
  await assert.rejects(f.link.completeFocusTask(false, alice, "owned"), /sign-in changed/);
  assert.equal(f.calls.length, 3);
});

test("an account switch during the fresh read prevents a late write", async () => {
  const f = fixture();
  const result = f.link.completeFocusTask(false, alice, "owned");
  f.changeUser(bob);
  await assert.rejects(result, /sign-in changed/);
  assert.deepEqual(f.calls, [["read", { fresh: true }]]);
});

test("completion verifies saved identity and status before notifying the workspace", async () => {
  for (const saved of [null, { _id: "other", completed: true }, { _id: "owned", completed: false }]) {
    let notified = false;
    const link = createFocusTaskLink({
      getUser: () => alice,
      readAccountTasks: async () => [{ _id: "owned", completed: false }],
      updateAccountTask: async () => saved,
      notify: () => { notified = true; },
    });
    await assert.rejects(link.completeFocusTask(false, alice, "owned"), /verify/);
    assert.equal(notified, false);
  }
});

test("skip all task data access for invalid focus references", async () => {
  const f=fixture();
  for (const id of [null, "", "x".repeat(129), {}]) {
   assert.equal(await f.link.readFocusTask(false,alice,id),null);
   assert.deepEqual(await f.link.completeFocusTask(false,alice,id),{missing:true});
  }
  assert.deepEqual(f.calls,[]);
});

test("do not notify workspace after an account switches during completion", async () => {
  let user=alice, notifications=0;
  const link=createFocusTaskLink({ getUser:()=>user,readAccountTasks:async()=>[{_id:"owned"}],updateAccountTask:async()=>{user=bob;return {_id:"owned",completed:true}},notify:()=>notifications++ });
  await assert.rejects(link.completeFocusTask(false,alice,"owned"),/sign-in changed/);
  assert.equal(notifications,0);
});
