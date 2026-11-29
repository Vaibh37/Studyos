import { registerPlugin } from "@capacitor/core";
import { FirebaseAuthentication } from "@capacitor-firebase/authentication";
import { createNativeAuthRuntime } from "./nativeAuthRuntime";
import { initializeNativeAppCheck, getNativeAppCheckToken } from "./nativeAppCheck";

export const nativeAuth = createNativeAuthRuntime(FirebaseAuthentication, signIn => signIn ? getNativeAppCheckToken() : initializeNativeAppCheck());

const NativeReauth = registerPlugin("StudyOSNativeReauth");
export async function reauthenticateNative(user, provider, password) {
  const checkIdentity = () => {
    if (nativeAuth.currentUser !== user) throw new Error("Please sign in again.");
  };
  checkIdentity();
  if (provider === "password") {
    await NativeReauth.reauthenticate({ uid: user.uid, password, provider });
  } else if (provider === "google") {
    // Obtain a Google credential without switching the current Firebase user.
    const { credential } = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true });
    checkIdentity();
    if (!credential?.idToken && !credential?.accessToken) throw new Error("Google verification did not finish.");
    await NativeReauth.reauthenticate({ uid: user.uid, provider, idToken: credential.idToken, accessToken: credential.accessToken });
  } else throw new Error("This sign-in method is not supported.");
  checkIdentity();
}
