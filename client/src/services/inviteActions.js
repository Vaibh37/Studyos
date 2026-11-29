import { Capacitor, registerPlugin } from "@capacitor/core";

const publicInvite = /^https:\/\/studyos37\.space\/app\/(?:groups\?invite=[A-F0-9]{8}|study-rooms\?room=(?:public%3A(?:quiet|library|cloud|night)|group%3A[a-f0-9]{24}))$/;
const nativeInvite = registerPlugin("StudyOSInvite");

export function createInviteActions({ isAndroid, native, browser }) {
  const validate = url => {
    if (typeof url !== "string" || !publicInvite.test(url)) throw new Error("Invalid StudyOS invitation");
  };
  return {
    async copy(url) {
      validate(url);
      if (isAndroid()) return native.copy({ url });
      return browser.clipboard().writeText(url);
    },
    async share(url, title) {
      validate(url);
      if (isAndroid()) return native.share({ url });
      return browser.share({ title, url });
    },
    canShare() {
      return isAndroid() || browser.canShare();
    },
  };
}

const actions = createInviteActions({
  isAndroid: () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android",
  native: nativeInvite,
  browser: {
    clipboard: () => navigator.clipboard,
    share: data => navigator.share(data),
    canShare: () => typeof navigator !== "undefined" && typeof navigator.share === "function",
  },
});
export const copyPublicInvite = actions.copy;
export const sharePublicInvite = actions.share;
export const canSharePublicInvite = actions.canShare;
