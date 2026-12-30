import { APP_NAME } from "@/server/domain/app-name";
import type {
  GithubEntryKind,
  NewGithubEntry,
} from "@/server/domain/change-request";

/** GitHub のコメントの種別。依頼の中身の種別のうち、GitHub のコメントから受け取るもの(`GithubEntryKind`)である。 */
export type GithubCommentKind = GithubEntryKind;

/**
 * 受け取り記録(`github_comments`)に書く、コメントの扱い。
 *
 * - `ingested`: 依頼にした
 * - `skipped`: 見送った。解決済みのスレッドのコメント、ファクトリーが書いたレビューのスレッドのコメント、本文が空かファクトリーの投稿の印で始まる本文
 * - `factory_posted`: ファクトリーが投稿した返信。受け取りが、自分の返信を依頼にしないために書く
 *
 * `github_comments.disposition` は CHECK を付けず、この値で決める。
 */
export type GithubCommentDisposition =
  "ingested" | "skipped" | "factory_posted";

/** 受け取りの対象にする、1つの依頼の中身の数の上限。古いコメントから入れ、残りは次の回に回す。 */
export const REQUEST_ENTRIES_MAX = 50;

/** 最後に更新されてから、この時間が経つまで、コメントを受け取らない。続けて書いている途中を、分けて受け取らないため。 */
export const INTAKE_QUIET_PERIOD_MS = 2 * 60 * 1000;

/**
 * ファクトリーが書いた投稿の1行目に置く、見えない印。GitHub の画面には出ない。
 *
 * 投稿が、ファクトリーのものだと見分けるために置く。この印で始まる自分のコメントは、依頼として受け取らない。
 * エージェントの文は、HTML のタグを文字にして書くので(`rewriteMarkdown`)、この印を偽造できない。
 */
export const FACTORY_POST_MARKER = `<!-- ${APP_NAME} -->`;

// 前の名前の印。GitHub には、この印で始まる投稿が残っているので、見分けるためだけに持つ。データの互換のためである。
const FORMER_POST_MARKER = "<!-- afk-factory -->";

// 以前の投稿が、1行目に置いていた、見える印。
// 今の投稿は置かないが、GitHub には、この印で始まる投稿が残っているので、見分けるためだけに持つ。データの互換のためである。
const LEGACY_POST_LINE = "[自動返信]";

/**
 * 本文が、ファクトリーの投稿の印で始まるかを答える。前後の空白は除いて見る。
 *
 * 印は、今の印(`FACTORY_POST_MARKER`)と、前の名前の印と、以前の1行目(`[自動返信]`)である。
 * 書いた人は見ない。ファクトリーの投稿かの判定は、`isFactoryPost` が、書いた人も見て決める。
 *
 * @param body コメントの本文。
 */
export function hasFactoryMarker(body: string): boolean {
  const head = body.trim();
  return (
    head.startsWith(FACTORY_POST_MARKER) ||
    head.startsWith(FORMER_POST_MARKER) ||
    head.startsWith(LEGACY_POST_LINE)
  );
}

/**
 * 行が、ファクトリーの投稿の見えない印そのものかを答える。前の名前の印も含む。
 *
 * @param line 本文の1行。
 */
export function isPostMarkerLine(line: string | undefined): boolean {
  return line === FACTORY_POST_MARKER || line === FORMER_POST_MARKER;
}

/**
 * コメントが、ファクトリーが書いた投稿かを、本文の印から答える。
 *
 * ログインしているユーザーが書き、本文が印で始まるものだけが、ファクトリーの投稿である。
 * ほかの人が印で始めたコメントは、ファクトリーのものとしない。印をまねて、ファクトリーの投稿に見せかけられないようにするため。
 * ファクトリーが書いたと記録した ID(`factory_posted` と、レビューの行のコメント)でも見分ける。それは、`judgeComment` が決める。
 *
 * @param post `authorIsViewer` は、書いたのが、ログインしているユーザーか。`body` は、本文。
 */
export function isFactoryPost(post: {
  readonly authorIsViewer: boolean;
  readonly body: string;
}): boolean {
  return post.authorIsViewer && hasFactoryMarker(post.body);
}

