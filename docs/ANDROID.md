# StudyOS Android — Phase 1 (developer preview)

The Android preview packages our React/Vite client into a Capacitor WebView. It does not use a remote `server.url` or simply open the StudyOS website. It reuses guest storage, routes, and responsive workspace screens. The normal web build and API server remain unchanged in behavior.

## Requirements

- Node.js 22+ and npm (use the project's current supported Node version).
- Android Studio with JDK 21 and Android SDK Platform 36, Build Tools 35.0.0 and 36.0.0, and Platform Tools.
- Android 7.0+ device (API 24 minimum). An updated Android System WebView is recommended.

## Build locally

From the repository root:

```sh
cd client
npm ci
npm run android:sync    # build in Android preview mode, copy bundle, sync plugins
npm run android:open    # open native project in Android Studio
npm run android:apk     # build and sync, then run Gradle assembleDebug
```

The debug APK is written to `client/android/app/build/outputs/apk/debug/app-debug.apk`. It is for internal development only; it is debug-signed, not a Play Store release. Use a trusted device/emulator. On Windows the script invokes `gradlew.bat`; on Linux/macOS it uses `gradlew`.

Build identity: `space.studyos37.app`, version code 4, version name 1.3. Confirm the package ID before creating a distribution listing. `npm run build` remains the normal website build. Do not deploy Android preview assets to production.

## Preview scope

- Guest workspace and local storage are available; no real Firebase credentials are required to build the preview.
- Cloud account sign-in, Google OAuth, backend sync, connected study rooms, and native push notifications are not enabled yet. Existing browser sign-in and security checks are untouched.
- Local app data is separate from Chrome/PWA data. Uninstalling the app or clearing storage removes local data. Backup/restore and local notifications need device validation before release.
- The app uses the secure `https://localhost` local origin, disables cleartext traffic and mixed content, and disables automatic Android backup. The build does not change backend CORS or production App Check enforcement.

## Android 1.2 — dedicated lightweight onboarding

Physical-device feedback indicated that the v1.1 prerendered film backgrounds still caused lag. Version 1.2 uses a separate opaque, static tour with accessible cards and ordinary text controls. It has no canvas, images, SVG, filters, shadows, or animations. The focus practice samples at whole-second boundaries using a monotonic clock; pauses, resets and completion are still precise.

A native first-run gate checks existing local records before mounting any workspace route. In-place Settings replay hides the shell without destroying study data, suspends speculative route warmup and suppresses the streak animation. Web onboarding retains its cinematic design. The Android manifest explicitly enables hardware acceleration.

Validated the complete tour at 6× browser CPU throttling, including input, task completion, pause/resume, review metrics, back/next, and completion persistence. The idle tour had zero running animations, no graphical rendering nodes, no mounted workspace, and no observed long tasks during the one-second idle sample. Settings replay, skip, and existing guest data preservation also passed. Real Android WebView performance remains to be confirmed on the device.

To revisit onboarding after upgrading, use **Settings → General → Get started → Replay tour**. Package ID and debug signing certificate are unchanged; install the APK over v1.1 rather than uninstalling.

## Before shipping to users

1. Test device layouts, back navigation, keyboard, system bars, file import/export, offline persistence, and timer behavior during backgrounding or screen lock.
2. Integrate native Google authentication and secure session handling; register the Android package and signing certificates with the existing Firebase project.
3. Implement native Firebase App Check (Play Integrity in distribution; registered debug provider in dev) and verify backend and Socket.IO tokens against the existing enforcement policy. Add only the necessary exact native origin to backend/R2 CORS after validating the flow. Never disable App Check or CORS simply to make the app connect.
4. Handle native deep links, external browser navigation, share intents, downloads, accessibility, and optionally local/push notifications. Test with real accounts in an isolated test environment before enabling cloud auth.
5. Establish release signing outside version control, build an AAB, and run release/device QA before distribution.

## Phase 2 — native account sign-in and authorization (integration groundwork)

The optional Android cloud build uses the native Firebase Authentication SDK
for Google and email/password sign-in, signup, restoring sessions and sign-out.
It supplies native Firebase ID tokens to the existing API and Socket.IO client.
Native reauthentication uses the current account's credential before invoking
the existing account deletion endpoint; it never silently switches accounts.
The existing Firebase ID token verification, revocation and per-user authorization
rules remain unchanged. Guest storage and the lightweight onboarding are retained.

### Firebase registration (required before building or enabling cloud access)

1. Register Android package `space.studyos37.app` in the **existing** StudyOS
   Firebase project (`studyos-89d8a`) or in an isolated development project.
   Do not create a separate production user directory.
2. Obtain SHA-1 and SHA-256 for the **actual APK signing certificate** using
   Gradle's signing report or Android SDK's apksigner. Register both fingerprints.
   The previous v1.2 debug key is unavailable; v1.3 uses a dedicated preview
   key. Back up guest data before replacing the v1.2 installation. Keep the new
   private key securely outside the repository and use it for every future
   internal preview APK. Never use the preview key for a production release.
3. Confirm Google and email/password are enabled. Download the refreshed
   `google-services.json` to `client/android/app/google-services.json`.
   The JSON is ignored by git; never substitute Admin service account credentials.
4. Register this Android app with Firebase App Check / Play Integrity. For an
   exclusively sideloaded test app, use Firebase's documented outside-Play
   settings for **that Android app**, retaining the device-integrity requirement.
   The Android SDK uses Play Integrity, not reCAPTCHA or a shipped App Check debug
   secret. Keep the existing web provider and enforcement configuration.
5. Create git-ignored `client/.env.android.local`:

   ```dotenv
   VITE_ANDROID_CLOUD_AUTH_ENABLED=true
   VITE_ANDROID_FIREBASE_PROJECT_ID=studyos-89d8a
   VITE_ANDROID_FIREBASE_APP_ID=1:<project-number>:android:<android-app-id>
   VITE_API_URL=https://studyos-iego.onrender.com
   ```

   Use an isolated backend URL and matching project for staging. The build
   refuses missing configuration, wrong app/package/project IDs, missing
   Google OAuth configuration or non-HTTPS API URLs. It includes the native
   Firebase plugins only in the explicitly enabled build; default guest builds
   remain independent of Firebase. Cloud builds disable WebView debugging and
   Capacitor logging.
6. On the corresponding backend, configure `STUDYOS_ANDROID_APP_ID` to the
   registered Android Firebase App ID (not the package name), then deploy the
   tested code. This admits only the exact native origin `https://localhost`;
   requests with this origin must provide an App Check token verified against
   the configured Android app ID on both HTTP and sockets. The web App Check
   rollout and CORS settings are unchanged. Do not infer a trusted client from
   an Origin header alone, and retain server-side Firebase user and resource
   authorization.

Run `npm run android:sync` and `npm run android:apk` only after registration.
Set `STUDYOS_PREVIEW_KEYSTORE` to the absolute path of the registered PKCS12
preview keystore before building an APK. The internal debug key uses the
standard Android debug alias and password by default; custom credentials can
be supplied via `STUDYOS_PREVIEW_KEY_ALIAS`, `STUDYOS_PREVIEW_STORE_PASSWORD`,
and `STUDYOS_PREVIEW_KEY_PASSWORD`. The cloud preview refuses to build without
the explicit keystore or if the SHA-1 does not match the Android OAuth client
in the Firebase SDK configuration. Keep the key and its credentials private.
Test sign-in, relaunch/session restoration, logout, two-account isolation,
guest-to-account migration, notes/tasks API sync, socket reconnection and local
data preservation on the actual Android device. Web build and guest build
remain separately testable. Group creation/joining also uses Turnstile; that
challenge needs separate native-device validation and must not be bypassed.

Reference: https://firebase.google.com/docs/auth/android/google-signin and
https://firebase.google.com/docs/app-check/android/play-integrity-provider.

## v1.9 — native Focus countdown and home-screen widget

Android mirrors the existing account-scoped Focus run into private native
storage. The system renders the ongoing countdown using a chronometer and
schedules a single completion alarm, so no background WebView polling or
foreground service is needed. Pause and Resume in the notification or widget
update the same run even when the WebView is suspended. The existing Focus
controller reconciles newer device control revisions on reopening; signed-in
sessions still use the existing verified start/save endpoints. A notification
never claims XP or a saved record, and an uncertain save remains recoverable.

- In v1.9.2 and later, the first launch (including upgrades from v1.9.1)
  always shows the Android setup popup before sign-in or the workspace.
  Already-allowed permissions are shown as such, not requested again. A slow
  status check does not hide the popup. Users may opt out
  of either permission, or skip setup completely. Android owns the actual
  system permission screens; StudyOS opens them sequentially. Update or revoke
  permissions later under **Settings → Notifications → Android permissions**.
  Without precise alarms, the deadline is still retained but Android may
  delay the completion alert. Focus itself never asks for permissions.
- Add the **StudyOS Focus** widget through the Android launcher. Start Focus
  opens the real Focus page. Pause/Resume work directly in the widget.
- Tap **Finish in app** or **Review** to open the timer and save through the
  existing verified flow. Completed sessions are reconciled when the app resumes.
- Lock the phone, wait for a minute-long session, pause/resume from the
  notification, reopen from the widget, and confirm the duration and history.
  Repeat with notifications denied, precise alarms denied, network offline,
  process recreation, reboot, and a second account. Android's explicit
  Force stop cancels alarms until the app is launched again.
- Logout clears the previous account's native surfaces; the widget does not
  expose subject or group content. No server, auth, or web security rules change.

Run `node --test tests/native-focus.test.mjs` from `client` and the
`FocusClockTest` JUnit suite for timing and reconciliation regression tests.

## v2.0 native Android preview

Build `2.0.0` (versionCode 13) with the existing registered preview signing
identity. This is an in-place upgrade; the web application still uses its
existing browser UI and API behavior.

- **Startup & chrome:** Android system splash, bounded workspace and Back
  history, native IME inset events hide bottom navigation while typing,
  haptic feedback respects platform/user preferences, and memory-pressure
  events discard only the short-lived read cache. Animated CSS pauses when
  the WebView is hidden. Native Zen skips the costly cinematic transition.
- **One setup review:** immediately on first launch, including upgrades from
  1.9.2. Notification and precise alarm access are optional and already granted
  permissions are identified. Optional app lock is off by default. Android's
  actual permission/verification screens are still presented by the OS.
- **Timer:** native countdown, completion alarm, notification Pause/Resume and
  existing Focus widget continue to use the original authoritative run. Quick
  Settings tile reuses these same controls, or opens Focus when idle. Add from
  Settings → Android (Android 13+) or launcher Quick Settings edit mode.
- **Study overview widget:** account-scoped task counts from loaded Dashboard
  or Tasks, a daily reminder time and a dashboard shortcut. Only counts,
  not private titles, are rendered. Account changes clear old counts.
- **Daily reminder:** configure a local wall-clock time under Notifications.
  Alarm scheduling handles reboot, clock and timezone changes; approximate
  delivery if exact alarm access is denied. No notifications without access.
- **Ambient audio:** Android media playback foreground service, four
  synthesized offline loops, volume and stop controls in Focus/Android
  settings and the system media notification. Explicit user play only.
  Audio focus is respected; playback stops on account change and audio
  interruption. No microphone/speech/location access. The web room mixer is
  unchanged.
- **Distraction-free:** Zen enables actual Android immersive system bars and
  keep-screen-on; exit restores them. It doesn't silently change global
  Do Not Disturb, prevent Home, or block other apps.
- **App lock:** opt-in device authentication via system BiometricPrompt on
  Android 11+, device credential fallback on older versions. A native
  overlay hides/disables WebView access after process launch or background
  stop. Secure-window flag blocks screenshots while enabled. This is a
  device access gate, not additional encryption of study records.
- **Offline sync:** native-only, authenticated account-keyed persistent
  snapshots of tasks, notes, subjects, events and session history after the
  lists have first loaded online; local CRUD outbox for tasks, notes and
  calendar events. Uses existing authorized API, serial replay while the app
  is active/reconnected, compares remote updatedAt before edits/deletes,
  preserves conflicts and ambiguous in-flight writes for manual review.
  Remote preflight isn't an atomic server-side compare-and-swap: simultaneous
  cross-device writes may still race. No automatic retry of uncertain POSTs.
  Subject changes, verified focus session saves, admin/social and sign-in
  operations require connectivity. Snapshots are in app-private WebView
  storage; not an encrypted external backup; clearing app data removes them.
  Pending edits are retained per account so a later sign-in to that account
  can sync them. Account deletion clears cached data. Web/PWA behavior
  remains unchanged.

Device validation checklist: fresh install and upgrade, denied permissions,
screen locked timer + notification/widget/tile controls, reminder after
reboot, ambient audio with screen off/audio focus interruption, biometric
cancel and credential fallback, airplane mode with cached signed-in data,
reconnect after offline task/note/event CRUD, two-account isolation, keyboard
and gesture navigation. JVM/bundle tests do not replace testing a physical
device. Android force-stop suspends alarms and services until relaunch.

## V3.0.0 Android preview (versionCode 14)

- **Strict Focus**: normal, selected-app denylist, or allowlist for other launchable apps during running focus. Opt-in accessibility permission observes package/window transitions only; it cannot retrieve screen contents. StudyOS, Android Settings, dialer/emergency services, IME, permission controllers and home remain available. Emergency exit releases protection for the current run. This is a consumer-app blocker, not device-owner kiosk enforcement; OEM behavior can vary. Optional DND uses a StudyOS-specific automatic Zen rule, rather than replacing the user's global policy. Calls, messages and alarms remain permitted. Exact-alarm access improves timely removal; force-stop/revocation/OEM restrictions may delay alarm processing and users can remove the rule in Android settings.
- Single installation-level V3 permission dialog (notifications, exact alarms, blocker, DND, optional biometric lock and preview APK installation). Special Android permissions require separate OS-owned screens; all optional selections are reversible through Settings. Existing grants are not requested again.
- Quick Settings can start a personal timer with configured duration; native countdown, pause/resume and review remain available. Offline personal focus and Pomodoro cycles (automatic native focus/break alarm transitions) are persisted locally without verified/public leaderboard credit. The existing verified online focus flow is unchanged.
- Native cached tasks, notes, subjects, events and opened flashcard decks support offline edits, reconnect/resume/periodic synchronization while the WebView is alive, account-scoped pending changes and conflict review. The app cannot upload authenticated cloud mutations when Android has killed/suspended its WebView; queued actions persist until the app runs again. No unverified or uncertain mutation is silently retried. Flashcard review times may shift to the server replay time; offline study requires loading the deck first.
- Daily task, progress and flashcard widgets; due task/exam/SRS notifications and daily summary. Complete-task actions queue device-side and replay on next authenticated workspace activity; snooze is native. Counts reflect last synchronized data.
- Launcher shortcuts, Android share text into Notes (explicit confirmation), SAF PDF/image attachments (up to 10 MB each, local-only), native JSON export picker for study backups, existing backup restore, optional wallpaper accent, predictive-back opt-in and restrained Android layout polish.
- Local native stack diagnostics contain no note content or exception messages. No remote crash telemetry. Preview updater verifies a user-selected newer APK against the installed package and signing certificate before handing off to Android's installer. This is not a Play Store auto-update channel.
- Non-debug signed internal release can be built with `STUDYOS_SIGN_PREVIEW_RELEASE=1` and the existing `STUDYOS_PREVIEW_KEYSTORE`. The preview identity supports in-place V2→V3 upgrades; it is **not** a production Play upload identity. Play policy review, dedicated production signing, store listing and real-device/ OEM testing still required. For a Play distribution, remove the preview install-package feature/permission and review Accessibility declarations/disclosure.

### V3.0.1 — safer sideload compatibility

Replaced the V3 Accessibility service entirely with optional Usage Access plus Display over other apps. The foreground service runs only during opted-in active focus, observes recent package resume events without persisting user activity, and presents a clearly branded dismissible focus screen with Release blocking. It stops on pause, expiry, lost permissions, or session/account change. Android may suppress overlays or restrict foreground service starts, so blocking is best effort. This package no longer declares any Accessibility service or self-install permission. The APK checker verifies a selected update; it does not install it. Keep device security protections enabled.


## V3.2.1 — separate screenshot protection

- **Settings → Device security → Screenshot protection** controls screenshots and screen recordings while the app is unlocked, independently of App Lock.
- Fresh installs allow screenshots by default. Existing installs retain their previous screenshot behavior on upgrade; switch off Screenshot protection to allow screenshots without turning off App Lock.
- App Lock continues to obscure the workspace when locked, block capture while locked or paused, and hide recent-app previews (explicit recent-app protection on Android 13+).
- QA on a signed in-place upgrade: enable App Lock, disable Screenshot protection, authenticate, take a screenshot, switch to Android Recents, return to verify App Lock, and re-enable Screenshot protection to verify capture is blocked again. Also verify protection works independently with App Lock disabled and persists across restarts.


## V3.2.2 — capture the StudyOS lock screen

With Screenshot protection off, Android 10+ devices can capture the visible **StudyOS locked** screen after its opaque native cover has been submitted for rendering. The workspace remains hidden until authentication succeeds. Background windows and Recents stay protected with App Lock enabled; devices without the hardware frame-commit API retain the safer locked-screen restriction. This does not alter Android's own biometric or device-credential screenshot restrictions.

Device QA: enable App Lock, turn Screenshot protection off, open Recents (check the workspace is obscured), return to StudyOS and take a screenshot of its locked screen. Unlock and capture the workspace. Turn Screenshot protection on and verify neither screen can be captured.


## V3.2.3 — native lock-screen refresh

The opaque native lock cover now uses StudyOS's monochrome wordmark, a custom outlined lock icon, accessible typography, a responsive scrollable layout and a high-contrast unlock action. If device security is unavailable, the action opens Android's security settings and updates when the app resumes. Authentication, screenshot preferences, the frame-commit gate, and the protected background/Recents behavior remain unchanged. Device QA: try portrait/landscape, large font size, Screen Lock setup, biometric cancellation/success, and capture with screenshot protection on and off.
