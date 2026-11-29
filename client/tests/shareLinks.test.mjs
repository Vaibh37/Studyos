import test from "node:test";
import assert from "node:assert/strict";
import { groupInviteURL, PUBLIC_STUDYOS_ORIGIN } from "../src/services/shareLinks.js";
import { roomInviteURL } from "../src/services/studyRoomLinks.js";

test("external group and room invitations never expose the Capacitor localhost origin", () => {
  assert.equal(PUBLIC_STUDYOS_ORIGIN, "https://studyos37.space");
  assert.equal(groupInviteURL("a1b2c3d4"), "https://studyos37.space/app/groups?invite=A1B2C3D4");
  assert.equal(new URL(roomInviteURL("public:library")).origin, PUBLIC_STUDYOS_ORIGIN);
  for (const bad of [null, undefined, "", "ABC", "123456789", "12345678&invite=FFFFFFFF", "https://localhost", {}, "12345678\n"]) {
    assert.equal(groupInviteURL(bad), "");
  }
});