/** コメントを書いた人や、編集した人。GitHub のユーザー以外(Bot、消えたユーザーなど)は `other` である。 */
export type GithubActor =
  { readonly kind: "user"; readonly id: string } | { readonly kind: "other" };

/**
 * コメントの本文を読む前に、GitHub から読んだ、コメントの印。本文は含まない。
 *
 * 受け取るかどうかは、この値だけで決める。他人の文を、読む前に断るため。
 */
export type GithubCommentMeta = {
  readonly kind: GithubCommentKind;
  /** コメントの ID(GraphQL のノードの ID)。 */
  readonly id: string;
  /** コメントの整数の ID。 */
  readonly databaseId: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** 最後に編集した時刻。編集されていなければ null。 */
  readonly lastEditedAt: Date | null;
  readonly author: GithubActor;
  /** 最後に編集した人。編集されていなければ null。 */
  readonly editor: GithubActor | null;
  /** レビューのコメントとレビューの状態。会話のコメントは null。 */
  readonly state: string | null;
  readonly isMinimized: boolean;
  readonly createdViaEmail: boolean;
  /** レビューのコメントが属するスレッド。ほかの種別は null。 */
  readonly thread: {
    readonly id: string;
    /** スレッドの最初のコメントの ID。読めなければ null。ファクトリーのレビューの指摘の下の返信を見分けるために使う。 */
    readonly rootId: string | null;
    readonly resolved: boolean;
    /** スレッドの全コメントの書いた人。ほかの人が返信したスレッドを、直した後に解決しないために使う。 */
    readonly authors: readonly GithubActor[];
  } | null;
};

/** GitHub から読んだ、PR のコメントの印と、PR の印。 */
export type GithubPullRequestComments = {
  /** ログインしているユーザーの ID。 */
  readonly viewerId: string;
  readonly pullRequest: {
    /** PR の ID(GraphQL のノードの ID)。PR の会話にコメントを書くときの宛先になる。 */
    readonly id: string;
    readonly author: GithubActor;
    /** PR の先頭のコミット。 */
    readonly headSha: string;
    /** `OPEN`、`MERGED`、`CLOSED`。 */
    readonly state: string;
  };
  readonly comments: readonly GithubCommentMeta[];
  /** ページの数の上限か、スレッドの中のコメントの数の上限に達して、すべてを読めなかったか。 */
  readonly truncated: boolean;
};

/** 受け取ると決めたコメントの、本文と位置。コメントの印を読んだ後に、GitHub から読む。 */
export type GithubCommentContent = {
  readonly kind: GithubCommentKind;
  readonly id: string;
  /** 本文を読んだ時点の更新時刻。印を読んだときと違えば、その間に編集されている。 */
  readonly updatedAt: Date;
  /** 本文を読んだ時点の、最後に編集した人。編集されていなければ null。印を読んだ後の編集を見つけるために、もう一度読む。 */
  readonly editor: GithubActor | null;
  /** 本文を読んだ時点で、折りたたまれているか。 */
  readonly isMinimized: boolean;
  readonly body: string;
  readonly path: string | null;
  readonly line: number | null;
  readonly originalLine: number | null;
  readonly startLine: number | null;
  readonly diffHunk: string | null;
  readonly commitOid: string | null;
  readonly outdated: boolean;
};

/**
 * PR を受け取りの対象にしてよいかを、PR の印から決める。
 *
 * 次の3つをすべて満たすときだけ、対象にする。
 * - PR が開いている
 * - PR を作ったのが、ログインしているユーザーである。ファクトリーは、このログインで PR を作る
 * - PR の先頭が、ファクトリーが最後に push したコミットである。ほかの人が push した PR は、受け取りを止める
 *
 * @param snapshot GitHub から読んだ、PR の印。
 * @param pushedSha ファクトリーが最後に push したコミット。分からなければ null で、先頭が合わないものとして止める。
 * @returns 対象にしてよければ成功を、よくなければ理由を返す。
 */
