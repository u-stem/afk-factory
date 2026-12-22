import type { SignInState } from "@/client/lib/sign-in-state";

/** 画面を開いたときのサインインで使うもの。 */
type BootDeps = {
  /** URL で渡された番号。なければ undefined。 */
  readonly code: string | undefined;
  readonly keys: {
    readonly read: () => string | null;
    readonly save: (key: string) => void;
  };
  /** 番号を鍵と取り替える。取り替えられなければ undefined。 */
  readonly exchange: (code: string) => Promise<string | undefined>;
  /**
   * 鍵なしで API が答えるか。サーバーが鍵を求めない見本の画面だけが true になる。
   * 鍵を求められたときは、この約束は解決せず、`apiFetch` がサインインしていないと知らせる。
   */
  readonly answersWithoutKey: () => Promise<boolean>;
};

async function resolveState(deps: BootDeps): Promise<SignInState> {
  if (deps.code !== undefined) {
    const key = await deps.exchange(deps.code);
    if (key !== undefined) {
      deps.keys.save(key);
      return "signed-in";
    }
  }
  if (deps.keys.read() !== null) return "signed-in";
  return (await deps.answersWithoutKey()) ? "signed-in" : "signed-out";
}

/**
 * 画面を開いたときに、アプリを描くか、サインインの画面を描くかを決める。
 *
 * 番号がなく鍵があれば、待たずに決める。サインインの画面を一瞬も出さず、アプリをすぐ描くためである。
 *
 * @param deps 番号と、鍵の置き場と、サーバーへの問い合わせ。
 * @param set 決めた様子を置く関数。
 */
export function bootSignIn(
  deps: BootDeps,
  set: (state: SignInState) => void,
): void {
  if (deps.code === undefined && deps.keys.read() !== null) {
    set("signed-in");
    return;
  }
  void resolveState(deps).then(set);
}
