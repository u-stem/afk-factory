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

/** 問題の出どころ。どの監査が、どの PR を見直して、いつ見つけたか。 */
export type ProblemSourceView = {
  /** 見つけた監査のタスク。 */
  readonly audit: { readonly id: string; readonly text: string };
  readonly pullRequest: PullRequestView | undefined;
  /** 監査の報告が確定した日。 */
  readonly day: string;
};

/**
 * 問題の出どころを、画面に出す文にする。
 *
 * @param source `audit` は見つけた監査のタスク、`pullRequest` は見直した PR(`owner/name#N`。実行が消えていれば null)、`at` は報告が確定した時刻(ISO 8601)。
 * @param now 今の時刻。年を書くかを決めるのに使う。
 * @param timeZone 日付を書く時間帯(IANA の名前)。省くと、ブラウザの時間帯。
 */
export function problemSourceOf(
  source: {
    readonly audit: { readonly id: string; readonly number: number };
    readonly pullRequest: string | null;
    readonly at: string;
  },
  now: Date,
  timeZone?: string,
): ProblemSourceView {
  return {
    audit: {
      id: source.audit.id,
      text: `監査 ${workItemRef(source.audit.number)}`,
    },
    pullRequest: pullRequestView(source.pullRequest),
    day: formatDate(new Date(source.at), now, timeZone),
  };
}
