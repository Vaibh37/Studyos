import { isAndroidCloudAuthEnabled } from "./androidPreview";
import { getNativeAppCheckToken } from "./nativeAppCheck";
export async function getAppCheckToken() {
  return isAndroidCloudAuthEnabled ? getNativeAppCheckToken() : null;
}
