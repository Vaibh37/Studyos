// Share URLs must be usable outside this device. Capacitor's local HTTPS
// origin is an internal implementation detail, not a public address.
export const PUBLIC_STUDYOS_ORIGIN = "https://studyos37.space";

export function groupInviteURL(inviteCode) {
  if (typeof inviteCode !== "string" || !/^[a-f0-9]{8}$/i.test(inviteCode)) return "";
  const url = new URL("/app/groups", PUBLIC_STUDYOS_ORIGIN);
  url.searchParams.set("invite", inviteCode.toUpperCase());
  return url.href;
}
