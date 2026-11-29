import test from "node:test";
import assert from "node:assert/strict";
import { createNativeAuthRuntime } from "../src/services/nativeAuthRuntime.js";
const account = uid => ({ uid, email: uid+"@example.test", providerData: [{providerId:"password"}] });
function fixture(initial = null) {
  let user = initial, listener;
  const sdk = {
    async getCurrentUser() { return { user }; },
    async addListener(_name, fn) { listener = fn; fn({user}); return {remove: async () => { listener = null; }}; },
    async getIdToken({forceRefresh}) { return { token: user.uid + (forceRefresh ? "-fresh" : "-cached") }; },
    async signInWithEmailAndPassword() { user = account("email"); listener?.({user}); return {user}; },
    async signInWithGoogle(options) { assert.equal(options.skipNativeAuth, false); user = account("google"); listener?.({user}); return {user, additionalUserInfo:{isNewUser:true}}; },
    async createUserWithEmailAndPassword() { user = account("new"); listener?.({user}); return {user}; },
    async updateProfile({displayName}) { user = {...user,displayName}; },
    async signOut() { user = null; listener?.({user}); },
  };
  return { sdk, setUser(value) { user = value; listener?.({user}); } };
}
test("native restore, registration, Google and email sign-in, stable identity, and offline sign-out", async () => {
  const { sdk, setUser } = fixture(account("restored"));
  const prepared = [];
  const auth = createNativeAuthRuntime(sdk, async signIn => prepared.push(Boolean(signIn)));
  const seen = [];
  const stop = auth.observe(user => seen.push(user), error => assert.fail(error));
  await new Promise(resolve => setImmediate(resolve));
  const restored = auth.currentUser;
  assert.equal(restored.uid,"restored");
  assert.equal(await restored.getIdToken(true), "restored-fresh");
  setUser({...account("restored"), displayName:"Updated"});
  assert.equal(auth.currentUser, restored);
  assert.equal(restored.displayName, "Updated");
  const google = await auth.loginGoogle();
  assert.equal(google.user.uid,"google");
  assert.equal(google.additionalUserInfo.isNewUser,true);
  await assert.rejects(restored.getIdToken(), /sign-in changed/i);
  const email = await auth.loginEmail("email@example.test","fixture");
  assert.equal(email.user.uid,"email");
  const registered = await auth.registerEmail("new@example.test","fixture","New");
  assert.equal(registered.user.displayName,"New");
  assert.equal(auth.currentUser,registered.user);
  await auth.signOut();
  assert.equal(auth.currentUser,null);
  assert.equal(seen.at(-1),null);
  assert.deepEqual(prepared,[false,true,true,true]);
  await assert.rejects(registered.user.getIdToken(), /sign-in changed/i);
  stop();
});
test("native token cannot escape across an in-flight account switch", async () => {
  const { sdk, setUser } = fixture(account("a"));
  let resolveToken, startToken;
  const started = new Promise(resolve => {startToken = resolve;});
  sdk.getIdToken = () => { startToken(); return new Promise(resolve => {resolveToken = resolve;}); };
  const auth = createNativeAuthRuntime(sdk);
  const stop = auth.observe(() => {});
  await new Promise(resolve => setImmediate(resolve));
  const request = auth.currentUser.getIdToken();
  await started;
  setUser(account("b"));
  resolveToken({token:"old-token"});
  await assert.rejects(request,/sign-in changed/i);
  assert.equal(auth.currentUser.uid,"b");
  stop();
});
test("attestation failure prevents sign-in and does not prevent sign-out", async () => {
  const { sdk } = fixture(account("a"));
  const auth = createNativeAuthRuntime(sdk, async signIn => { if (signIn) throw Error("attestation unavailable"); });
  const stop = auth.observe(() => {});
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(auth.loginGoogle(),/attestation unavailable/);
  assert.equal(auth.currentUser.uid,"a");
  await auth.signOut();
  assert.equal(auth.currentUser,null);
  stop();
});
test("simultaneous native ID token requests share bridge work but force refresh is separate", async () => {
  const { sdk } = fixture(account("a"));
  const original = sdk.getIdToken;
  const calls = [];
  sdk.getIdToken = async options => { calls.push(options.forceRefresh); return original(options); };
  const auth = createNativeAuthRuntime(sdk);
  const stop = auth.observe(() => {});
  await new Promise(resolve => setImmediate(resolve));
  const user = auth.currentUser;
  assert.deepEqual(await Promise.all([user.getIdToken(), user.getIdToken(), user.getIdToken(true)]), ["a-cached", "a-cached", "a-fresh"]);
  assert.deepEqual(calls, [false, true]);
  await user.getIdToken();
  assert.deepEqual(calls, [false, true, false]);
  stop();
});
