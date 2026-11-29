import {
  initializeApp,
} from "firebase/app";

import {
  browserLocalPersistence,
  indexedDBLocalPersistence,
  inMemoryPersistence,
  initializeAuth,
  TwitterAuthProvider,
} from "firebase/auth";

import { isAndroidPreview, isAndroidCloudAuthEnabled } from "./services/androidPreview";
import { nativeAuth } from "./services/nativeAuth";

// =========================================================
// FIREBASE CONFIG
// =========================================================

// The native Android app uses its own Firebase SDK configuration. Its WebView
// never initializes a web Firebase authentication session.
const firebaseConfig = isAndroidPreview ? {
  apiKey: "studyos-local-preview-not-a-real-key",
  projectId: "studyos-local-preview",
  appId: "studyos-local-preview",
} : {
  apiKey:
    import.meta.env
      .VITE_FIREBASE_API_KEY,

  authDomain:
    import.meta.env
      .VITE_FIREBASE_AUTH_DOMAIN,

  projectId:
    import.meta.env
      .VITE_FIREBASE_PROJECT_ID,

  storageBucket:
    import.meta.env
      .VITE_FIREBASE_STORAGE_BUCKET,

  messagingSenderId:
    import.meta.env
      .VITE_FIREBASE_MESSAGING_SENDER_ID,

  appId:
    import.meta.env
      .VITE_FIREBASE_APP_ID,
};

// =========================================================
// APP
// =========================================================

const app =
  initializeApp(
    firebaseConfig
  );

// =========================================================
// AUTH
//
// Google popup handling is now done by Google Identity
// Services, so Firebase does not need its popup resolver.
// =========================================================

export const auth = isAndroidCloudAuthEnabled ? nativeAuth :
  initializeAuth(
    app,
    {
      persistence: isAndroidPreview ? inMemoryPersistence : [
        browserLocalPersistence,
        indexedDBLocalPersistence,
      ],
    }
  );

// Reserved for future use.
export const xProvider = new TwitterAuthProvider();

export default app;
