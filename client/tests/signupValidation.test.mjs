import test from "node:test";
import assert from "node:assert/strict";
import { validateSignup, MAX_SIGNUP_NAME_LENGTH } from "../src/services/signupValidation.js";

test("signup rejects blank, huge or non-text names before creating an account", () => {
  for (const name of ["", "   ", null, 42, "x".repeat(50_000)]) {
    assert.throws(() => validateSignup({ name, password: "abc123" }));
  }
  assert.equal(validateSignup({ name: "x".repeat(MAX_SIGNUP_NAME_LENGTH), password: "abc123" }).length, 50);
});
test("signup accepts Unicode names and meaningful passwords containing spaces", () => {
  assert.equal(validateSignup({ name: "  طالب 🧠  ", password: " pass word " }), "طالب 🧠");
  for (const password of ["      ", "\t\t\t\t\t\t", "", "abc", null]) {
    assert.throws(() => validateSignup({ name: "Valid", password }), /password/i);
  }
});

test("registration validates trimmed name and exact password boundaries", async () => {
  const { validateSignup, MAX_SIGNUP_NAME_LENGTH } = await import("../src/services/signupValidation.js");
  assert.equal(validateSignup({name:"  "+"a".repeat(MAX_SIGNUP_NAME_LENGTH)+"  ",password:"abc123"}).length,MAX_SIGNUP_NAME_LENGTH);
  assert.throws(()=>validateSignup({name:"a".repeat(MAX_SIGNUP_NAME_LENGTH+1),password:"abc123"}),/50/);
  for(const password of [123456,["abc123"],"abc12"]) assert.throws(()=>validateSignup({name:"Alice",password}),/password/);
});

test("validate name limit on trimmed input while preserving password whitespace", async () => {
  const {validateSignup}=await import("../src/services/signupValidation.js");
  assert.equal(validateSignup({name:"  "+"a".repeat(50)+"  ",password:" a123 "}),"a".repeat(50));
  assert.throws(()=>validateSignup({name:"a".repeat(51),password:" a123 "}),/50 characters/);
});

test("reject nontext passwords without coercing untrusted objects", async () => {
  const {validateSignup}=await import("../src/services/signupValidation.js");
  assert.throws(()=>validateSignup({name:"Name",password:{toString(){throw Error("should not run")}}}),/at least 6 characters/);
});
