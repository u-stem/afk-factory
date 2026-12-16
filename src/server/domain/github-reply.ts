import type { ChangeRequestReplyKind } from "@/server/domain/change-request";
import {
  FACTORY_POST_MARKER,
  type GithubCommentKind,
} from "@/server/domain/github-comment";
import type { ReviewFinding } from "@/server/domain/pull-request-review";
import { isFullName } from "@/server/domain/repository-name";
import { findingHeadline } from "@/server/domain/review-post";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

const REPLY_POST_STATES = [
  "posting",
  "posted",
  "held",
  "failed",
  "skipped",
] as const;

/**
 * GitHub への返信1件の、投稿の状態。
 *
 * - `posting`: 投稿を始める印を書いた。GitHub を呼ぶ前に書き、呼んだ結果を書くまで残る。結果を書く前に止まると、結果が分からない
 * - `posted`: 本文を含めて投稿した
 * - `held`: 止めた。投稿していない。本文が決まりに当たった(`HeldReason`)
 * - `failed`: 投稿できなかった。確かに断られたなら、数回まで試し直す。結果が分からないものは、試し直さない
 * - `skipped`: 投稿しなかった。PR が今の状態でないなど(`SkippedReason`)
 *
 * `github_posts.state` は CHECK を付けず、この値で決める。
 */
export type ReplyPostState = (typeof REPLY_POST_STATES)[number];

/**
 * 値が `ReplyPostState` かを答える。DB の状態の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isReplyPostState(value: string): value is ReplyPostState {
  return REPLY_POST_STATES.some((state) => state === value);
}

/**
 * 本文を止めた理由の区分。止めた本文の中身は、記録に書かない。
 *
 * - `local_path`: この Mac のフォルダのパスを短い名前に書き換えても、この Mac のパスかユーザー名が残る
 * - `mention_found`: 書き換えても、宛先を含む語(`@名前`)がコードの外に残るか、書き換えが落ち着かなかった
 * - `leak_found`: 秘密の値の走査が、何かを見つけた
 * - `leak_scan_failed`: 秘密の値の走査を終えられなかった
 */
type HeldReason =
  "local_path" | "mention_found" | "leak_found" | "leak_scan_failed";

/**
 * 投稿しなかった理由。
 *
 * - `pull_request_closed`: PR が、マージされずに閉じられた(開いていなく、マージされてもいない)
 * - `pull_request_merged`: PR がマージされた
 * - `head_changed`: PR の先頭が、ファクトリーが最後に push したコミットではない
 * - `pull_request_unreadable`: GitHub が PR を返さない(見つからない、権限がない)
 * - `no_thread`: レビューのコメントなのに、スレッドの ID がない
 * - `no_pushed_commit`: 直したと答えたのに、この実行が push したコミットがない
 * - `newer_push`: 失敗か中止の知らせなのに、その実行の後に、同じ PR への実行が push した。「PR は変わっていません」が、事実と違うため
 */
type SkippedReason =
  | "pull_request_closed"
  | "pull_request_merged"
  | "head_changed"
  | "pull_request_unreadable"
  | "no_thread"
  | "no_pushed_commit"
  | "newer_push";

/**
 * 投稿できなかった理由。
 *
 * - `rejected`: GitHub か gh が、確かに断った。何も書かれていない。数回まで試し直す
 * - `rate_limited`: GitHub の回数の上限に当たった。何も書かれていない。試す回数に数えず、間を空けて試し直す
 * - `unknown_outcome`: 書かれたか分からない(時間切れ、サーバーが止まった、答えが読めない)。試し直さない
 */
type FailedReason = "rejected" | "rate_limited" | "unknown_outcome";

/** 投稿の記録に書く理由の区分。状態ごとに、取りうる区分が決まる。 */
export type ReplyPostReason = HeldReason | SkippedReason | FailedReason;

