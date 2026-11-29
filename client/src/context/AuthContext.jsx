import { focusScope, setNativeFocusScope } from "../services/nativeFocus";
import { isAndroidPreview, isAndroidCloudAuthEnabled, isOfflineAndroidPreview, requireCloudAuth } from "../services/androidPreview";
import { requestOnboarding, shouldOfferOnboarding } from "../services/onboarding";
import { validateSignup } from "../services/signupValidation";
import { noteDrafts, GUEST_DRAFT_SCOPE } from "../services/noteDrafts";
import { RecoveryPanel } from "../components/RecoveryBoundary";
import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  getAdditionalUserInfo,
  onAuthStateChanged,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from "../services/webAuthSdk";

import {
  auth,
} from "../firebase";

import { disconnectSocket, disconnectObsoleteSocket } from "../socket";
import { writeRoomSelection } from "../services/roomAmbience";
import { getAppCheckToken } from "../services/appCheck";
import { setStudyDataScope } from "../services/api";
import { canSpeculate, getStartupPage, loadWorkspacePage } from "../services/routePreload";

import {
  requestGoogleAccessToken,
} from "../services/googleIdentity";


const AuthContext =
  createContext(
    null
  );

const GUEST_KEY = "studyos_guest_mode";
function readGuestMode() {
  try { return localStorage.getItem(GUEST_KEY) === "true"; }
  catch { return false; }
}
function rememberGuestMode(enabled) {
  try {
    if (enabled) localStorage.setItem(GUEST_KEY, "true");
    else localStorage.removeItem(GUEST_KEY);
  } catch { /* Private browsing or disabled storage: retain in-memory state. */ }
}

// =========================================================
// APP PRELOAD
// =========================================================

const preloadStudyApp = (user, guest = false, restored = false) => {
  if (isAndroidPreview) {
    if (!restored || shouldOfferOnboarding(localStorage, user, guest)) return Promise.resolve();
  } else if (!canSpeculate()) return Promise.resolve();
  const pathname = window.location.pathname;
  const requested = pathname.split("/").filter(Boolean);
  const page = requested[0] === "app" && requested[1] ? requested[1] : getStartupPage();
  // Start shell and the actual destination together, rather than always
  // requesting Dashboard even if the user's startup page is different.
  return Promise.allSettled([
    import("../pages/StudyApp"),
    loadWorkspacePage(page),
  ]);
};

