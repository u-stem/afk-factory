import type { AuditProposalDetail } from "@/shared/api-types";
import { formatDate } from "@/shared/date-format";
import { workItemRef } from "@/shared/work-item-ref";

// `owner/name#N` の形。リポジトリの名前に `/` と空白は入らない。
const PULL_REQUEST_REF = /^([^/\s#]+)\/([^/\s#]+)#(\d+)$/;

// 見直した PR。`url` は GitHub のページで、表記の形が読めなければ undefined。
type PullRequestView = {
  readonly text: string;
  readonly url: string | undefined;
};

// 見直した PR の表し方。どれも同じ持ち主のことが多いので、持ち主は省く。PR を作った実行が消えていれば undefined。
function pullRequestView(ref: string | null): PullRequestView | undefined {
  if (ref === null) return undefined;
  const match = PULL_REQUEST_REF.exec(ref);
  if (match === null) return { text: ref, url: undefined };
  const [, owner, name, number] = match;
  return {
    text: `${name}#${number}`,
    url: `https://github.com/${owner}/${name}/pull/${number}`,
  };
}

/** 案を挙げた監査が見つけた、起きた問題1つ。 */
export type ProblemView = {
  readonly key: string;
  readonly title: string;
  /** 問題の説明。報告から読めなければ undefined。 */
  readonly body: string | undefined;
  /** 見つけた監査のタスク。 */
  readonly audit: { readonly id: string; readonly text: string };
  readonly pullRequest: PullRequestView | undefined;
  /** 監査の報告が確定した日。 */
  readonly day: string;
};

/** 問題の並びに挟む、案から足したタスクが完了した印。この印より上の問題は、直した後に起きている。 */
export type FixMark = {
  readonly itemId: string;
  readonly itemText: string;
  readonly day: string;
};

/** 詳細の本文に並べる問題。 */
export type ProblemsView = {
  /** いちばん新しい問題。説明まで、開いたまま見せる。 */
  readonly newest: ProblemView | undefined;
  /** 直した印より上に並べる、ほかの問題。 */
  readonly later: readonly ProblemView[];
  /** 直した印。直した後に挙がっていなければ undefined。 */
  readonly fix: FixMark | undefined;
  /** 直した印より下に並べる問題。印がなければ、ほかの問題のすべて。 */
  readonly earlier: readonly ProblemView[];
};

// 指摘の文を、監査の報告から読めなかったときの、問題の見出し。
const UNREADABLE_PROBLEM_TEXT = "この問題の文は、読めませんでした";

/**
 * 案を挙げた指摘を、起きた問題の並びにする。サーバーが返した、新しい順を保つ。
 *
 * @param proposal 案の詳細。
 * @param now 今の時刻。年を書くかを決めるのに使う。
 * @param timeZone 日付を書く時間帯(IANA の名前)。省くと、ブラウザの時間帯。
 */
export function problemsOf(
  proposal: Pick<AuditProposalDetail, "findings" | "workItem" | "recurrences">,
  now: Date,
  timeZone?: string,
): ProblemsView {
  const dayOf = (iso: string) => formatDate(new Date(iso), now, timeZone);
  const problems = proposal.findings.map((finding, index) => ({
    at: finding.at,
    view: {
      key: `${finding.workItemId} ${index}`,
      title: finding.text?.title ?? UNREADABLE_PROBLEM_TEXT,
      body: finding.text?.body,
      audit: {
        id: finding.workItemId,
        text: `監査 ${workItemRef(finding.workItemNumber)}`,
      },
      pullRequest: pullRequestView(finding.pullRequest),
      day: dayOf(finding.at),
    } satisfies ProblemView,
  }));
  const [newest, ...others] = problems;
  const { workItem, recurrences } = proposal;
  // 直した後に挙がった案だけが、直した時刻を持つ。
  const fixedAt = recurrences === 0 ? undefined : workItem?.finishedAt;
  const fix =
    workItem === null || fixedAt == null
      ? undefined
      : {
          itemId: workItem.id,
          itemText: workItemRef(workItem.number),
          day: dayOf(fixedAt),
        };
  // どちらも、サーバーが同じ形(UTC の ISO 8601)で返すので、文字のまま比べられる。
  const isLater = ({ at }: { at: string }) => fixedAt != null && at > fixedAt;
  return {
    newest: newest?.view,
    later: others.filter(isLater).map(({ view }) => view),
    fix,
    earlier: others
      .filter((problem) => !isLater(problem))
      .map(({ view }) => view),
  };
}
