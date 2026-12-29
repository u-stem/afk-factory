/**
 * デバイスへの通知の決まり。
 *
 * 送るのは、Mac の画面の通知と同じ「人の出番」だけである。通知は、Apple の配信を通ってデバイスに届く。
 */

/** 前の送信に失敗してから、次に送るまで空ける長さ(ミリ秒)。 */
export const PHONE_PUSH_RETRY_MS = 60 * 1000;

/**
 * サーバーを起こしてから、消えた人の出番の印を残しておく長さ(ミリ秒)。
 *
 * 着手しない理由と PR の衝突は、メモリにだけ持つので、起こした直後は、続いていても見つからない。
 * 印を消すと、見つけ直したときに、同じことをもう一度送る。GitHub を1分ごとに読み直すので、その何回か分を待つ。
 */
export const PHONE_PUSH_SETTLE_MS = 10 * 60 * 1000;

/** 届けられない間、Apple に預けておく長さ(秒)。1日である。電源を切っていたデバイスに、古い出番をまとめて届けない。 */
export const PHONE_PUSH_TTL_SECONDS = 24 * 60 * 60;

/** Mac の画面から最後に知らせが届いてから、人が画面を見ているとみなす長さ(ミリ秒)。画面の `ACTIVITY_WINDOW_MS` と同じにする。 */
export const SCREEN_WATCHED_MS = 60 * 1000;

/** 一覧から消えた CI の失敗の、知らせ済みの印を残す数。画面の `KEPT_CI_FAILURES` と同じにする。 */
export const KEPT_CI_FAILURE_KEYS = 100;

// 送り先の長さの上限(文字)。
const ENDPOINT_MAX_LENGTH = 2048;
const APPLE_PUSH_DOMAIN = ".push.apple.com";
const CI_FAILED_KEY = "pull_request_ci_failed:";

/**
 * デバイスが教えた送り先が、Apple の配信の住所か。
 *
 * 送り先はデバイスの側が書く。どこへでも送ると、この Mac の中や、ほかの相手に、要求を送らせる道具になる。
 *
 * @param address 送り先の URL。
 */
export function isPushEndpoint(address: string): boolean {
  if (address.length > ENDPOINT_MAX_LENGTH || !URL.canParse(address)) {
    return false;
  }
  const url = new URL(address);
  return (
    url.protocol === "https:" &&
    url.hostname.endsWith(APPLE_PUSH_DOMAIN) &&
    url.port === "" &&
    url.username === "" &&
    url.password === ""
  );
}

/**
 * 今の人の出番と、知らせ済みの印から、デバイスに送るものを決める。
 *
 * 決め方は、画面の `planNotifications` と同じである。
 * 印は、今ある出番の分だけ残し、条件が消えて戻ったときは、また知らせる。CI の失敗の印だけは、消えても、新しいほうから残す。
 *
 * @param present 今の人の出番の `key`。
 * @param told 前に知らせ済みにした `key`。古い順。
 * @returns `fresh` は、まだ知らせていないもの。`told` は、残す印。
 */
export function planPhonePush(
  present: readonly string[],
  told: readonly string[],
): { readonly fresh: readonly string[]; readonly told: readonly string[] } {
  const now = new Set(present);
  const known = new Set(told);
  const goneCiFailures = new Set(
    told
      .filter((key) => !now.has(key) && key.startsWith(CI_FAILED_KEY))
      .slice(-KEPT_CI_FAILURE_KEYS),
  );
  return {
    fresh: present.filter((key) => !known.has(key)),
    told: told.filter((key) => now.has(key) || goneCiFailures.has(key)),
  };
}
