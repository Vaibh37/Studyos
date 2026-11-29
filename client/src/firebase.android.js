// Android credentials are managed only by the native SDK.
import { isAndroidCloudAuthEnabled } from "./services/androidPreview";
import { nativeAuth } from "./services/nativeAuth";
export const auth = isAndroidCloudAuthEnabled ? nativeAuth : Object.freeze({ currentUser: null });
export default null;