const REPLY_POST_REASONS: readonly string[] = [
  "local_path",
  "mention_found",
  "leak_found",
  "leak_scan_failed",
  "pull_request_closed",
  "pull_request_merged",
  "head_changed",
  "pull_request_unreadable",
  "no_thread",
  "no_pushed_commit",
  "newer_push",
  "rejected",
  "rate_limited",
  "unknown_outcome",
];

/**
 * 値が `ReplyPostReason` かを答える。DB の理由の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isReplyPostReason(value: string): value is ReplyPostReason {
  return REPLY_POST_REASONS.includes(value);
}

/** GitHub への返信1件の、投稿の記録。画面と CLI が、1行の状態にする。 */
export type ReplyPost = {
  readonly state: ReplyPostState;
  readonly reason: ReplyPostReason | null;
  /** GitHub を呼んだ回数。 */
  readonly attempts: number;
  /** 投稿したコメントの URL。GitHub が返した、同じリポジトリの `https://github.com/` の URL だけを持つ(`trustedCommentUrl`)。 */
  readonly url: string | null;
  /** 状態を最後に書いた時刻。 */
  readonly updatedAt: Date;
};

/** 確かに断られた投稿を試し直す回数の上限(最初の1回を含む)。 */
export const MAX_POST_ATTEMPTS = 3;

/** 確かに断られた投稿を、試し直すまで待つ長さ(ミリ秒)。 */
export const POST_RETRY_DELAY_MS = 5 * 60 * 1000;

/** 投稿を始めた印から、結果が分からないものとみなすまでの長さ(ミリ秒)。gh の時間切れより十分に長くする。 */
export const STALE_POSTING_MS = 15 * 60 * 1000;

/** 実行が終わってから、返信を投稿する対象にする長さ(ミリ秒)。止まっていた後に、古い返信を今さら投稿しないため。 */
export const POST_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * 確かに書かれていない失敗の理由かを答える。結果が分からない失敗(`unknown_outcome`)は、含まない。
 *
 * @param reason 失敗の理由。
 */
export function isNotWrittenReason(reason: ReplyPostReason | null): boolean {
  return reason === "rejected" || reason === "rate_limited";
}

/**
 * 投稿を、いま試し直してよいかを答える。
 *
 * 確かに書かれていない失敗(`isNotWrittenReason`)だけが、待つ長さ(`POST_RETRY_DELAY_MS`)の後に試し直せる。
 * 断られた(`rejected`)投稿は、さらに回数の上限(`MAX_POST_ATTEMPTS`)の中でだけ試し直せる。
 * 回数の上限に当たった(`rate_limited`)投稿は、回数に数えないので、上限なしで試し直せる。
 * 結果が分からない投稿は、書かれているかもしれないので、試し直さない。
 *
 * @param post 投稿の記録。
 * @param now 今の時刻。
 */
export function canRetryPost(post: ReplyPost, now: Date): boolean {
  return (
    post.state === "failed" &&
    isNotWrittenReason(post.reason) &&
    (post.reason === "rate_limited" || post.attempts < MAX_POST_ATTEMPTS) &&
    now.getTime() - post.updatedAt.getTime() >= POST_RETRY_DELAY_MS
  );
}

const THREAD_RESOLVE_STATES = ["resolved", "failed", "skipped"] as const;

/**
 * 返信したスレッドを解決した結果の状態。レビューの指摘への返信(`review_finding`)だけが持つ。
 *
 * - `resolved`: スレッドは解決済みである。解決したか、解決済みだったか、スレッドが消えていた(`already_resolved`、`thread_gone`)
 * - `failed`: 解決できなかった。数回まで試し直す
 * - `skipped`: 解決しなかった。PR が今の状態でないなど(`ThreadResolveReason`)
 *
 * 解決は、重ねても何も変わらないので、結果が分からなくても、試し直してよい。
 * `github_posts.resolve_state` は CHECK を付けず、この値で決める。
 */
