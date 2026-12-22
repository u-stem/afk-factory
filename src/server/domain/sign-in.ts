/**
 * サインインの決まりの値。
 *
 * サインインは、1回だけ使える番号を、アクセスキーと取り替える。番号は、URL のハッシュで画面に渡す。
 */

/** 番号が使える長さ(ミリ秒)。開いたタブは、すぐ取り替えるので、短くする。 */
export const SIGN_IN_CODE_TTL_MS = 60 * 1000;

/** 取り替えを待つ番号の上限。超えたら、古いものから忘れる。 */
export const SIGN_IN_CODE_LIMIT = 5;

/** 鍵のない要求がブラウザを開ける間隔の下限(ミリ秒)。タブが続けて開かないようにする。 */
export const SIGN_IN_OPEN_INTERVAL_MS = 5 * 1000;

/** `SIGN_IN_FAILURE_WINDOW_MS` の間に、違う番号を受ける回数の上限。超えたら、正しい番号も受けない。 */
export const SIGN_IN_FAILURE_LIMIT = 10;

/** 違う番号を数える期間(ミリ秒)。 */
export const SIGN_IN_FAILURE_WINDOW_MS = 60 * 1000;

/**
 * 番号を添えた、画面の URL。
 *
 * 番号は、ハッシュに置く。ハッシュは、サーバーに送られないので、ログに残らない。
 * ハッシュの形は、画面(`client/lib/sign-in-hash.ts`)と `afkctl`(`cli/screen-url.ts`)が写しを持つ。
 * 食い違いは、`cli/sign-in-hash-parity.small.test.ts` が見つける。
 *
 * @param screenUrl 画面の URL。ハッシュは持たない。
 * @param code サインインの番号。
 */
export function signInUrl(screenUrl: string, code: string): string {
  return `${screenUrl}#sign-in=${code}`;
}
