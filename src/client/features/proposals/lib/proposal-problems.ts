import {
  problemSourceOf,
  type ProblemSourceView,
} from "@/client/features/proposals/lib/problem-source";
import { titleText } from "@/client/lib/title-parts";
import type { AuditProposalDetail } from "@/shared/api-types";
import { formatDate } from "@/shared/date-format";
import { workItemRef } from "@/shared/work-item-ref";

/** 案を挙げた監査が見つけた、起きた問題1つ。 */
export type ProblemView = ProblemSourceView & {
  readonly key: string;
  /** 監査の指摘の題。名前を囲むバッククォートは、外してある。 */
  readonly title: string;
  /** 問題の説明。報告から読めなければ undefined。 */
  readonly body: string | undefined;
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

// 直した印。直した後に始めた作業で、案がまた挙がっていなければ、印を置かない。
function fixMark(
  { findings, workItem }: Pick<AuditProposalDetail, "findings" | "workItem">,
  now: Date,
  timeZone: string | undefined,
): FixMark | undefined {
  if (workItem === null || workItem.finishedAt === null) return undefined;
  return findings.some(({ afterFix }) => afterFix)
    ? {
        itemId: workItem.id,
        itemText: workItemRef(workItem.number),
        day: formatDate(new Date(workItem.finishedAt), now, timeZone),
      }
    : undefined;
}

/**
 * 案を挙げた指摘を、起きた問題の並びにする。サーバーが返した順を保つ。直した後に始めた作業で起きた問題(`afterFix`)が先である。
 *
 * @param proposal 案の詳細。
 * @param now 今の時刻。年を書くかを決めるのに使う。
 * @param timeZone 日付を書く時間帯(IANA の名前)。省くと、ブラウザの時間帯。
 */
export function problemsOf(
  proposal: Pick<AuditProposalDetail, "findings" | "workItem">,
  now: Date,
  timeZone?: string,
): ProblemsView {
  const problems = proposal.findings.map((finding, index) => ({
    afterFix: finding.afterFix,
    view: {
      key: `${finding.workItemId} ${index}`,
      title: titleText(finding.text?.title ?? UNREADABLE_PROBLEM_TEXT),
      body: finding.text?.body,
      ...problemSourceOf(
        {
          audit: { id: finding.workItemId, number: finding.workItemNumber },
          pullRequest: finding.pullRequest,
          at: finding.at,
        },
        now,
        timeZone,
      ),
    } satisfies ProblemView,
  }));
  const [newest, ...others] = problems;
  const fix = fixMark(proposal, now, timeZone);
  return {
    newest: newest?.view,
    later: others.filter(({ afterFix }) => afterFix).map(({ view }) => view),
    fix,
    earlier: others.filter(({ afterFix }) => !afterFix).map(({ view }) => view),
  };
}
