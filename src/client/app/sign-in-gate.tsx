import { type ReactNode, useSyncExternalStore } from "react";

import { SignInPage } from "@/client/features/sign-in/components/sign-in-page";
import { signInState } from "@/client/lib/sign-in-state";

/**
 * サインインしているときだけ、アプリを描く。
 *
 * していないときは、アプリを丸ごとサインインの画面に替える。アプリの読み直しも、ここで止まる。
 * まだ分からない間は、何も描かない。アプリもサインインの画面も、一瞬だけ出さないためである。
 */
export function SignInGate({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(signInState.subscribe, signInState.get);
  if (state === "checking") return null;
  return state === "signed-in" ? children : <SignInPage />;
}