export function judgePullRequest(
  snapshot: GithubPullRequestComments,
  pushedSha: string | null,
):
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "not_open" | "not_own" | "head_changed";
    } {
  const { pullRequest, viewerId } = snapshot;
  if (pullRequest.state !== "OPEN") return { ok: false, reason: "not_open" };
  if (
    pullRequest.author.kind !== "user" ||
    pullRequest.author.id !== viewerId
  ) {
    return { ok: false, reason: "not_own" };
  }
  if (pushedSha === null || pullRequest.headSha !== pushedSha) {
    return { ok: false, reason: "head_changed" };
  }
  return { ok: true };
}

/**
 * コメントを受け取らない関所。名前は、ログとテストで見分けるために付ける。
 *
 * - `author`: 書いたのが、ログインしているユーザーではない
 * - `editor`: ほかの人が編集した。編集の時刻があるのに、編集した人が分からないときも含む
 * - `draft`: まだ公開していない(レビューを送っていない)
 * - `minimized`: 折りたたまれている
 * - `email`: メールから作られた
 * - `before_enabled`: 受け取りを動かす前に書かれた
 * - `thread_root`: レビューのスレッドの最初のコメントを読めない。スレッドに、ほかの人がいるか分からない。記録せず、読めるようになった回に決め直す
 */
type CommentGate =
  | "author"
  | "editor"
  | "draft"
  | "minimized"
  | "email"
  | "before_enabled"
  | "thread_root";

/**
 * `judgeComment` の答え。
 *
 * - `candidate`: 受け取りの候補
 * - `resolved`: 解決済みのスレッドのコメント。見送ったと記録する
 * - `review_thread`: ファクトリーが書いたレビューか、その行のコメントか、その指摘の下の返信。見送ったと記録する
 */
export type CommentVerdict =
  | { readonly verdict: "candidate" }
  | { readonly verdict: "resolved" | "review_thread" }
  | { readonly verdict: "ignored"; readonly gate: CommentGate };

// 書いた人も編集した人も、ログインしているユーザー本人の ID と、一致することを見る。
function isViewer(actor: GithubActor, viewerId: string): boolean {
  return actor.kind === "user" && actor.id === viewerId;
}

// 公開していないか。レビューのコメントは、送ったレビューのものだけが公開で、レビューは、下書き(`PENDING`)でないものが公開である。
function isDraft(meta: GithubCommentMeta): boolean {
  switch (meta.kind) {
    case "review_comment":
      return meta.state !== "SUBMITTED";
    case "review":
      return meta.state === "PENDING";
    case "issue_comment":
      return false;
  }
}

/**
 * コメントを、本文を読まずに、印だけで受け取ってよいかを決める。
 *
 * 次をすべて満たすコメントだけが、受け取りの候補になる。
 * - ログインしているユーザーが書いた
 * - ほかの人が編集していない。編集した時刻があるのに、編集した人が分からないコメントも、受け取らない
 * - 公開されている
 * - 折りたたまれていない
 * - メールから作られていない
 * - 受け取りを動かした時刻より後に書かれた
 * - レビューのコメントなら、スレッドの最初のコメントを読めている。読めないときは、記録せずに、読めるようになった回に決め直す
 * 候補のうち、ファクトリーが書いたレビューの指摘の下の返信は `review_thread`、解決済みのスレッドのコメントは `resolved` にする。見送ったと記録するため。
 * ほかの人も書いたスレッドでも、本人のコメントは候補になる。ほかの人のコメントは、書いた人の確かめで外れ、本文を読まない。そのスレッドの、ほかの人の文は、エージェントに届かない。
 * ファクトリーのレビューの指摘の下で、あなたが書いた返信は、レビューへの返事であって、修正の依頼ではない。依頼にしない。
 * ファクトリーが書いたレビューと行のコメントは、記録した ID でも見分ける。本文の先頭の印(`hasFactoryMarker`)で見送るのと、二重に守るため。
 *
 * @param meta コメントの印。
 * @param viewerId ログインしているユーザーの ID。
 * @param enabledAt 受け取りを初めて動かした時刻。
 * @param factoryNodeIds この PR に、ファクトリーが書いたレビューと行のコメントの ID。
 */
