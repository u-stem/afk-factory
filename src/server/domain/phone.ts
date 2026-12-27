/**
 * スマホの登録の決まりの値。
 *
 * 登録は、Mac の画面で始めてから、決まった長さの間だけ受ける。スマホの画面に番号を出し、Mac の画面で同じ番号を見て許可する。
 */

/** 登録を受ける長さ(ミリ秒)。始めたことを忘れても、入口が開いたままにならないようにする。 */
export const PHONE_REGISTRATION_WINDOW_MS = 5 * 60 * 1000;

/** 許可を待つ要求の上限。超えたら断る。見知らぬ要求で、Mac の画面を埋めさせないためである。 */
export const PHONE_REQUEST_LIMIT = 3;

/** 許可した後、スマホが鍵を取りに来るのを待つ長さ(ミリ秒)。スマホは数秒ごとに聞くので、短くする。 */
export const PHONE_COLLECT_MS = 60 * 1000;

/** 番号の桁数。見比べるための番号で、鍵の代わりにはしない。 */
export const PHONE_NUMBER_DIGITS = 4;

/** スマホの名前の長さの上限。スマホの側が書く文なので、短く切る。 */
export const PHONE_NAME_LIMIT = 40;

/** 最後に使った時刻を書く間隔(ミリ秒)。画面は数秒ごとに読むので、要求のたびには書かない。 */
export const PHONE_USED_INTERVAL_MS = 60 * 1000;
