import type { AgentDraft } from "@/server/domain/config-draft";

/** 形に合わない場所。`path` はスキーマの鍵と配列の番号を `.` でつないだもの。`code` は zod の誤りの種類。どちらもエージェントの文を含まない。 */
export type DraftIssue = { readonly path: string; readonly code: string };

/** 設定の案の形。エージェントに渡す JSON Schema と、返ってきた値の確かめ方を組にする。 */
export type ConfigDraftFormat = {
  /** `--json-schema` に渡す JSON Schema の文字列。 */
  readonly jsonSchema: string;
  /**
   * エージェントが返した値を、案の形に確かめる。
   *
   * @param value 確かめる値。
   * @returns 形に合えば案。合わなければ、誤りの場所(上限の件数まで)。
   */
  parse(
    value: unknown,
  ):
    | { readonly ok: true; readonly draft: AgentDraft }
    | { readonly ok: false; readonly issues: readonly DraftIssue[] };
};
