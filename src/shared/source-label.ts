import type { WorkItemSource } from "@/shared/api-types";

// null は、画面から作った項目。属性の欄に行を出さない。
// 項目の大半は画面から作るので、毎回「画面」と出すと、ほかの行より目立つ情報にならないため。
const LABELS: Record<WorkItemSource, string | null> = {
  ui: null,
  mcp: "MCP",
  cli: "CLI",
  github_issue: "GitHub の Issue",
};

/**
 * 属性の「追加元」に出す文字を決める。
 *
 * @param source 項目を作った入口。
 * @returns 画面以外から作った項目の入口の名前。画面から作った項目は、行を出さないので null。
 */
export function sourceLabel(source: WorkItemSource): string | null {
  return LABELS[source];
}

/**
 * Issue を指す短い表記を作る。画面のリンクの文字と、`afkctl show` の行が使う。
 *
 * @param issue Issue のリポジトリの正式な表記(`owner/name`)と、番号。
 * @returns `owner/name#12` の形の表記。
 */
export function issueReference(issue: {
  readonly repository: string;
  readonly number: number;
}): string {
  return `${issue.repository}#${issue.number}`;
}
