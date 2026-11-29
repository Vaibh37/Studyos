import test from "node:test";
import assert from "node:assert/strict";
import { createInviteActions } from "../src/services/inviteActions.js";
import { groupInviteURL } from "../src/services/shareLinks.js";
import { roomInviteURL } from "../src/services/studyRoomLinks.js";

test("native share and copy send the exact displayed public URL, without browser clipboard", async () => {
  const events = [];
  const actions = createInviteActions({
    isAndroid: () => true,
    native: { copy: async data => events.push(["copy", data.url]), share: async data => events.push(["share", data.url]) },
    browser: { clipboard: () => { throw Error("should not use WebView clipboard"); }, canShare: () => false },
  });
  const group = groupInviteURL("A1B2C3D4");
  const room = roomInviteURL("public:quiet");
  assert.equal(actions.canShare(), true);
  await actions.copy(group);
  await actions.share(group, "Join group");
  await actions.copy(room);
  assert.deepEqual(events, [["copy", group], ["share", group], ["copy", room]]);
  for (const bad of ["https://localhost/app/groups?invite=A1B2C3D4", group + "&x=1", group + "\n", "", null]) {
    await assert.rejects(actions.copy(bad), /Invalid StudyOS invitation/);
    await assert.rejects(actions.share(bad, "Bad"), /Invalid StudyOS invitation/);
  }
  assert.equal(events.length, 3);
});

test("browser fallback uses web APIs and propagates copy errors", async () => {
  const calls = [];
  const url = groupInviteURL("a1b2c3d4");
  const actions = createInviteActions({
    isAndroid: () => false, native: {},
    browser: { clipboard: () => ({ writeText: async value => calls.push(value) }), share: async data => calls.push(data), canShare: () => true },
  });
  await actions.copy(url);
  await actions.share(url, "Invite");
  assert.deepEqual(calls, [url, { title: "Invite", url }]);
  const failure = createInviteActions({isAndroid: () => true, native: {copy: async () => {throw Error("Clipboard unavailable");}}, browser: {}});
  await assert.rejects(failure.copy(url), /Clipboard unavailable/);
});
