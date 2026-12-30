/**
 * 前の更新が終わった時刻を読む口。
 *
 * 時刻は、`afktory update` が書く1つのファイル(`last-update.json`)にあり、サーバーは読むだけである。
 * 更新の記録(`UpdateRecords`)は使わない。端末の更新は書かず、何も変えずに断られた更新も上書きするため。
 */
export type LastUpdate = {
  /**
   * サービスを止める段階に進んだ最後の更新が、終わった時刻。失敗した更新も含む。
   * 更新の途中は、止める段階に入った時刻である。
   *
   * 同期で読む。自動の更新を予約できるかの問い(`UpdateRun.canReserveAutomatic`)が、同期の関数のため。
   *
   * @returns 時刻(UTC のミリ秒)。ファイルがないとき、読めないとき、知らない形や版のときは null。投げない。
   */
  readonly endedAtMs: () => number | null;
};
