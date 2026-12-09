import type { ChangeRequestReplyKind } from "@/server/domain/change-request";
import {
  AUTO_REPLY_MARKER,
  type GithubCommentKind,
} from "@/server/domain/github-comment";
import { isFullName } from "@/server/domain/repository-name";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

const REPLY_POST_STATES = [
  "posting",
  "posted",
  "posted_frame_only",
  "held",
  "failed",
  "skipped",
] as const;

/**
 * GitHub への返信1件の、投稿の状態。
 *
 * - `posting`: 投稿を始める印を書いた。GitHub を呼ぶ前に書き、呼んだ結果を書くまで残る。結果を書く前に止まると、結果が分からない
 * - `posted`: 本文を含めて投稿した
 * - `posted_frame_only`: 決まった枠だけを投稿した。本文は、ワークフローの関所で外した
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
 * - `url`: 同じリポジトリの github.com の外を指す URL がある
 * - `local_path`: この Mac のホームのフォルダ、ファクトリーのデータのフォルダ、OS のユーザー名のパスがある
 * - `copied_text`: 画面で打った依頼の文と、長く重なる
 * - `leak_found`: 秘密の値の走査が、何かを見つけた
 * - `leak_scan_failed`: 秘密の値の走査を終えられなかった
 */
type HeldReason =
  "url" | "local_path" | "copied_text" | "leak_found" | "leak_scan_failed";

/**
 * 本文を外して、枠だけを投稿した理由。
 *
 * - `comment_workflow`: 既定のブランチに、コメントで動くワークフローがある
 * - `workflow_unreadable`: 既定のブランチのワークフローを読めなかった
 */
type FrameOnlyReason = "comment_workflow" | "workflow_unreadable";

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
export type ReplyPostReason =
  HeldReason | FrameOnlyReason | SkippedReason | FailedReason;

