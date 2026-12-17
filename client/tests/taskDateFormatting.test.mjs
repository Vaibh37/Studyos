import test from "node:test";
import assert from "node:assert/strict";
import { formatTaskDueDate } from "../src/services/taskLibrary.js";

test("task due date formatting keeps UTC deadlines and follows changes of locale", () => {
  for (const locale of ["en-IN", "fr-FR", "ja-JP", "ar-EG", "th-TH", "en-US-u-ca-hebrew", undefined, ["de-DE", "en-IN"], "en-IN"]) {
    for (const value of ["2026-12-10", "2026-12-10T23:59:59-05:00", new Date("2027-01-01"), null, "", 0, "invalid"]) {
      const date = new Date(value);
      const expected = !value || Number.isNaN(date.getTime()) ? "" :
        date.toLocaleDateString(locale, { timeZone: "UTC", day: "numeric", month: "short" });
      assert.equal(formatTaskDueDate(value, locale), expected);
    }
  }
  assert.throws(() => formatTaskDueDate("2026-12-10", "invalid_locale"), RangeError);
  assert.equal(formatTaskDueDate("2026-12-10", "en-IN"), "10 Dec");
});

test("keep nonexistent task dates blank instead of formatting invalid dates", async () => {
  const { formatTaskDueDate } = await import("../src/services/taskLibrary.js");
  for (const value of [null, undefined, "", "not-a-date"]) assert.equal(formatTaskDueDate(value, "en-IN"), "");
  assert.notEqual(formatTaskDueDate("2026-12-17", "en-IN"), "");
});
