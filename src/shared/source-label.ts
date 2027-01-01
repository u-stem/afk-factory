import type { WorkItemSource } from "@/shared/api-types";

// null は、画面から作ったタスク。`afktory show` は、「追加元」の行を出さない。
// タスクの大半は画面から作るので、毎回「画面」と出すと、ほかの行より目立つ情報にならないため。
const LABELS: Record<WorkItemSource, string | null> = {
  ui: null,
  phone: "登録したデバイス",
  mcp: "MCP",
  cli: "CLI",
  github_issue: "GitHub の Issue",
  github_pull_request: "GitHub の PR",
  improvement: "再発防止",
  audit: "監査",
  audit_defect: "監査が見つけた不具合",
  audit_proposal: "監査の提案",
  scheduled_check: "点検",
};

/**
 * `afktory show` の「追加元」に出す文字を決める。画面の詳細は、元の Issue か PR へのリンクだけを出す。
 *
 * @param source タスクを作った入口。
 * @returns 画面以外から作ったタスクの入口の名前。画面から作ったタスクは、行を出さないので null。
 */
export function sourceLabel(source: WorkItemSource): string | null {
  return LABELS[source];
}

/**
 * Issue を指す短い表記を、描き分ける3つの部分にする。
 *
 * 表記の形(`owner/name#12`)の SSOT である。画面のリンクは、所有者を淡く、名前を強く描くため、部分ごとに受ける。
 * 所有者には、スラッシュを含める。つなぐと、`issueReference` と同じ文字になる。
 *
 * @param issue Issue のリポジトリの正式な表記(`owner/name`)と、番号。
 * @returns 所有者(`owner/`)、名前(`name`)、番号(`#12`)。スラッシュがない表記は、すべて名前にする。
 */
export function issueReferenceParts(issue: {
  readonly repository: string;
  readonly number: number;
}): {
  readonly owner: string;
  readonly name: string;
  readonly number: string;
} {
  const slash = issue.repository.indexOf("/");
  return {
    owner: issue.repository.slice(0, slash + 1),
    name: issue.repository.slice(slash + 1),
    number: `#${issue.number}`,
  };
}

/**
 * Issue を指す短い表記を作る。`afktory show` の行が使う。
 *
 * @param issue Issue のリポジトリの正式な表記(`owner/name`)と、番号。
 * @returns `owner/name#12` の形の表記。
 */
export function issueReference(issue: {
  readonly repository: string;
  readonly number: number;
}): string {
  const { owner, name, number } = issueReferenceParts(issue);
  return `${owner}${name}${number}`;
}
