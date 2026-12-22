import type {
  BrowserOpener,
  OpenOutcome,
} from "@/server/application/ports/browser-opener";
import type { Clock } from "@/server/application/ports/clock";
import {
  SIGN_IN_CODE_LIMIT,
  SIGN_IN_CODE_TTL_MS,
  SIGN_IN_FAILURE_LIMIT,
  SIGN_IN_FAILURE_WINDOW_MS,
  SIGN_IN_OPEN_INTERVAL_MS,
  signInUrl,
} from "@/server/domain/sign-in";

/**
 * 番号を鍵と取り替えた結果。
 *
 * - `ok`: 取り替えた
 * - `invalid`: 番号がないか、期限が切れたか、使った後である
 * - `limited`: 違う番号が続いたので、しばらく受けない
 */
type SignInExchange =
  | { readonly kind: "ok"; readonly key: string }
  | { readonly kind: "invalid" }
  | { readonly kind: "limited" };

/** 画面を、アクセスキーでサインインさせる。番号はメモリにだけ持ち、サーバーを起こし直すと消える。 */
export type SignIn = {
  /**
   * 番号を作り、この Mac の既定のブラウザで、番号を添えた画面を開く。番号は返さない。
   *
   * @returns 開いた結果。前に開いてから間もなければ `too_soon`。
   */
  openScreen(): Promise<OpenOutcome | "too_soon">;
  /**
   * 番号を作る。呼んでよいのは、鍵を持つ相手だけである。
   *
   * @returns 1回だけ使える番号。
   */
  issueCode(): string;
  /**
   * 番号を、アクセスキーと取り替える。番号は、取り替えると使えなくなる。
   *
   * @param code 画面が受け取った番号。
   */
  exchange(code: string): SignInExchange;
};

type Issued = { readonly code: string; readonly expiresAt: number };

/**
 * `SignIn` を作る。
 *
 * @param deps.nextCode 呼ぶたびに、推測できない値を返す関数。
 * @param deps.matches 2つの値が同じかを、かかる時間が値によらない方法で答える関数。
 * @param deps.accessKey このサーバーのアクセスキーを返す関数。
 * @param deps.screenUrl このサーバーの画面の URL を返す関数。要求のヘッダーからは作らない。
 *   要求の `Host` は、呼ぶ側が書けるので、ほかの待ち受けに番号を送らせることができるため。
 * @param deps.opener ブラウザを開く口。
 * @param deps.clock 今の時刻。
 * @returns サーバーに1つだけ作る。
 */
export function createSignIn(deps: {
  readonly nextCode: () => string;
  readonly matches: (given: string, expected: string) => boolean;
  readonly accessKey: () => string;
  readonly screenUrl: () => string;
  readonly opener: BrowserOpener;
  readonly clock: Clock;
}): SignIn {
  let codes: readonly Issued[] = [];
  let failures: readonly number[] = [];
  let openedAt: number | undefined;

  const issueCode = () => {
    const code = deps.nextCode();
    const now = deps.clock.now().getTime();
    codes = [
      ...codes.filter((issued) => issued.expiresAt > now),
      { code, expiresAt: now + SIGN_IN_CODE_TTL_MS },
    ].slice(-SIGN_IN_CODE_LIMIT);
    return code;
  };

  return {
    issueCode,
    async openScreen() {
      const now = deps.clock.now().getTime();
      if (openedAt !== undefined && now - openedAt < SIGN_IN_OPEN_INTERVAL_MS) {
        return "too_soon";
      }
      // 開き終える前の要求も断れるよう、待つ前に覚える。
      openedAt = now;
      const code = issueCode();
      const outcome = await deps.opener.open(signInUrl(deps.screenUrl(), code));
      if (outcome !== "opened") {
        openedAt = undefined;
        codes = codes.filter((issued) => issued.code !== code);
      }
      return outcome;
    },
    exchange(code) {
      const now = deps.clock.now().getTime();
      failures = failures.filter((at) => now - at < SIGN_IN_FAILURE_WINDOW_MS);
      if (failures.length >= SIGN_IN_FAILURE_LIMIT) return { kind: "limited" };
      const found = codes.find(
        (issued) => issued.expiresAt > now && deps.matches(code, issued.code),
      );
      if (found === undefined) {
        failures = [...failures, now];
        return { kind: "invalid" };
      }
      codes = codes.filter((issued) => issued !== found);
      return { kind: "ok", key: deps.accessKey() };
    },
  };
}
