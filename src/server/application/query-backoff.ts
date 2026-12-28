/**
 * GitHub への問い合わせが回数の上限に当たったときに、問い合わせを控える時刻を、メモリに持つ。
 *
 * 使う所ごとに、別のものを作る。
 * - コメントの受け取り: 見張りが書き、タスクの詳細が読む
 * - PR の状態と CI: PR の取り込みと、CI の失敗の見張りと、落ちた CI の修正の実行が、書いて読む。着手の確かめも読む
 * サーバーを起こし直すと消える。上限に当たれば、また控える。
 */
export type QueryBackoff = {
  /** 控える時刻(UTC のミリ秒)。控えていなければ 0。過ぎた時刻が残ることもある。 */
  untilMs(): number;
  /** 控える時刻を書く。 */
  set(untilMs: number): void;
};

/** 問い合わせを控える時刻の置き場を作る。 */
export function createQueryBackoff(): QueryBackoff {
  let until = 0;
  return {
    untilMs: () => until,
    set(untilMs) {
      until = untilMs;
    },
  };
}
