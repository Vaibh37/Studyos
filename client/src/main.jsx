import { lazy, Suspense, useSyncExternalStore } from "react";
import { isAndroidPreview } from "./services/androidPreview";
import { shouldOfferOnboarding } from "./services/onboarding";
import { getNativeTourActive, subscribeNativeTour } from "./services/nativeTourActivity";
import RecoveryBoundary from "./components/RecoveryBoundary";

import {
  createRoot,
} from "react-dom/client";

import {
  BrowserRouter,
  useLocation,
} from "react-router";

import "./index.css";
import { applyTheme, readTheme } from "./services/theme";

import App from "./App.jsx";
import NativeBackBridge from "./components/NativeBackBridge";
import AndroidPermissionSetup from "./components/AndroidPermissionSetup";
import { invalidateStudyData } from "./services/api";
import { installNativeHaptics, installNativeKeyboard, installNativeMemoryPolicy, installNativeAppearance } from "./services/nativeDevice";
import "./styles/mobile/native-app.css";

import {
  AuthProvider,
  useAuth,
} from "./context/AuthContext.jsx";

const StreakFlame = lazy(() => import("./components/StreakFlame.jsx"));
function WorkspaceStreak() {
  const { pathname } = useLocation();
  const { loading, mode, firebaseUser } = useAuth();
  const nativeTourActive = useSyncExternalStore(subscribeNativeTour, getNativeTourActive);
  if (isAndroidPreview && (nativeTourActive || (mode === "guest" && shouldOfferOnboarding(localStorage, null, true)))) return null;
  if (loading || mode === "none" || !/^\/app(?:\/|$)/.test(pathname)) return null;
  return (
    <RecoveryBoundary silent key={mode === "guest" ? "guest" : firebaseUser?.uid}>
      <Suspense fallback={null}><StreakFlame /></Suspense>
    </RecoveryBoundary>
  );
}

// StrictMode remains disabled to avoid duplicate
// development data-loading effects.

applyTheme(readTheme());
installNativeHaptics();
installNativeKeyboard();
installNativeMemoryPolicy(invalidateStudyData);
installNativeAppearance();
if (isAndroidPreview) document.documentElement.dataset.studyosNative = "android";

createRoot(
  document.getElementById("root")
).render(
  <RecoveryBoundary scope="app">
    <BrowserRouter>
      <AuthProvider>
        {isAndroidPreview && <NativeBackBridge />}
        <AndroidPermissionSetup>
          <App />
          <WorkspaceStreak />
        </AndroidPermissionSetup>
      </AuthProvider>
    </BrowserRouter>
  </RecoveryBoundary>
);
