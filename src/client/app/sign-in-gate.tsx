import { type ReactNode, useSyncExternalStore } from "react";

import { PhoneSignInPage } from "@/client/features/sign-in/components/phone-sign-in-page";
import { SignInPage } from "@/client/features/sign-in/components/sign-in-page";
import { isPhoneEntry } from "@/client/lib/phone-entry";
import { signInState } from "@/client/lib/sign-in-state";

/**
 * サインインしているときだけ、アプリを描く。
 *
 * していないときは、アプリを丸ごとサインインの画面に替える。スマホの入口では、登録の画面に替える。アプリの読み直しも、ここで止まる。
 * まだ分からない間は、何も描かない。アプリもサインインの画面も、一瞬だけ出さないためである。
 */
export function SignInGate({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(signInState.subscribe, signInState.get);
  if (state === "checking") return null;
  if (state === "signed-in") return children;
  return isPhoneEntry(window.location.hostname) ? (
    <PhoneSignInPage />
  ) : (
    <SignInPage />
  );
}
