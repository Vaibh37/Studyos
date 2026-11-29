import NativeAuthScreen from "../components/NativeAuthScreen";
import { isAndroidPreview, isOfflineAndroidPreview } from "../services/androidPreview";
import { isLightTheme, readTheme, saveTheme } from "../services/theme";
import { loadGoogleIdentity } from "../services/googleIdentity";
import { canSpeculate } from "../services/routePreload";
import { MAX_SIGNUP_NAME_LENGTH } from "../services/signupValidation";
import {
  useEffect,
  useState,
  useRef,
} from "react";

import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  GraduationCap,
  Mail,
  Moon,
  Sun,
  UserRound,
} from "../components/icons";

import {
  Link,
} from "react-router";

import {
  useAuth,
} from "../context/AuthContext";

function Welcome() {
  const {
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    continueAsGuest,
  } = useAuth();

  // Login is the only screen that needs the Google Identity SDK. Delay
  // speculative network work until the sign-in controls have rendered.
  useEffect(() => {
    if (isAndroidPreview || !canSpeculate()) return;
    const warm = () => void loadGoogleIdentity().catch(() => {});
    if ("requestIdleCallback" in window) {
      const idle = window.requestIdleCallback(warm, { timeout: 1500 });
      return () => window.cancelIdleCallback(idle);
    }
    const timer = window.setTimeout(warm, 250);
    return () => window.clearTimeout(timer);
  }, []);

  const [
    emailMode,
    setEmailMode,
  ] = useState(null);

  const [
    name,
    setName,
  ] = useState("");

  const [
    email,
    setEmail,
  ] = useState("");

  const [
    password,
    setPassword,
  ] = useState("");

  const [
    showPassword,
    setShowPassword,
  ] = useState(false);

  const [
    working,
    setWorking,
  ] = useState(false);

  // React state disables the button; the ref also closes the gap before
  // the next render if two submit events arrive back-to-back.
  const emailSubmitInFlight = useRef(false);

  const [
    error,
    setError,
  ] = useState("");

  const [
    theme,
    setTheme,
  ] = useState(readTheme);

  useEffect(() => {
    saveTheme(theme);
  }, [theme]);

  const getFriendlyError = (
    firebaseError
  ) => {
    const code =
      firebaseError?.code || "";

    if (
      code.includes(
        "popup-closed"
      )
    ) {
      return "Sign-in window was closed.";
    }

    if (
      code.includes(
        "email-already-in-use"
      )
    ) {
      return "An account already exists with this email.";
    }

    if (
      ["invalid-credential", "wrong-password", "user-not-found", "invalid-login-credentials"].some(
        value => code.includes(value)
      )
    ) {
      return "Email or password is incorrect.";
    }

    if (
      code.includes(
        "invalid-email"
      )
    ) {
      return "Enter a valid email address.";
    }

    if (
      code.includes(
        "weak-password"
      )
    ) {
      return "Choose a stronger password.";
    }

    if (code.includes("network-request-failed")) {
      return "Could not reach the sign-in service. Check your connection and try again.";
    }
    if (code.includes("too-many-requests")) {
      return "Too many attempts. Please wait and try again.";
    }

    return (
      firebaseError?.message ||
      "Something went wrong."
    );
  };

  const handleGoogle =
    async () => {
      try {
        setWorking(true);
        setError("");

        await loginWithGoogle();
      } catch (firebaseError) {
        console.error(
          "Google login failed:",
          firebaseError
        );

        setError(
          getFriendlyError(
            firebaseError
          )
        );
      } finally {
        setWorking(false);
      }
    };

  const handleEmail =
    async (event) => {
      event.preventDefault();

      if (working || emailSubmitInFlight.current) {
        return;
      }
      emailSubmitInFlight.current = true;

      try {
        setWorking(true);
        setError("");

        if (
          emailMode ===
          "register"
        ) {
          await registerWithEmail({
            name,
            email,
            password,
          });
        } else {
          await loginWithEmail({
            email,
            password,
          });
        }
      } catch (firebaseError) {
        console.error(
          "Email auth failed:",
          firebaseError
        );

        setError(
          getFriendlyError(
            firebaseError
          )
        );
      } finally {
        emailSubmitInFlight.current = false;
        setWorking(false);
      }
    };

  const handleGuest =
    async () => {
      try {
        setWorking(true);
        setError("");

        await continueAsGuest();
      } catch (guestError) {
        console.error(
          "Guest mode failed:",
          guestError
        );

        setError(
          "Couldn't start guest mode."
        );
      } finally {
        setWorking(false);
      }
    };

  if (isAndroidPreview) return <NativeAuthScreen
    emailMode={emailMode} selectEmailMode={mode => { setError(""); setShowPassword(false); setEmailMode(mode); }}
    name={name} setName={setName} email={email} setEmail={setEmail} password={password} setPassword={setPassword}
    showPassword={showPassword} setShowPassword={setShowPassword} working={working} error={error}
    theme={theme} setTheme={setTheme} onGoogle={handleGoogle} onEmail={handleEmail} onGuest={handleGuest} />;

  return (
    <main className="auth-v2-page">

      <div
        className="auth-v2-grid"
        aria-hidden="true"
      />

      <header className="auth-v2-topbar">

        {!isAndroidPreview && <Link
          to="/"
          className="auth-v2-home-link"
        >
          <ArrowLeft
            size={15}
          />

          Back to StudyOS
        </Link>}

        <button
          type="button"
          className="auth-v2-theme-toggle"
          aria-label={
            !isLightTheme(theme)
              ? "Switch to light theme"
              : "Switch to dark theme"
          }
          onClick={() =>
            setTheme(
              (current) =>
                !isLightTheme(current)
                  ? "light"
                  : "dark"
            )
          }
        >
          {!isLightTheme(theme) ? (
            <Sun
              size={17}
            />
          ) : (
            <Moon
              size={17}
            />
          )}
        </button>

      </header>

      <section className="auth-v2-layout">

        <div className="auth-v2-intro">

          <div className="auth-v2-brand">

            <span className="auth-v2-brand-mark">
              <GraduationCap
                size={21}
              />
            </span>

            <span>
              StudyOS
            </span>

          </div>

          <div className="auth-v2-intro-copy">

            <span className="auth-v2-eyebrow">
              YOUR STUDY SYSTEM
            </span>

            <h1>
              Turn plans into
              <span>
                actual progress.
              </span>
            </h1>

            <p>
              Organize the work,
              focus on what matters,
              and keep a clear view
              of where your study time
              actually goes.
            </p>

          </div>

          <div className="auth-v2-flow">
            <span>
              Plan
            </span>

            <span
              aria-hidden="true"
            >
              →
            </span>

            <span>
              Focus
            </span>

            <span
              aria-hidden="true"
            >
              →
            </span>

            <span>
              Review
            </span>
          </div>

          <div className="auth-v2-intro-note">

            <span className="auth-v2-status-dot" />

            Guest mode is available.
            No account required to start.

          </div>

        </div>

        <div className="auth-v2-panel-wrap">

          <div className="auth-v2-panel">

            {!emailMode ? (
              <>

                <div className="auth-v2-panel-heading">

                  <span className="auth-v2-panel-kicker">
                    {isAndroidPreview ? "ANDROID PREVIEW" : "ENTER STUDYOS"}
                  </span>

                  <h2>
                    {isAndroidPreview ? "Your workspace awaits." : "Choose how you want to continue."}
                  </h2>

                  <p>
                    {isOfflineAndroidPreview ? "Try StudyOS offline. Cloud accounts and live collaboration are coming in a later Android build." : "Sign in for cloud persistence, or start locally as a guest."}
                  </p>

                </div>

                {error && (
                  <div className="auth-v1-error" role="alert">
                    {error}
                  </div>
                )}

                {!isOfflineAndroidPreview && <>
                <div className="auth-v2-provider-stack">

                  <button
                    type="button"
                    className="auth-v1-provider"
                    disabled={
                      working
                    }
                    onClick={
                      handleGoogle
                    }
                  >

                    <span className="auth-v1-provider-icon auth-v1-google">
                      G
                    </span>

                    <span>
                      Continue with Google
                    </span>

                    <ArrowRight
                      size={16}
                    />

                  </button>

                  <button
                    type="button"
                    className="auth-v1-provider auth-v1-provider-disabled"
                    disabled
                  >

                    <span className="auth-v1-provider-icon auth-v1-x">
                      𝕏
                    </span>

                    <span>
                      Continue with X
                    </span>

                    <small>
                      Soon
                    </small>

                  </button>

                  <button
                    type="button"
                    className="auth-v1-provider"
                    disabled={
                      working
                    }
                    onClick={() => {
                      setError("");

                      setEmailMode(
                        "login"
                      );
                    }}
                  >

                    <span className="auth-v1-provider-icon">
                      <Mail
                        size={16}
                      />
                    </span>

                    <span>
                      Continue with Email
                    </span>

                    <ArrowRight
                      size={16}
                    />

                  </button>

                </div>

                <div className="auth-v1-divider">

                  <span />

                  <small>
                    or continue locally
                  </small>

                  <span />

                </div>

                </>}

                <button
                  type="button"
                  className="auth-v1-guest"
                  disabled={
                    working
                  }
                  onClick={
                    handleGuest
                  }
                >

                  <UserRound
                    size={17}
                  />

                  Continue as Guest

                  <ArrowRight
                    size={16}
                  />

                </button>

                <p className="auth-v1-guest-note">
                  {isOfflineAndroidPreview ? "Your study data is stored on this device only. Export a backup from Settings before uninstalling." : "Guest data stays on this device. You can sign in later and move your local StudyOS data into your account."}
                </p>

              </>
            ) : (
              <>

                <button
                  type="button"
                  className="auth-v1-back"
                  disabled={
                    working
                  }
                  onClick={() => {
                    setError("");

                    setEmailMode(
                      null
                    );
                  }}
                >
                  <ArrowLeft
                    size={14}
                  />

                  All sign-in options
                </button>

                <div className="auth-v2-panel-heading auth-v2-panel-heading-email">

                  <span className="auth-v2-panel-kicker">
                    EMAIL
                  </span>

                  <h2>
                    {emailMode ===
                    "register"
                      ? "Create your account."
                      : "Welcome back."}
                  </h2>

                  <p>
                    {emailMode ===
                    "register"
                      ? "Create a StudyOS account and keep your study history in the cloud."
                      : "Sign in to continue to your StudyOS workspace."}
                  </p>

                </div>

                {error && (
                  <div className="auth-v1-error" role="alert">
                    {error}
                  </div>
                )}

                <form
                  className="auth-v1-form"
                  onSubmit={
                    handleEmail
                  }
                >

                  {emailMode ===
                    "register" && (
                    <label>

                      Name

                      <input
                        type="text"
                        value={
                          name
                        }
                        disabled={
                          working
                        }
                        placeholder="Your name"
                        maxLength={MAX_SIGNUP_NAME_LENGTH}
                        autoComplete="name"
                        onChange={(
                          event
                        ) =>
                          setName(
                            event.target
                              .value
                          )
                        }
                      />

                    </label>
                  )}

                  <label>

                    Email

                    <input
                      type="email"
                      value={
                        email
                      }
                      disabled={
                        working
                      }
                      placeholder="you@example.com"
                      autoComplete="email"
                      required
                      onChange={(
                        event
                      ) =>
                        setEmail(
                          event.target
                            .value
                        )
                      }
                    />

                  </label>

                  <label>

                    Password

                    <div className="auth-v1-password">

                      <input
                        type={
                          showPassword
                            ? "text"
                            : "password"
                        }
                        value={
                          password
                        }
                        disabled={
                          working
                        }
                        placeholder="••••••••"
                        required
                        autoComplete={
                          emailMode ===
                          "register"
                            ? "new-password"
                            : "current-password"
                        }
                        onChange={(
                          event
                        ) =>
                          setPassword(
                            event.target
                              .value
                          )
                        }
                      />

                      <button
                        type="button"
                        disabled={
                          working
                        }
                        aria-label={
                          showPassword
                            ? "Hide password"
                            : "Show password"
                        }
                        onClick={() =>
                          setShowPassword(
                            (
                              current
                            ) =>
                              !current
                          )
                        }
                      >

                        {showPassword ? (
                          <EyeOff
                            size={16}
                          />
                        ) : (
                          <Eye
                            size={16}
                          />
                        )}

                      </button>

                    </div>

                  </label>

                  <button
                    type="submit"
                    className="auth-v1-submit"
                    disabled={
                      working
                    }
                  >

                    {working
                      ? "Please wait..."
                      : emailMode ===
                        "register"
                      ? "Create Account"
                      : "Sign In"}

                    {!working && (
                      <ArrowRight
                        size={16}
                      />
                    )}

                  </button>

                </form>

                <div className="auth-v1-switch">

                  {emailMode ===
                  "login" ? (
                    <>

                      <span>
                        New to StudyOS?
                      </span>

                      <button
                        type="button"
                        onClick={() => {
                          setError("");

                          setEmailMode(
                            "register"
                          );
                        }}
                      >
                        Create account
                      </button>

                    </>
                  ) : (
                    <>

                      <span>
                        Already have an
                        account?
                      </span>

                      <button
                        type="button"
                        onClick={() => {
                          setError("");

                          setEmailMode(
                            "login"
                          );
                        }}
                      >
                        Sign in
                      </button>

                    </>
                  )}

                </div>

              </>
            )}

          </div>

          <p className="auth-v2-legal">
            By continuing, you agree
            to the{" "}

            <Link to="/terms">
              Terms
            </Link>

            {" "}and acknowledge the{" "}

            <Link to="/privacy">
              Privacy Policy
            </Link>.
          </p>

        </div>

      </section>

    </main>
  );
}

export default Welcome;
