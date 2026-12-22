import type {
  BrowserOpener,
  OpenOutcome,
} from "@/server/application/ports/browser-opener";
import type { Clock } from "@/server/application/ports/clock";
import {
  SIGN_IN_CODE_LIMIT,
  SIGN_IN_CODE_TTL_MS,
  SIGN_IN_OPEN_INTERVAL_MS,
  signInUrl,
} from "@/server/domain/sign-in";

/**
 * 番号を鍵と取り替えた結果。
 *
 * - `ok`: 取り替えた
 * - `invalid`: 番号がないか、期限が切れたか、使った後である
 */
type SignInExchange =
  { readonly kind: "ok"; readonly key: string } | { readonly kind: "invalid" };

/** 画面を、アクセスキーでサインインさせる。番号はメモリにだけ持ち、サーバーを起こし直すと消える。 */
export type SignIn = {
  /**
   * 番号を作り、この Mac の既定のブラウザで、番号を添えた画面を開く。番号は返さない。
   *
   * @returns 開いた結果。前に開いてから間もなければ、開かずに `too_soon`。
   *   前に開けなかったときは、間もない間、開かずに、同じ失敗を返す。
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

// 開こうとした1回分。`failure` は、開けなかったと分かった後に入る。
type Opening = {
  readonly at: number;
  failure?: Exclude<OpenOutcome, "opened">;
};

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
  let last: Opening | undefined;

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
      if (last !== undefined && now - last.at < SIGN_IN_OPEN_INTERVAL_MS) {
        return last.failure ?? "too_soon";
      }
      // 開き終える前の要求も断れるよう、待つ前に覚える。
      // 開けなかったときも、忘れない。忘れると、失敗が続く間、間を置かずにプロセスを起こせる。
      const opening: Opening = { at: now };
      last = opening;
      const code = issueCode();
      const outcome = await deps.opener.open(signInUrl(deps.screenUrl(), code));
      if (outcome !== "opened") {
        opening.failure = outcome;
        codes = codes.filter((issued) => issued.code !== code);
      }
      return outcome;
    },
    exchange(code) {
      const now = deps.clock.now().getTime();
      const found = codes.find(
        (issued) => issued.expiresAt > now && deps.matches(code, issued.code),
      );
      // 違う番号は数えない。番号は推測できないので、数えて止めると、届く相手が、人のサインインを止められるだけになる。
      if (found === undefined) return { kind: "invalid" };
      codes = codes.filter((issued) => issued !== found);
      return { kind: "ok", key: deps.accessKey() };
    },
  };
}
