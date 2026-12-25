import type {
  PreviousServerStart,
  ServerStartReason,
  ServerStopSignal,
} from "@/server/domain/server-start";

/** サーバーの起動の記録の保存先。1回の起動につき1行である。 */
export interface ServerStartStore {
  /**
   * いちばん新しい起動の記録を読む。
   *
   * @returns 記録。1つもなければ null。
   */
  latest(): PreviousServerStart | null;
  /**
   * 起動を1行足す。最初の1行なら、同じトランザクションで、この記録を始めた時刻も残す。
   *
   * @param start 起動した時刻と、サーバーの pid と、起動した理由。
   * @returns 足した行の ID。
   */
  add(start: {
    readonly startedAt: Date;
    readonly pid: number;
    readonly reason: ServerStartReason;
  }): number;
  /**
   * 終わりの記録を書く。すでに書いてあれば、変えない。
   *
   * @param id `add` が返した行の ID。
   * @param end 合図を受けた時刻と、その合図。
   */
  end(
    id: number,
    end: { readonly at: Date; readonly by: ServerStopSignal },
  ): void;
  /**
   * 境より前の起動を消し、同じトランザクションで、記録が揃っている始まりを境まで進める。
   *
   * いちばん新しい行は、古くても消さない。次の起動の理由を決める材料だからである。
   *
   * @param threshold 境の時刻(UTC のミリ秒)。
   * @returns 消した行の数。
   */
  purgeBefore(threshold: number): number;
}
