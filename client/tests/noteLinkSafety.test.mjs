import test from 'node:test';
import assert from 'node:assert/strict';
import { isSafeNoteLink } from '../src/services/noteLinkSafety.js';
test('Markdown and pasted notes reject executable and obfuscated URL schemes', () => {
  for (const value of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\nscript:alert(1)', 'data:text/html,unsafe', 'vbscript:run()', 'file:///etc/passwd', 'blob:https://example.test/id', '//attacker.example', '\\attacker.example', 'https://', 'http:\n//example.test', '', null]) assert.equal(isSafeNoteLink(value),false, String(value));
  for (const value of ['https://example.test/page?q=1', 'http://localhost:5173/', 'example.test', '#heading', '/notes']) assert.equal(isSafeNoteLink(value),true,value);
});

test("control characters anywhere inside a link are denied before URL parsing", () => {
  for (const code of [...Array.from({ length: 33 }, (_, i) => i), ...Array.from({ length: 33 }, (_, i) => i + 127)]) {
    const control = String.fromCharCode(code);
    assert.equal(isSafeNoteLink("https://example.test/" + control + "path"), false, String(code));
  }
  assert.equal(isSafeNoteLink("HTTPS://example.test/path"), true);
});

test("reject backslash-obfuscated absolute note links", async () => {
  const { isSafeNoteLink } = await import("../src/services/noteLinkSafety.js");
  assert.equal(isSafeNoteLink("https:\\example.com"),false);
  assert.equal(isSafeNoteLink("https://example.com/path\\other"),false);
  assert.equal(isSafeNoteLink("https://example.com/path"),true);
});

test("allow literal internal source links while denying scheme-relative paths", async () => {
  const { isSafeNoteLink }=await import("../src/services/noteLinkSafety.js");
  assert.equal(isSafeNoteLink("/app/notes?source="+"a".repeat(64)+"&page=1"),true);
  assert.equal(isSafeNoteLink("//untrusted.invalid/notes"),false);
  assert.equal(isSafeNoteLink("#chapter"),true);
});