export type ThreadResolveState = (typeof THREAD_RESOLVE_STATES)[number];

/**
 * 値が `ThreadResolveState` かを答える。DB の状態の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isThreadResolveState(
  value: string,
): value is ThreadResolveState {
  return THREAD_RESOLVE_STATES.some((state) => state === value);
}

const THREAD_RESOLVE_REASONS = [
  "already_resolved",
  "thread_gone",
  "rejected",
  "rate_limited",
  "unknown_outcome",
  "pull_request_closed",
  "pull_request_merged",
  "head_changed",
  "pull_request_unreadable",
  "thread_has_replies",
  "unread_reply",
] as const;

/**
 * スレッドを解決した結果の理由。
 *
 * - `already_resolved`: スレッドは、解決する前から、解決済みだった
 * - `thread_gone`: スレッドが、GitHub から消えていた
 * - `rejected`、`rate_limited`、`unknown_outcome`: 解決できなかった理由。意味は `FailedReason` と同じである
 * - `pull_request_closed`、`pull_request_merged`、`head_changed`、`pull_request_unreadable`: 解決しなかった理由。意味は `SkippedReason` と同じである
 * - `thread_has_replies`: 解決しなかった。スレッドに、ログインしているユーザー以外の書き手がいる。人の返信が、再レビューのきっかけから外れないようにするため
 * - `unread_reply`: 再レビューが片づいたと判断したスレッドを、まだ解決していない。再レビューが読んでいない、人の返信があるため(`ReviewThreadResolveStore.findUnreadReplies`)。解決できなかった(`failed`)状態で書き、回数に数えない。返信を再レビューが読んだ後の回で、解決する
 */
export type ThreadResolveReason = (typeof THREAD_RESOLVE_REASONS)[number];

/**
 * 値が `ThreadResolveReason` かを答える。DB の理由の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isThreadResolveReason(
  value: string,
): value is ThreadResolveReason {
  return THREAD_RESOLVE_REASONS.some((reason) => reason === value);
}

/** 返信したスレッドを解決した結果の記録。画面と CLI が、返信の下の1行にする。 */
export type ThreadResolve = {
  readonly state: ThreadResolveState;
  readonly reason: ThreadResolveReason | null;
  /** 解決を試して、確かに断られたか、結果が分からなかった回数。回数の上限に当たった回は、数えない。 */
  readonly attempts: number;
  /** 結果を最後に書いた時刻。 */
  readonly updatedAt: Date;
};

/**
 * 返信したスレッドを、解決するかを答える。
 *
 * 直したと答えて(`fix`)、その実行がコミットを push したときだけ、解決する。
 * 質問への答え(`answer`)と、見送り(`decline`)は、返信だけを書いて、スレッドを開いたままにする。人が読むため。
 *
 * @param kind 答えの種類。
 * @param pushedSha この実行が push したコミット。push していなければ null。
 */
export function resolvesThread(
  kind: ChangeRequestReplyKind,
  pushedSha: string | null,
): boolean {
  return kind === "fix" && pushedSha !== null;
}

/**
 * スレッドの解決を、いま試し直してよいかを答える。
 *
 * 解決できなかった(`failed`)ものだけが、待つ長さ(`POST_RETRY_DELAY_MS`)の後に試し直せる。
 * 回数の上限に当たった(`rate_limited`)ものと、読んでいない返信で待つ(`unread_reply`)ものは、回数に数えないので、上限なしで試し直せる。ほかは、回数の上限(`MAX_POST_ATTEMPTS`)の中でだけ試し直せる。
 * 結果が分からない(`unknown_outcome`)ものも、試し直す。解決は、重ねても何も変わらないので、二重の害がない。
 * 返信の投稿(`canRetryPost`)とは、ここだけが違う。
 *
 * @param resolve 解決の記録。
 * @param now 今の時刻。
 */
