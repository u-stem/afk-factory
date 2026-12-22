import { createValueStore } from "@/client/lib/value-store";

/**
 * 画面がサインインしているか。
 *
 * - `checking`: まだ分からない。何も描かない
 * - `signed-in`: アプリを描く
 * - `signed-out`: アプリの代わりに、サインインの画面を描く
 */
export type SignInState = "checking" | "signed-in" | "signed-out";

const state = createValueStore<SignInState>();

/** サインインの様子を、アプリの根の部品と、API を呼ぶ口が、分け持つ入れ物。 */
export const signInState = {
  get: (): SignInState => state.get() ?? "checking",
  set: (next: SignInState): void => state.set(next),
  subscribe: state.subscribe,
};
