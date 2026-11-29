const ANDROID_ORIGIN = "https://localhost";

// Explicit opt-in with the enrolled Firebase Android App ID. An origin is
// not an identity proof; the corresponding App Check token is verified below.
function androidAppId() {
  const value = process.env.STUDYOS_ANDROID_APP_ID || "";
  return /^1:\d+:android:[a-f0-9]+$/i.test(value) ? value : null;
}
module.exports = { ANDROID_ORIGIN, androidAppId };