const REPLY_POST_REASONS: readonly string[] = [
  "url",
  "local_path",
  "copied_text",
  "leak_found",
  "leak_scan_failed",
  "comment_workflow",
  "workflow_unreadable",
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

// 返信の枠の2行目。答えの種類ごとに決まる(`fix` は、コミットを添えるので `composeReply` が作る)。
const ANSWER_LINE = "質問に回答します。";
const DECLINE_LINE = "対応を見送りました。";

/** 本文を外した枠に添える、決まった1行。 */
export const FRAME_ONLY_NOTE = "内容は、ファクトリーの画面で読めます。";

/** 実行が失敗か中止で終わったときに、PR に1回だけ書く、決まった文。 */
export const FAILURE_NOTICE = `${AUTO_REPLY_MARKER}\n対応できませんでした。PR は変わっていません。`;

// 返信の枠の1行目に出す、コミットの SHA。16進数の40桁か64桁だけを通す。
function shortCommit(sha: string): string | undefined {
  return /^[0-9a-f]{40,64}$/.test(sha)
    ? sha.slice(0, SHORT_SHA_LENGTH)
    : undefined;
}

/**
 * 返信のコメントの全文を作る。1行目は、いつも `AUTO_REPLY_MARKER` である。
 *
 * 枠は、ファクトリーが決める。名前や宛先は入れない。
 * 答えの種類が `fix` のときは、枠の2行目に、この実行が push したコミットの SHA(`SHORT_SHA_LENGTH` 桁)を書く。
 * `replyLink` があれば、「返信先」の行を足す。PR の会話に書く返信が、どのコメントへの返信かを示すため。
 * `body` が null のときは、本文を外した枠(`FRAME_ONLY_NOTE` を添える)だけを返す。
 *
 * @param input `kind` は答えの種類。`commitSha` は、この実行が push したコミット。`replyLink` は、返信先のコメントの URL。
 *   `body` は、`renderReplyBody` が返した本文。外すときは null。
 * @returns コメントの全文。`fix` なのに、使えるコミットがなければ undefined。
 */
export function composeReply(input: {
  readonly kind: ChangeRequestReplyKind;
  readonly commitSha: string | null;
  readonly replyLink: string | null;
  readonly body: string | null;
}): string | undefined {
  const head = (() => {
    switch (input.kind) {
      case "answer":
        return ANSWER_LINE;
      case "decline":
        return DECLINE_LINE;
      case "fix": {
        const sha =
          input.commitSha === null ? undefined : shortCommit(input.commitSha);
        return sha === undefined ? undefined : `\`${sha}\` で対応しました。`;
      }
    }
  })();
  if (head === undefined) return undefined;
  const lines = [AUTO_REPLY_MARKER, head];
  if (input.replyLink !== null) lines.push(`返信先: ${input.replyLink}`);
  const tail = input.body === null ? FRAME_ONLY_NOTE : input.body;
  return tail === "" ? lines.join("\n") : `${lines.join("\n")}\n\n${tail}`;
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

/** この Mac の、本文に出してはいけない場所の名前。 */
export type LocalNames = {
  /** ホームのフォルダと、ファクトリーのデータのフォルダの、絶対パス。 */
  readonly paths: readonly string[];
  /** OS のユーザー名。 */
  readonly userName: string;
};

// 正規表現の中で、文字どおりに使う。
function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 文に、この Mac のホームのフォルダ、データのフォルダ、OS のユーザー名のパスの一部があるかを答える。
 *
 * パスは大文字と小文字を区別せずに探す。ユーザー名は、パスの部分(`/` か `\` に挟まれた語)としてだけ探す。
 * ほかの語の中の同じ綴りは、当てない。
 * 空のパスと空のユーザー名は、何にも当たらない。
 *
 * @param text 確かめる文。
 * @param names この Mac の名前。
 */
export function revealsLocalName(text: string, names: LocalNames): boolean {
  const lower = text.toLowerCase();
  if (
    names.paths.some(
      (path) =>
        path !== "" &&
        lower.includes(path.replace(/[/\\]+$/, "").toLowerCase()),
    )
  ) {
    return true;
  }
  return (
    names.userName !== "" &&
    new RegExp(
      `(?:^|[/\\\\])${escapeRegExp(names.userName)}(?:[/\\\\]|$)`,
      "i",
    ).test(text)
  );
}

/** 画面で打った依頼の文と重なってはいけない、連なる文字の長さ(UTF-16 の単位の数)。 */
export const COPIED_TEXT_MIN_LENGTH = 24;

// 空白の並びを1つにする。
function collapse(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}

/**
 * 元の文から、`COPIED_TEXT_MIN_LENGTH` の長さの連なりを、すべて集める。
 *
 * 空白の並びは1つにそろえてから切る。
 * 依頼ごとに1回だけ作り、その依頼のすべての返信の確かめ(`copiesText`)に使う。
 *
 * @param sources 元の文。
 * @returns 連なりの集まり。
 */
export function copyFragments(sources: readonly string[]): ReadonlySet<string> {
  const fragments = new Set<string>();
  for (const source of sources.map(collapse)) {
    for (let at = 0; at + COPIED_TEXT_MIN_LENGTH <= source.length; at += 1) {
      fragments.add(source.slice(at, at + COPIED_TEXT_MIN_LENGTH));
    }
  }
  return fragments;
}

/**
 * 文が、元の文のどれかと、`COPIED_TEXT_MIN_LENGTH` 以上、連なって同じかを答える。
 *
 * 空白の並びは1つにそろえてから比べる。画面で打った依頼の文が、GitHub に写らないようにするため。
 *
 * @param text 確かめる文。
 * @param fragments 元の文の連なり(`copyFragments`)。
 */
export function copiesText(
  text: string,
  fragments: ReadonlySet<string>,
): boolean {
  const target = collapse(text);
  for (let at = 0; at + COPIED_TEXT_MIN_LENGTH <= target.length; at += 1) {
    if (fragments.has(target.slice(at, at + COPIED_TEXT_MIN_LENGTH)))
      return true;
  }
  return false;
}
