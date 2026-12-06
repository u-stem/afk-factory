import type { ConfigIssue } from "@/client/features/work-items/api/work-items-api";
import { code, plain, type TextPart } from "@/client/lib/text-parts";

/**
 * `.afk-factory/config.json` の誤りの1か所を、知らせの枠の文の下に並べる1行の、文の片にする。
 *
 * 誤りの種類(`problem`)で、ない、空、形が違う、の3つの文末に分ける。
 * 場所(`path`)は、名前の片にする。描くときに、コードの字体で出す(`TextParts`)。
 * リポジトリのファイルから来る文字なので、文に埋め込まずに、片のまま渡す。
 *
 * @param issue 誤りの1か所。
 * @returns 1行の文の片。
 */
export function configIssueText(issue: ConfigIssue): readonly TextPart[] {
  if (issue.kind === "json") return [plain("JSON として読めません")];
  if (issue.path === "") return [plain("ファイル全体の形が違います")];
  if (issue.problem === "missing")
    return [code(issue.path), plain(" がありません")];
  if (issue.problem === "empty") return [code(issue.path), plain(" が空です")];
  return [code(issue.path), plain(" の形が違います")];
}