export function canRetryResolve(resolve: ThreadResolve, now: Date): boolean {
  return (
    resolve.state === "failed" &&
    (resolve.reason === "rate_limited" ||
      resolve.attempts < MAX_POST_ATTEMPTS) &&
    now.getTime() - resolve.updatedAt.getTime() >= POST_RETRY_DELAY_MS
  );
}

// 解決の記録を数えた結果を並べる、状態の順。
const COUNT_ORDER: readonly ThreadResolveState[] = [
  "resolved",
  "skipped",
  "failed",
];

/** 同じ結果の、解決の記録の数。画面と CLI が、結果を数えて、1行にする。 */
export type ThreadResolveCount = {
  readonly state: ThreadResolveState;
  readonly reason: ThreadResolveReason | null;
  /** これから試し直すか。回数の上限(`MAX_POST_ATTEMPTS`)に達しておらず、解決を試す期間の中なら真。解決できなかった記録だけが、意味を持つ。 */
  readonly retry: boolean;
  readonly count: number;
};

/**
 * 解決の記録を、状態と理由と試し直すかで、まとめて数える。
 *
 * 並びは、解決した、解決しなかった、解決できなかったの順にする。同じ状態の中は、理由の順に、試し直すものを先にする。
 * 解決を試す期間(`REVIEW_POST_WINDOW_MS`)を過ぎたら、試し直さない。回数の上限に当たった(`rate_limited`)記録と、読んでいない返信を待つ(`unread_reply`)記録は、回数に数えないので、期間だけが終わりを決める。
 *
 * @param resolves 解決の記録。
 * @param windowOpen 解決を試す期間の中か。再レビューを送ってから、期間を過ぎていなければ真。
 */
export function countThreadResolves(
  resolves: readonly ThreadResolve[],
  windowOpen: boolean,
): readonly ThreadResolveCount[] {
  const counts = new Map<string, ThreadResolveCount>();
  for (const resolve of resolves) {
    const retry = windowOpen && resolve.attempts < MAX_POST_ATTEMPTS;
    const key = `${resolve.state}|${resolve.reason ?? ""}|${retry}`;
    const known = counts.get(key);
    counts.set(
      key,
      known === undefined
        ? { state: resolve.state, reason: resolve.reason, retry, count: 1 }
        : { ...known, count: known.count + 1 },
    );
  }
  return [...counts.values()].toSorted(
    (a, b) =>
      COUNT_ORDER.indexOf(a.state) - COUNT_ORDER.indexOf(b.state) ||
      (a.reason ?? "").localeCompare(b.reason ?? "") ||
      Number(b.retry) - Number(a.retry),
  );
}

// 返信の枠の2行目。答えの種類ごとに決まる(`fix` は、コミットを添えるので `composeReply` が作る)。
const ANSWER_LINE = "質問に回答します。";
const DECLINE_LINE = "対応を見送りました。";

/**
 * 返信の最後に置く、自動の返信であることを伝える1行。小さな文字で出る。
 *
 * エージェントの文は、HTML のタグを文字にして書くので、この行を偽造できない。
 */
export const REPLY_FOOTER = "<sub>AFK Factory による自動の返信です</sub>";

/** 実行が失敗か中止で終わったときに、PR に1回だけ書く、決まった文。 */
export const FAILURE_NOTICE = `${FACTORY_POST_MARKER}\n対応できませんでした。PR は変わっていません。\n\n${REPLY_FOOTER}`;

// 返信の枠の1行目に出す、コミットの SHA。16進数の40桁か64桁だけを通す。
function shortCommit(sha: string): string | undefined {
  return /^[0-9a-f]{40,64}$/.test(sha)
    ? sha.slice(0, SHORT_SHA_LENGTH)
    : undefined;
}

/**
 * 答えの種類ごとに決まる、返信の枠の1行を作る。
 *
 * @param kind 答えの種類。
 * @param commitSha この実行が push したコミット。push していなければ null。
 * @returns 枠の1行。`fix` なのに、使えるコミットがなければ undefined。
 */
