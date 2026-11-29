import { registerPlugin } from "@capacitor/core";
import { createNativeAppCheckRuntime } from "./nativeAppCheckRuntime";
const runtime = createNativeAppCheckRuntime(registerPlugin("FirebaseAppCheck"));
export const initializeNativeAppCheck = runtime.initialize;
export const getNativeAppCheckToken = runtime.getToken;
