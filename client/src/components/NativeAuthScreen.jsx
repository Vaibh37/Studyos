import { Link } from "react-router";
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, Mail, Moon, Sun, UserRound } from "./icons";
import { isLightTheme } from "../services/theme";
import { isOfflineAndroidPreview } from "../services/androidPreview";
import { MAX_SIGNUP_NAME_LENGTH } from "../services/signupValidation";
import { useNativeBack } from "./NativeBackBridge";

function GoogleMark() {
  return <svg viewBox="0 0 48 48" width="22" height="22" aria-hidden="true">
    <path fill="#4285F4" d="M43.6 24.5c0-1.3-.1-2.6-.3-3.8H24v7.2h11.1a9.4 9.4 0 0 1-4.1 6.2v4.7h6.6c3.8-3.5 6-8.6 6-14.3Z"/>
    <path fill="#34A853" d="M24 44c5.5 0 10.2-1.8 13.6-5l-6.6-4.9c-1.8 1.2-4.2 1.9-7 1.9-5.4 0-10-3.7-11.6-8.6H5.6V32A20 20 0 0 0 24 44Z"/>
    <path fill="#FBBC05" d="M12.4 27.4a12 12 0 0 1 0-7V15.8H5.6a20 20 0 0 0 0 16.2Z"/>
    <path fill="#EA4335" d="M24 12c3 0 5.6 1 7.7 3l5.7-5.6A19.2 19.2 0 0 0 24 4 20 20 0 0 0 5.6 15.8l6.8 4.6C14 15.5 18.6 12 24 12Z"/>
  </svg>;
}

export default function NativeAuthScreen({
  emailMode, selectEmailMode, name, setName, email, setEmail, password, setPassword,
  showPassword, setShowPassword, working, error, theme, setTheme, onGoogle, onEmail, onGuest,
}) {
  const form = Boolean(emailMode);
  const registering = emailMode === "register";
  useNativeBack(() => {
    if (!form) return false;
    if (!working) selectEmailMode(null);
    return true;
  });

  return <main className={`native-auth${form ? " native-auth-form-page" : ""}`}>
    <header className="native-auth-top">
      {form ? <button className="native-icon-button" aria-label="Back to sign-in options" disabled={working} onClick={() => selectEmailMode(null)}><ArrowLeft size={23} /></button>
        : <div className="native-wordmark"><span className="native-brand-mark">S</span><strong>StudyOS</strong></div>}
      <button className="native-icon-button" type="button" aria-label={isLightTheme(theme) ? "Switch to dark theme" : "Switch to light theme"} onClick={() => setTheme(isLightTheme(theme) ? "dark" : "light")}>{isLightTheme(theme) ? <Moon size={21} /> : <Sun size={21} />}</button>
    </header>

    <section className="native-auth-body">
      {!form ? <>
        <div className="native-auth-hero">
          <div className="native-auth-art" aria-hidden="true">
            <div className="native-auth-art-back"><span/><span/><span/></div>
            <div className="native-auth-art-front">
              <div className="native-auth-art-title"><span>Today</span><span>01</span></div>
              <div className="native-auth-art-task"><span><Check size={15} weight="bold" /></span><i/></div>
              <div className="native-auth-art-task"><span/><i/></div>
              <div className="native-auth-art-progress"><span/></div>
            </div>
            <span className="native-auth-art-badge"><Check size={26} weight="bold" /></span>
          </div>
          <p className="native-auth-kicker">MAKE TODAY COUNT</p>
          <h1>Your study space.</h1>
          <p className="native-auth-description">Plan your day, stay focused, and build progress one session at a time.</p>
        </div>
        <div className="native-auth-actions">
          {error && <div className="native-auth-error" role="alert">{error}</div>}
          {!isOfflineAndroidPreview && <>
            <button className="native-auth-button native-auth-primary" disabled={working} onClick={onGoogle}><GoogleMark /><span>{working ? "Please wait…" : "Continue with Google"}</span></button>
            <button className="native-auth-button native-auth-secondary" disabled={working} onClick={() => selectEmailMode("login")}><Mail size={22} /><span>Sign in with email</span><ArrowRight size={19} /></button>
            <button type="button" className="native-auth-create" disabled={working} onClick={() => selectEmailMode("register")}>New to StudyOS? <strong>Create account</strong></button>
            <div className="native-auth-divider"><span/>or<span/></div>
          </>}
          <button className="native-auth-button native-auth-guest" disabled={working} onClick={onGuest}><UserRound size={21} /><span>Continue as guest</span><ArrowRight size={19}/></button>
          <p className="native-auth-local">{isOfflineAndroidPreview ? "Study offline. Your data stays on this device." : "No account needed. Your guest data stays on this device."}</p>
        </div>
      </> : <>
        <div className="native-auth-form-heading">
          <span className="native-auth-kicker">YOUR WORKSPACE</span>
          <h1>{registering ? "Create your account" : "Welcome back."}</h1>
          <p className="native-auth-description">{registering ? "Keep your study history synced wherever you go." : "Pick up right where you left off."}</p>
        </div>
        {error && <div className="native-auth-error" role="alert">{error}</div>}
        <form className="native-auth-form" onSubmit={onEmail}>
          {registering && <label>Name<input type="text" autoComplete="name" value={name} maxLength={MAX_SIGNUP_NAME_LENGTH} disabled={working} placeholder="Your name" onChange={e => setName(e.target.value)} /></label>}
          <label>Email<input type="email" inputMode="email" autoComplete="email" autoCapitalize="none" value={email} disabled={working} required placeholder="you@example.com" onChange={e => setEmail(e.target.value)} /></label>
          <label>Password<span className="native-auth-password"><input type={showPassword ? "text" : "password"} value={password} disabled={working} autoComplete={registering ? "new-password" : "current-password"} required placeholder="Enter your password" onChange={e => setPassword(e.target.value)} /><button type="button" disabled={working} aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={21} /> : <Eye size={21} />}</button></span></label>
          <button type="submit" className="native-auth-button native-auth-primary" disabled={working}><span>{working ? "Please wait…" : registering ? "Create account" : "Sign in"}</span><ArrowRight size={19} /></button>
        </form>
        <button className="native-auth-create" disabled={working} onClick={() => selectEmailMode(registering ? "login" : "register")}>{registering ? "Already have an account?" : "New to StudyOS?"} <strong>{registering ? "Sign in" : "Create account"}</strong></button>
      </>}
    </section>
    <footer className="native-auth-legal">By continuing, you agree to our <Link to="/terms">Terms</Link> and acknowledge our <Link to="/privacy">Privacy Policy</Link>.</footer>
  </main>;
}
