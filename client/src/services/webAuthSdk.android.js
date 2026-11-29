// Fail closed if an Android flow accidentally tries to invoke web authentication.
const unavailable = () => { throw new Error("Web authentication is unavailable in Android builds."); };
export const createUserWithEmailAndPassword = unavailable;
export const getAdditionalUserInfo = unavailable;
export const onAuthStateChanged = unavailable;
export const signInWithCredential = unavailable;
export const signInWithEmailAndPassword = unavailable;
export const signOut = unavailable;
export const updateProfile = unavailable;
export const reauthenticateWithCredential = unavailable;
export const GoogleAuthProvider = Object.freeze({ credential: unavailable });
export const EmailAuthProvider = Object.freeze({ credential: unavailable });
