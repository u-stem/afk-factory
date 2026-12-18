/** 更新の準備の止め(hold)を頼めるもっとも短い長さ(秒)。 */
export const HOLD_MIN_SECONDS = 10;

/** 更新の準備の止め(hold)を頼めるもっとも長い長さ(秒)。 */
export const HOLD_MAX_SECONDS = 600;

/**
 * 新しい作業の開始を止めている印。
 *
 * 期限(`untilMs`)を必ず持つ。更新する側が途中で消えても、期限が来れば自分で解けて、ファクトリーが止まったままにならないため。
 */
export type Hold = {
  /** 止めるのをやめる時刻(UTC のミリ秒)。この時刻になれば、止めていないものとする。 */
  readonly untilMs: number;
};

/**
 * 止めている印が、今、効いているかを答える。
 *
 * @param hold 止めている印。止めていなければ null。
 * @param nowMs 今の時刻(UTC のミリ秒)。期限ちょうどの時刻は、解けたものとする。
 * @returns 期限がまだ先なら true。
 */
export function holdActive(hold: Hold | null, nowMs: number): boolean {
  return hold !== null && hold.untilMs > nowMs;
}

/**
 * 今から `seconds` 秒の間、止める印を作る。
 *
 * @param nowMs 今の時刻(UTC のミリ秒)。
 * @param seconds 止める長さ(秒)。`HOLD_MIN_SECONDS` から `HOLD_MAX_SECONDS` の整数。
 * @returns 期限が今から `seconds` 秒後の印。
 */
export function holdFor(nowMs: number, seconds: number): Hold {
  return { untilMs: nowMs + seconds * 1000 };
}
