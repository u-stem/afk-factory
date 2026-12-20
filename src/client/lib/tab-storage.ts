/**
 * このタブの sessionStorage を返す。
 *
 * sessionStorage が使えないブラウザでは、触っただけで例外になるので、null を返す。
 * 使う側は、null のときに、残さずに動く。
 *
 * @returns このタブの sessionStorage。使えなければ null。
 */
export function tabStorage(): Storage | null {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}