export function replyHead(
  kind: ChangeRequestReplyKind,
  commitSha: string | null,
): string | undefined {
  switch (kind) {
    case "answer":
      return ANSWER_LINE;
    case "decline":
      return DECLINE_LINE;
    case "fix": {
      const sha = commitSha === null ? undefined : shortCommit(commitSha);
      return sha === undefined ? undefined : `\`${sha}\` で対応しました。`;
    }
  }
}

/**
 * 返信のコメントの全文を作る。1行目は、いつも `FACTORY_POST_MARKER`、最後の行は、いつも `REPLY_FOOTER` である。
 *
 * 枠は、ファクトリーが決める。名前や宛先は入れない。
 * 答えの種類が `fix` のときは、枠の2行目に、この実行が push したコミットの SHA(`SHORT_SHA_LENGTH` 桁)を書く。
 * `replyLink` があれば、「返信先」の行を足す。PR の会話に書く返信が、どのコメントへの返信かを示すため。
 * 枠と本文の間は、空行を1つ挟む。本文は、エージェントが書いた Markdown を、そのまま書く。引用にしない。
 *
 * @param input `kind` は答えの種類。`commitSha` は、この実行が push したコミット。`replyLink` は、返信先のコメントの URL。
 *   `body` は、`preparePostText` が返した本文。
 * @returns コメントの全文。`fix` なのに、使えるコミットがなければ undefined。
 */
export function composeReply(input: {
  readonly kind: ChangeRequestReplyKind;
  readonly commitSha: string | null;
  readonly replyLink: string | null;
  readonly body: string;
}): string | undefined {
  const head = replyHead(input.kind, input.commitSha);
  if (head === undefined) return undefined;
  const lines = [FACTORY_POST_MARKER, head];
  if (input.replyLink !== null) lines.push(`返信先: ${input.replyLink}`);
  return [
    lines.join("\n"),
    ...(input.body === "" ? [] : [input.body]),
    REPLY_FOOTER,
  ].join("\n\n");
}

/**
 * レビューの本文に書いた指摘への、答え1件。題と本文は、呼ぶ側が書く文にしたもの(`PostTextPreparer.prepare`)である。
 */
export type FindingAnswer = {
  /** 指摘の中身の ID。 */
  readonly id: string;
  readonly label: ReviewFinding["label"];
  /** 題。1行の文(`inline`)にしたもの。 */
  readonly title: string;
  /** 答えの種類ごとの枠の1行(`replyHead`)。 */
  readonly head: string;
  readonly body: string;
};

// 本文に書いた指摘への返信の、枠の2行目。
const FINDING_ANSWERS_LINE = "レビューの本文に書いた指摘に答えます。";

/**
 * PR の会話の1つのコメントの長さの上限(UTF-16 の単位の数)。GitHub の上限(65536)より小さくする。
 *
 * 本文に書いた指摘への返信は、これを超えるときだけ、複数のコメントに分ける(`packFindingAnswers`)。
 */
export const REPLY_COMMENT_MAX_LENGTH = 60_000;

/**
 * レビューの本文に書いた指摘への答えを、1つのコメントにまとめた全文を作る。
 *
 * 1行目は、いつも `FACTORY_POST_MARKER`、最後の行は、いつも `REPLY_FOOTER` である。
 * 2行目は決まった文で、`reviewLink` があれば、3行目に「返信先」の行を足す。
 * 答えは、渡した順に並べる。1件ごとに、指摘の1行目(`findingHeadline`)、答えの種類の枠の行、空行、本文を書く。
 * 本文が空なら、空行も本文も書かない。
 *
 * @param input `reviewLink` は、書いたレビューの URL。`replyLink` が作ったものだけを渡す。`answers` は、答え。
 */