export function judgeComment(
  meta: GithubCommentMeta,
  viewerId: string,
  enabledAt: Date,
  factoryNodeIds: ReadonlySet<string>,
): CommentVerdict {
  if (!isViewer(meta.author, viewerId)) {
    return { verdict: "ignored", gate: "author" };
  }
  // 編集した人が分からないのは、編集されたのに、ほかの人でないと言えない状態である。
  if (
    meta.editor === null
      ? meta.lastEditedAt !== null
      : !isViewer(meta.editor, viewerId)
  ) {
    return { verdict: "ignored", gate: "editor" };
  }
  if (isDraft(meta)) return { verdict: "ignored", gate: "draft" };
  if (meta.isMinimized) return { verdict: "ignored", gate: "minimized" };
  if (meta.createdViaEmail) return { verdict: "ignored", gate: "email" };
  if (meta.createdAt.getTime() < enabledAt.getTime()) {
    return { verdict: "ignored", gate: "before_enabled" };
  }
  const rootId = meta.thread?.rootId ?? null;
  // 最初のコメントを読めないスレッドは、ファクトリーのスレッドか、ほかの人のスレッドかを、言えない。
  if (meta.thread !== null && rootId === null) {
    return { verdict: "ignored", gate: "thread_root" };
  }
  if (
    factoryNodeIds.has(meta.id) ||
    (rootId !== null && factoryNodeIds.has(rootId))
  ) {
    return { verdict: "review_thread" };
  }
  return meta.thread?.resolved === true
    ? { verdict: "resolved" }
    : { verdict: "candidate" };
}

/**
 * コメントが、ほかの人が書いたコメントのあるスレッドへの返信かを答える。
 *
 * レビューのコメントで、スレッドの最初のコメントでなく、スレッドにログインしているユーザー以外の書き手がいるときに、真になる。
 * 本人の最初のコメントは、前のコメントに頼らない、本人の文なので、ほかの人が後から返信しても、偽である。
 * 真のコメントは、前のコメントに頼る短い返信かもしれない。前のコメントは、エージェントに渡さないので、その旨を依頼に添える。
 * 返信の位置(ファイルと行と差分の断片)も、ほかの人が選んだものかもしれない。
 *
 * @param meta コメントの印。
 * @param viewerId ログインしているユーザーの ID。
 */
export function isInForeignThread(
  meta: GithubCommentMeta,
  viewerId: string,
): boolean {
  const { thread } = meta;
  return (
    thread !== null &&
    thread.rootId !== meta.id &&
    thread.authors.some((author) => !isViewer(author, viewerId))
  );
}

/**
 * 本文を読んだ答えで、編集した人と折りたたみを、もう一度確かめる。
 *
 * 印を読んでから本文を読むまでの間に、ほかの人が編集したか、折りたたまれたコメントを、受け取らないため。
 * 更新の時刻が同じでも、この確かめを省かない。
 *
 * @param content 本文を読んだ答え。
 * @param viewerId ログインしているユーザーの ID。
 * @returns 受け取ってよければ `ok`。よくなければ、外れた関所の名前。
 */
export function judgeContent(
  content: Pick<GithubCommentContent, "editor" | "isMinimized">,
  viewerId: string,
): "ok" | "editor" | "minimized" {
  if (content.editor !== null && !isViewer(content.editor, viewerId)) {
    return "editor";
  }
  return content.isMinimized ? "minimized" : "ok";
}

/**
 * レビューコメントの、ファイルのパスと差分の断片を、出どころが確かな場合にだけ残す。
 *
 * パスと差分の断片は、リポジトリの文で、コメントを付けたコミットに属する。
 * そのコミットが、ファクトリーが push したものでなければ、ほかの人が足したコードの文かもしれないので、両方とも捨てる。
 * 本文は、本人が書いたものなので、いつも残す。
 * 行の数は、本人のコメントでは、本人が選んだものなので、残す。
 * ほかの人が書いたコメントのあるスレッドへの返信(`isInForeignThread`)では、行の数は、スレッドを始めた人が選んだものである。確かな出どころでないときは、行の数も捨てる。
 *
 * @param content 本文を読んだ答え。
 * @param pushedShas ファクトリーが、この PR に push したコミット。
 * @param inForeignThread コメントが、ほかの人が書いたコメントのあるスレッドへの返信か。
 * @returns 出どころが確かなら、そのまま。確かでなければ、パスと差分の断片を null にしたもの。ほかの人のスレッドへの返信では、行の数も null にしたもの。
 */
