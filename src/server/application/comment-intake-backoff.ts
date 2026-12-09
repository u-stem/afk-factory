/**
 * GitHub への問い合わせが回数の上限に当たったときに、問い合わせを控える時刻を、メモリに持つ。
 *
 * コメントの受け取りの見張りが書き、項目の詳細が読む。
 * サーバーを起こし直すと消える。上限に当たれば、また控える。
 */
export type CommentIntakeBackoff = {
  /** 控える時刻(UTC のミリ秒)。控えていなければ 0。過ぎた時刻が残ることもある。 */
  untilMs(): number;
  /** 控える時刻を書く。 */
  set(untilMs: number): void;
};

/** 問い合わせを控える時刻の置き場を作る。 */
export function createCommentIntakeBackoff(): CommentIntakeBackoff {
  let until = 0;
  return {
    untilMs: () => until,
    set(untilMs) {
      until = untilMs;
    },
  };
}