export function composeFindingAnswers(input: {
  readonly reviewLink: string | null;
  readonly answers: readonly FindingAnswer[];
}): string {
  const frame = [FACTORY_POST_MARKER, FINDING_ANSWERS_LINE];
  if (input.reviewLink !== null) frame.push(`返信先: ${input.reviewLink}`);
  return [
    frame.join("\n"),
    ...input.answers.map((answer) =>
      [
        findingHeadline(answer.label, answer.title),
        answer.head,
        ...(answer.body === "" ? [] : ["", answer.body]),
      ].join("\n"),
    ),
    REPLY_FOOTER,
  ].join("\n\n");
}

/**
 * 答えを、長さの上限(`REPLY_COMMENT_MAX_LENGTH`)に収まる、少ない数のコメントに分ける。
 *
 * 渡した順に、先頭から詰める。次の答えを足すと、上限を超えるときに、次のコメントを始める。
 * 1件だけで上限を超える答えは、そのまま1件のコメントにする。
 *
 * @param input `composeFindingAnswers` と同じ。
 * @returns コメントの全文と、そこに入れた答えの ID。答えがなければ空。
 */
export function packFindingAnswers(input: {
  readonly reviewLink: string | null;
  readonly answers: readonly FindingAnswer[];
}): readonly { readonly text: string; readonly ids: readonly string[] }[] {
  const comments: { text: string; ids: string[] }[] = [];
  let current: FindingAnswer[] = [];
  const flush = (): void => {
    if (current.length === 0) return;
    comments.push({
      text: composeFindingAnswers({ ...input, answers: current }),
      ids: current.map((answer) => answer.id),
    });
  };
  for (const answer of input.answers) {
    const grown = [...current, answer];
    if (
      current.length > 0 &&
      composeFindingAnswers({ ...input, answers: grown }).length >
        REPLY_COMMENT_MAX_LENGTH
    ) {
      flush();
      current = [answer];
    } else {
      current = grown;
    }
  }
  flush();
  return comments;
}

/**
 * PR の会話に書く返信が答える、コメントの URL を作る。ファクトリーが作る。
 *
 * 値は、確かめた `owner/name` と整数から作る。コメントの本文や、GitHub が返した URL は使わない。
 * 会話のコメントは `#issuecomment-<ID>`、レビューは `#pullrequestreview-<ID>`。
 * レビューのコメントは、スレッドに返すので、リンクを持たない。
 *
 * @param input リポジトリ、PR の番号、種別、コメントの整数の ID。
 * @returns URL。レビューのコメントと、値が形に合わないときは null。
 */
export function replyLink(input: {
  readonly repository: string;
  readonly prNumber: number;
  readonly kind: GithubCommentKind;
  readonly databaseId: number;
}): string | null {
  if (
    input.kind === "review_comment" ||
    !isFullName(input.repository) ||
    !Number.isSafeInteger(input.prNumber) ||
    input.prNumber < 1 ||
    !Number.isSafeInteger(input.databaseId) ||
    input.databaseId < 1
  ) {
    return null;
  }
  const anchor =
    input.kind === "issue_comment" ? "issuecomment" : "pullrequestreview";
  return `https://github.com/${input.repository}/pull/${input.prNumber}#${anchor}-${input.databaseId}`;
}

/**
 * GitHub が返した、投稿したコメントの URL を、記録に残してよいかを決める。
 *
 * 同じリポジトリの PR を指す、`https://github.com/` の URL だけを通す。ほかは null にして、画面にリンクを出さない。
 *
 * @param url GitHub が返した URL。
 * @param repository 返信したリポジトリの正式な表記。
 * @returns 通した URL。通さなければ null。
 */
export function trustedCommentUrl(
  url: string,
  repository: string,
): string | null {
  if (!isFullName(repository)) return null;
  const prefix = `https://github.com/${repository}/pull/`;
  if (!url.toLowerCase().startsWith(prefix.toLowerCase())) return null;
  return /^\d+#[A-Za-z0-9_-]+$/.test(url.slice(prefix.length)) ? url : null;
}