export function keepPositionOfPushedCommit(
  content: GithubCommentContent,
  pushedShas: ReadonlySet<string>,
  inForeignThread: boolean,
): GithubCommentContent {
  if (content.commitOid !== null && pushedShas.has(content.commitOid)) {
    return content;
  }
  return inForeignThread
    ? {
        ...content,
        path: null,
        diffHunk: null,
        line: null,
        originalLine: null,
        startLine: null,
      }
    : { ...content, path: null, diffHunk: null };
}

/**
 * 候補の本文を、受け取ってよいかを決める。
 *
 * 次の本文は、見送る。
 * - 前後の空白を除いて空の本文。線のコメントだけを持つレビューの本文である
 * - ファクトリーの投稿の印(`hasFactoryMarker`)で始まる本文
 *
 * 引用の行(`>`)を含む本文は、そのまま受け取る。引用は、本人が選んで書いた文だからである。
 * ほかの人の文を引用したときも、本人が、依頼の文として選んだものとして届く。
 * ファクトリーが自分で組む文脈(差分の断片、スレッドの履歴)には、ほかの人の文を入れない(`keepPositionOfPushedCommit`)。
 *
 * @param body 本文。
 */
export function judgeBody(body: string): "ok" | "empty" | "auto_reply" {
  const trimmed = body.trim();
  if (trimmed === "") return "empty";
  // 書いた人は、ログインしているユーザーに決まっている(`judgeComment`)。
  if (hasFactoryMarker(trimmed)) return "auto_reply";
  return "ok";
}

/**
 * 候補の中で一番新しい更新から、静かな時間が過ぎたかを答える。
 *
 * 続けて書いている途中を、分けて受け取らないため。候補がなければ、真である。
 *
 * @param candidates 候補の印。
 * @param now 今の時刻。
 */
export function isQuiet(
  candidates: readonly Pick<GithubCommentMeta, "updatedAt">[],
  now: Date,
): boolean {
  return candidates.every(
    (candidate) =>
      now.getTime() - candidate.updatedAt.getTime() >= INTAKE_QUIET_PERIOD_MS,
  );
}

/**
 * 候補を、書かれた古い順に並べる。同じ時刻なら ID の順にする。
 *
 * @param candidates 候補の印。
 */
export function sortOldestFirst<T extends GithubCommentMeta>(
  candidates: readonly T[],
): T[] {
  return candidates.toSorted(
    (left, right) =>
      left.createdAt.getTime() - right.createdAt.getTime() ||
      Number(left.id > right.id) - Number(left.id < right.id),
  );
}

/**
 * コメントの印と本文から、依頼の中身を作る。
 *
 * @param meta コメントの印。
 * @param content 同じコメントの本文と位置。
 * @param id 中身の ID。
 * @param inForeignThread コメントが、ほかの人が書いたコメントのあるスレッドへの返信か(`isInForeignThread`)。
 */
export function toGithubEntry(
  meta: GithubCommentMeta,
  content: GithubCommentContent,
  id: string,
  inForeignThread: boolean,
): NewGithubEntry {
  return {
    id,
    kind: meta.kind,
    body: content.body,
    github: {
      nodeId: meta.id,
      databaseId: meta.databaseId,
      threadNodeId: meta.thread?.id ?? null,
      path: content.path,
      line: content.line,
      originalLine: content.originalLine,
      startLine: content.startLine,
      diffHunk: content.diffHunk,
      commitOid: content.commitOid,
      outdated: content.outdated,
      inForeignThread,
      commentedAt: meta.createdAt,
    },
  };
}
