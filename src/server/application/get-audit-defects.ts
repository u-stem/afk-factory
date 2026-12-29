import type { AuditDefectStore } from "@/server/application/ports/audit-defect-store";
import type { AuditDefect } from "@/server/domain/audit-defect";

export type GetAuditDefects = () => readonly AuditDefect[];

export type GetAuditDefect = (number: number) => AuditDefect | undefined;

/**
 * 監査が見つけた不具合を、すべて返すユースケースを作る。
 *
 * 読むだけで、何も書かない。不具合の文は、監査のエージェントが書いた文である。
 * 人の入口(画面)だけが呼ぶ。MCP の入口には渡さない(docs/development/entries.md)。
 *
 * @param deps 不具合の保存先(`defects`)。
 * @returns 扱いによらず、新しい順に返す関数。
 */
export function createGetAuditDefects(deps: {
  readonly defects: Pick<AuditDefectStore, "list">;
}): GetAuditDefects {
  return () => deps.defects.list();
}

/**
 * 監査が見つけた不具合1件を返すユースケースを作る。渡す入口は、一覧と同じである。
 *
 * @param deps 不具合の保存先(`defects`)。
 * @returns 不具合の番号を受け取る関数。なければ undefined を返す。
 */
export function createGetAuditDefect(deps: {
  readonly defects: Pick<AuditDefectStore, "find">;
}): GetAuditDefect {
  return (number) => deps.defects.find(number);
}
