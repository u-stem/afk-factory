import type { UpdateRecord } from "@/server/domain/update-run";

/**
 * 更新が書いた記録を読む口。
 *
 * 記録は、`afktory update --report` が書く1つのファイルで、サーバーは読むだけである。
 */
export type UpdateRecords = {
  /**
   * 記録を読む。
   *
   * @returns 記録。ファイルがないとき、読めないとき、知らない形や版のときは undefined。投げない。
   */
  readonly read: () => Promise<UpdateRecord | undefined>;
};
