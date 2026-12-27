/**
 * スマホの登録の画面が出す場面。
 *
 * - `waiting`: 番号を出して、Mac の許可を待つ
 * - `closed`: Mac で登録を始めていないか、ほかのスマホで埋まっている
 * - `ended`: Mac で断られたか、時間が過ぎた
 * - `refused_account`: Mac と違う Tailscale のアカウントである
 * - `unreachable`: Mac に届かない
 */
export type PhoneSignInScene =
  "waiting" | "closed" | "ended" | "refused_account" | "unreachable";

/** 場面ごとの見出しと説明。説明は、次にすることを1つだけ伝える。 */
export const PHONE_SIGN_IN_TEXTS: Readonly<
  Record<
    PhoneSignInScene,
    { readonly title: string; readonly description: string }
  >
> = {
  waiting: {
    title: "Mac で許可してください",
    description: "Mac の設定の「スマホ」に、同じ番号が出ています。",
  },
  closed: {
    title: "このスマホは登録されていません",
    description:
      "Mac の設定の「スマホ」で「登録を始める」を押してから、もう一度試してください。",
  },
  ended: {
    title: "登録できませんでした",
    description:
      "Mac で断られたか、時間が過ぎました。Mac の設定の「スマホ」で、登録を始め直してください。",
  },
  refused_account: {
    title: "このアカウントでは使えません",
    description:
      "Mac と同じ Tailscale のアカウントで、このスマホにログインしてください。",
  },
  unreachable: {
    title: "Mac につながりません",
    description:
      "Mac がスリープしているか、AFK Factory が止まっています。Mac を確かめてください。",
  },
};

/**
 * 登録を求めて、番号をもらえなかった理由。
 *
 * @param status 応答の状態。答えがなければ undefined。
 */
export function askFailure(
  status: number | undefined,
): Exclude<PhoneSignInScene, "waiting" | "ended"> {
  if (status === 409) return "closed";
  return status === 403 ? "refused_account" : "unreachable";
}

/**
 * 許可されたかを聞いた答え。
 *
 * 届かないときと、サーバーの失敗では、待ち続ける。番号は、サーバーの側の時間が過ぎるまで使えるためである。
 *
 * @param status 応答の状態。答えがなければ undefined。
 * @param key 200 の本文の鍵。まだ許可されていなければ null。
 */
export function collectOutcome(
  status: number | undefined,
  key: string | null | undefined,
):
  | { readonly kind: "ok"; readonly key: string }
  | { readonly kind: "waiting" }
  | { readonly kind: "ended" } {
  if (status === 200 && typeof key === "string") return { kind: "ok", key };
  return { kind: status === 400 ? "ended" : "waiting" };
}
