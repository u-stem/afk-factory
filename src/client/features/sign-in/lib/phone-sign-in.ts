import { APP_NAME } from "@/shared/app-name";

/**
 * デバイスの登録の画面が出す場面。
 *
 * - `waiting`: 番号を出して、Mac の許可を待つ
 * - `closed`: Mac で登録を始めていない
 * - `full`: 許可を待っている番号が多すぎる
 * - `ended`: Mac で断られたか、時間が過ぎた
 * - `refused_account`: Mac と違う Tailscale のアカウントである
 * - `unreachable`: Mac に届かない
 */
export type PhoneSignInScene =
  "waiting" | "closed" | "full" | "ended" | "refused_account" | "unreachable";

/** 場面ごとの見出しと説明。説明は、次にすることを1つだけ伝える。 */
export const PHONE_SIGN_IN_TEXTS: Readonly<
  Record<
    PhoneSignInScene,
    { readonly title: string; readonly description: string }
  >
> = {
  waiting: {
    title: "Mac で許可してください",
    description: "Mac の設定の「デバイス」に、同じ番号が出ています。",
  },
  closed: {
    title: "このデバイスは登録されていません",
    description:
      "Mac の設定の「デバイス」で「登録を始める」を押してから、もう一度試してください。",
  },
  full: {
    title: "待っている番号が多すぎます",
    description:
      "Mac の設定の「デバイス」で、不要な番号を拒否してから、もう一度試してください。",
  },
  ended: {
    title: "登録できませんでした",
    description:
      "Mac で拒否されたか、時間が過ぎました。Mac の設定の「デバイス」で、登録を始め直してください。",
  },
  refused_account: {
    title: "このアカウントでは使えません",
    description:
      "Mac と同じ Tailscale のアカウントで、このデバイスにログインしてください。",
  },
  unreachable: {
    title: "Mac に接続できません",
    description: `Mac がスリープしているか、${APP_NAME} が止まっています。Mac を確認してください。`,
  },
};

/**
 * 登録を求めて、番号をもらえなかった理由。
 *
 * @param status 応答の状態。答えがなければ undefined。
 * @param reason 409 の本文の理由。読めなければ undefined。
 */
export function askFailure(
  status: number | undefined,
  reason: "closed" | "full" | undefined,
): Exclude<PhoneSignInScene, "waiting" | "ended"> {
  if (status === 409) return reason ?? "closed";
  return status === 403 ? "refused_account" : "unreachable";
}

/**
 * 許可されたかを聞いた答え。
 *
 * 届かないときと、サーバーの失敗では、待ち続ける。番号は、サーバーの側の時間が過ぎるまで使えるためである。
 * 403 では待たない。待っている間に、Mac の側のアカウントか名前が変わったので、もう許可は届かない。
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
  return { kind: status === 400 || status === 403 ? "ended" : "waiting" };
}
