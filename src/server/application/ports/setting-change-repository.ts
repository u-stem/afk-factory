import type { SettingChangeRecord } from "@/server/domain/setting-change";

/** 設定の履歴を読む条件。 */
export type SettingChangeQuery = {
  /** この時刻以後の変更を読む。null なら、始まりに端を置かない。 */
  readonly since: Date | null;
  /** この時刻より前の変更を読む。null なら、終わりに端を置かない。 */
  readonly until: Date | null;
  /** 読む件数の上限。 */
  readonly limit: number;
};

/**
 * 設定の履歴の読み出し。
 *
 * 履歴は、設定を書く保存先が、書くのと同じトランザクションで足す。この ports は、読むだけである。
 * 読み戻した行の値が正しくなければ、その行を、行の ID と読めなかった列の名前だけの行(`UnreadableSettingChange`)にして返す。
 * 1行のために、一覧の全体を読めなくせず、黙って行を飛ばしもしない。
 */
export interface SettingChangeRepository {
  /** 条件に合う変更を、新しい順に、`limit` 件まで返す。同じ時刻なら、足した順の新しい方を先にする。 */
  list(query: SettingChangeQuery): readonly SettingChangeRecord[];
}
