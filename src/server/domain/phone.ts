/**
 * デバイスの登録の決まりの値。
 *
 * 登録は、Mac の画面で始めてから、決まった長さの間だけ受ける。デバイスの画面に番号を出し、Mac の画面で同じ番号を見て許可する。
 */

/** 登録を受ける長さ(ミリ秒)。始めたことを忘れても、入口が開いたままにならないようにする。 */
export const PHONE_REGISTRATION_WINDOW_MS = 5 * 60 * 1000;

/**
 * 登録したデバイスの鍵を、ホーム画面に足すアプリへ引き継げる長さ(ミリ秒)。
 *
 * 鍵を cookie で持つのは、この間だけにする。足してから開くまでに、間が空くことがあるので、1日にする。
 */
export const PHONE_HANDOVER_MS = 24 * 60 * 60 * 1000;

/** 許可を待つ要求の上限。超えたら断る。見知らぬ要求で、Mac の画面を埋めさせないためである。 */
export const PHONE_REQUEST_LIMIT = 3;

/** 許可した後、デバイスが鍵を取りに来るのを待つ長さ(ミリ秒)。デバイスは数秒ごとに聞くので、短くする。 */
export const PHONE_COLLECT_MS = 60 * 1000;

/** 番号の桁数。見比べるための番号で、鍵の代わりにはしない。 */
export const PHONE_NUMBER_DIGITS = 4;

/** デバイスの名前の長さの上限(文字)。デバイスの側が書く文なので、短く切る。 */
export const PHONE_NAME_LIMIT = 40;

/** 名前を持たないデバイスの名前。 */
export const PHONE_NAME_FALLBACK = "名前のないデバイス";

/**
 * デバイスの側が書いた名前を、Mac の画面に出せる形にする。
 *
 * 改行や、文字の向きを変える記号などの、見えない文字は落とす。画面の並びを崩して、番号を見間違えさせないためである。
 *
 * @param raw デバイスが送った名前。
 * @returns 上限までに切った名前。何も残らなければ `PHONE_NAME_FALLBACK`。
 */
export function phoneNameOf(raw: string): string {
  const visible = raw.replaceAll(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "").trim();
  const name = Array.from(visible).slice(0, PHONE_NAME_LIMIT).join("");
  return name === "" ? PHONE_NAME_FALLBACK : name;
}

/** 最後に使った時刻を書く間隔(ミリ秒)。画面は数秒ごとに読むので、要求のたびには書かない。 */
export const PHONE_USED_INTERVAL_MS = 60 * 1000;

/**
 * 登録したことを、人の出番として知らせ続ける長さ(ミリ秒)。7日である。
 *
 * 伝えるのは Mac の画面なので、Mac を何日か離れて、デバイスだけを使う人にも、戻ったときに届くようにする。
 */
export const PHONE_NOTICE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 少し前に登録したデバイスだけを選ぶ。
 *
 * @param phones 登録したデバイス。
 * @param now 今の時刻。
 */
export function recentPhones<T extends { readonly registeredAt: Date }>(
  phones: readonly T[],
  now: Date,
): readonly T[] {
  return phones.filter(
    ({ registeredAt }) =>
      now.getTime() - registeredAt.getTime() < PHONE_NOTICE_MS,
  );
}
