import type { ConfigIssue } from "@/client/features/work-items/api/work-items-api";

/**
 * `.afk-factory/config.json` の誤りの1か所を、1行の文にする。知らせの枠の文の下に並べる。
 *
 * 場所(`path`)は、バッククォートで囲む。描くときに、コードの字体で出す(`splitCodeSpans`)。
 *
 * @param issue 誤りの1か所。
 * @returns 文。
 */
export function configIssueText(issue: ConfigIssue): string {
  if (issue.kind === "json") return "JSON として読めません";
  if (issue.path === "") return "ファイル全体の形が違います";
  return `\`${issue.path}\` の形が違います`;
}