export function AuthProvider({
  children,
}) {
  const [
    firebaseUser,
    setFirebaseUser,
  ] = useState(
    null
  );

  const [
    guestMode,
    setGuestMode,
  ] = useState(
    () =>
      readGuestMode()
  );

  const [
    loading,
    setLoading,
  ] = useState(true);
  const [authError, setAuthError] = useState(false);
  // Firebase's observer can render the workspace before the credential
  // promise returns. Notify an already-mounted shell when a new account
  // is confirmed, using the SDK's actual new-user result.
  const [onboardingRevision, setOnboardingRevision] = useState(0);
  const requestNewAccountTour = user => {
    if (requestOnboarding(localStorage, user)) setOnboardingRevision(value => value + 1);
  };

  // =======================================================
  // ACCEPT FIREBASE USER
  // =======================================================

  const acceptFirebaseUser =
    (
      user
    ) => {
      disconnectObsoleteSocket(user);
      // Authenticated workspaces need App Check; warm it alongside the route
      // chunks, not on the public homepage or in a local-only guest session.
      if (window.location.pathname === "/" || window.location.pathname === "/get-started" ||
          /^\/app(?:\/|$)/.test(window.location.pathname)) void getAppCheckToken().catch(() => {});
      noteDrafts.activate(user);
      rememberGuestMode(false);

      setGuestMode(
        false
      );

      setFirebaseUser(
        user
      );
    };

  // =======================================================
  // SESSION RESTORE
  // =======================================================

  useEffect(
    () => {
      if (isOfflineAndroidPreview) {
        const guest = readGuestMode();
        setStudyDataScope(null);
        noteDrafts.activate(guest ? GUEST_DRAFT_SCOPE : null);
        if (guest) preloadStudyApp(null, true, true);
        setLoading(false);
        return;
      }
      const timer = window.setTimeout(() => setAuthError(true), 25_000);
      const observe = isAndroidCloudAuthEnabled ? auth.observe : (next, error) => onAuthStateChanged(auth, next, error);
      const unsubscribe =
        observe(
          (
            user
          ) => {
            window.clearTimeout(timer);
            setAuthError(false);
            setStudyDataScope(user);
            if (
              user
            ) {
              acceptFirebaseUser(
                user
              );

              if (window.location.pathname === "/" || /^\/app(?:\/|$)/.test(window.location.pathname)) preloadStudyApp(user, false, true);
            } else {
              const guest = readGuestMode();
              noteDrafts.activate(guest ? GUEST_DRAFT_SCOPE : null);
              if (guest && (window.location.pathname === "/" || /^\/app(?:\/|$)/.test(window.location.pathname))) preloadStudyApp(null, true, true);
              disconnectSocket();
              setFirebaseUser(
                null
              );
            }

            setLoading(
              false
            );
          },
          () => {
            window.clearTimeout(timer);
            setAuthError(true);
          }
        );

      return () => { window.clearTimeout(timer); unsubscribe(); };
    },
    []
  );

  // Hide native notifications and widget data immediately on account changes.
  useEffect(() => {
    if (!loading && !authError) void setNativeFocusScope(focusScope(guestMode, firebaseUser?.uid));
  }, [loading, authError, guestMode, firebaseUser?.uid]);

  // =======================================================
  // GOOGLE LOGIN — GIS -> FIREBASE CREDENTIAL
  // =======================================================

  const loginWithGoogle =
    async () => {
      requireCloudAuth();
      preloadStudyApp();

      if (isAndroidCloudAuthEnabled) {
        const result = await auth.loginGoogle();
        if (result.additionalUserInfo?.isNewUser) requestNewAccountTour(result.user);
        acceptFirebaseUser(result.user);
        return result.user;
      }
      const accessToken =
        await requestGoogleAccessToken();

      const firebaseCredential =
        GoogleAuthProvider
          .credential(
            null,
            accessToken
          );

      const result =
        await signInWithCredential(
          auth,
          firebaseCredential
        );

      if (getAdditionalUserInfo(result)?.isNewUser) requestNewAccountTour(result.user);
      acceptFirebaseUser(
        result.user
      );

      return result.user;
    };

  // =======================================================
  // EMAIL REGISTER
  // =======================================================

  const registerWithEmail =
    async ({
      name,
      email,
      password,
    }) => {
      requireCloudAuth();
      const cleanName = validateSignup({ name, password });
      preloadStudyApp();

      if (isAndroidCloudAuthEnabled) {
        const result = await auth.registerEmail(email.trim(), password, cleanName);
        requestNewAccountTour(result.user);
        acceptFirebaseUser(result.user);
        return result.user;
      }
      const result =
        await createUserWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );

      requestNewAccountTour(result.user);

      if (
        cleanName
      ) {
        await updateProfile(
          result.user,
          {
            displayName:
              cleanName,
          }
        );
      }

      acceptFirebaseUser(
        result.user
      );

      return result.user;
    };

  // =======================================================
  // EMAIL LOGIN
  // =======================================================

  const loginWithEmail =
    async ({
      email,
      password,
    }) => {
      requireCloudAuth();
      preloadStudyApp();

      if (isAndroidCloudAuthEnabled) {
        const result = await auth.loginEmail(email.trim(), password);
        acceptFirebaseUser(result.user);
        return result.user;
      }
      const result =
        await signInWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );

      acceptFirebaseUser(
        result.user
      );

      return result.user;
    };

  // =======================================================
  // GUEST
  // =======================================================

  const continueAsGuest =
    async () => {
      if (auth.currentUser?.uid) writeRoomSelection(sessionStorage, auth.currentUser.uid, null);
      disconnectSocket();
      preloadStudyApp();

      if (
        auth.currentUser
      ) {
        await (isAndroidCloudAuthEnabled ? auth.signOut() : signOut(auth));
      }

      await setNativeFocusScope("guest");
      requestOnboarding(localStorage, null, true);
      if (isAndroidPreview) preloadStudyApp(null, true, true);
      rememberGuestMode(true);
      noteDrafts.activate(GUEST_DRAFT_SCOPE);

      setFirebaseUser(
        null
      );

      setGuestMode(
        true
      );
    };

  // =======================================================
  // LOGOUT
  // =======================================================

  const logout =
    async () => {
      if (auth.currentUser?.uid) writeRoomSelection(sessionStorage, auth.currentUser.uid, null);
      disconnectSocket();
      rememberGuestMode(false);

      setGuestMode(
        false
      );

      if (
        auth.currentUser
      ) {
        await (isAndroidCloudAuthEnabled ? auth.signOut() : signOut(auth));
      }

      await setNativeFocusScope("");
      noteDrafts.activate(null);
      setFirebaseUser(
        null
      );
    };

  // =======================================================
  // TOKEN
  // =======================================================

  const getIdToken =
    async () => {
      if (
        !auth.currentUser
      ) {
        return null;
      }

      return auth.currentUser
        .getIdToken();
    };

  // =======================================================
  // MODE
  // =======================================================

  const mode =
    firebaseUser
      ? "authenticated"
      : guestMode
        ? "guest"
        : "none";

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,

        onboardingRevision,

        guestMode,

        loading,

        mode,

        isGuest:
          guestMode,

        isAuthenticated:
          Boolean(
            firebaseUser
          ),

        loginWithGoogle,

        registerWithEmail,

        loginWithEmail,

        continueAsGuest,

        logout,

        getIdToken,

        preloadStudyApp,
      }}
    >
      {authError ? <RecoveryPanel scope="app" authFailure /> : children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context =
    useContext(
      AuthContext
    );

  if (!context) {
    throw new Error(
      "useAuth must be used inside AuthProvider"
    );
  }

  return context;
}
