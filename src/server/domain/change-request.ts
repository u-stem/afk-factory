import { countGraphemes, type Result } from "@/server/domain/validation";
import {
  DESCRIPTION_MAX_LENGTH,
  flowOf,
  type WorkItemKind,
  type WorkItemStatus,
} from "@/server/domain/work-item";

export const CHANGE_REQUEST_ENTRY_KINDS = [
  "screen",
  "conflict",
  "auto_conflict",
  "review_comment",
  "review",
  "issue_comment",
] as const;

/**
 * 依頼の中身の種別。
 *
 * - `screen`: ファクトリーの画面か CLI で打った文
 * - `conflict`: PR と既定のブランチの衝突を、解消してほしいという依頼。文は決まっている(`CONFLICT_ENTRY_BODY`)。専用の入口からだけ作る
 * - `auto_conflict`: 同じ依頼を、人に代わってファクトリーが並べたもの。文は決まっている(`AUTO_CONFLICT_ENTRY_BODY`)。PR の取り込みの回だけが作る。人の入口からは作れない
 * - `review_comment`: PR の差分に付いたレビューのコメント
 * - `review`: レビューの本文
 * - `issue_comment`: PR の会話のコメント
 *
 * `change_request_entries.kind` は CHECK を付けず、この値で決める。
 */
export type ChangeRequestEntryKind =
  (typeof CHANGE_REQUEST_ENTRY_KINDS)[number];

/**
 * 値が `ChangeRequestEntryKind` かを答える。DB の種別の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isChangeRequestEntryKind(
  value: string,
): value is ChangeRequestEntryKind {
  return CHANGE_REQUEST_ENTRY_KINDS.some((kind) => kind === value);
}

/**
 * 人が今頼んだ種別。GitHub の列を持たず、人が今頼んだ作業として扱う。
 *
 * 自動進行によらず始まり、GitHub のコメントだけの実行の数(`AUTOMATED_REVISION_LIMIT`)を切る。
 * 行を問い合わせで絞るときは、この並びを使う。
 * 依頼の中身の出どころは、3つに分かれる。人(この並び)、GitHub(`GITHUB_ENTRY_KINDS`)、ファクトリー(`FACTORY_ENTRY_KINDS`)である。
 */
export const HUMAN_ENTRY_KINDS = ["screen", "conflict"] as const;

/** 人が今頼んだ、依頼の中身の種別(`HUMAN_ENTRY_KINDS`)。 */
export type HumanEntryKind = (typeof HUMAN_ENTRY_KINDS)[number];

/** GitHub のコメントから受け取った、依頼の中身の種別。GitHub の列を必ず持つ。 */
export const GITHUB_ENTRY_KINDS = [
  "review_comment",
  "review",
  "issue_comment",
] as const;

/** GitHub のコメントから受け取った、依頼の中身の種別(`GITHUB_ENTRY_KINDS`)。 */
export type GithubEntryKind = (typeof GITHUB_ENTRY_KINDS)[number];

/**
 * ファクトリーが自分で並べた、依頼の中身の種別。GitHub の列を持たず、人が今頼んだ作業でもない。
 *
 * GitHub のコメントと同じく、自動進行が切れていれば始まらず、ファクトリーが最後に push したコミットの上でだけ始まる。
 * GitHub には、何も書かない。
 */
export const FACTORY_ENTRY_KINDS = ["auto_conflict"] as const;

/** ファクトリーが自分で並べた、依頼の中身の種別(`FACTORY_ENTRY_KINDS`)。 */
export type FactoryEntryKind = (typeof FACTORY_ENTRY_KINDS)[number];

/**
 * 依頼の中身の種別が、人が今頼んだものかを答える。
 *
 * 「人が今頼んだ作業か」の判断は、この関数が決める。種別を `screen` と比べて決めない。
 * 真なら、GitHub の列を持たない。偽なら、GitHub のコメントか、ファクトリーが並べた中身である。
 *
 * @param kind 依頼の中身の種別。
 */
export function isHumanEntryKind(
  kind: ChangeRequestEntryKind,
): kind is HumanEntryKind {
  return HUMAN_ENTRY_KINDS.some((human) => human === kind);
}

/**
 * 依頼の中身の種別が、GitHub のコメントから受け取ったものかを答える。
 *
 * 真なら、GitHub の列を必ず持ち、答えを GitHub に返信する候補になる。
 * 「GitHub のコメントか」の判断は、「人が今頼んだものでない」(`!isHumanEntryKind`)で決めない。ファクトリーが並べた中身もあるため。
 *
 * @param kind 依頼の中身の種別。
 */
export function isGithubEntryKind(
  kind: ChangeRequestEntryKind,
): kind is GithubEntryKind {
  return GITHUB_ENTRY_KINDS.some((github) => github === kind);
}

/**
 * 依頼の中身の種別が、ファクトリーが自分で並べたものかを答える。
 *
 * @param kind 依頼の中身の種別。
 */
export function isFactoryEntryKind(
  kind: ChangeRequestEntryKind,
): kind is FactoryEntryKind {
  return FACTORY_ENTRY_KINDS.some((factory) => factory === kind);
}

/** 衝突の解消の依頼の、中身の種別。人が頼んだもの(`conflict`)と、ファクトリーが並べたもの(`auto_conflict`)がある。 */
export const CONFLICT_ENTRY_KINDS = ["conflict", "auto_conflict"] as const;

/**
 * 依頼の中身の種別が、衝突の解消の依頼かを答える。
 *
 * 「衝突の解消の依頼か」の判断は、この関数が決める。種別を `conflict` と比べて決めない。
 *
 * @param kind 依頼の中身の種別。
 */
export function isConflictEntryKind(kind: ChangeRequestEntryKind): boolean {
  return CONFLICT_ENTRY_KINDS.some((conflict) => conflict === kind);
}

/**
 * 依頼の中身が、衝突の解消の依頼を含むかを答える。
 *
 * 「衝突の解消を頼んだか」の判断は、この関数が決める。種別を `conflict` と比べて決めない。
 * 画面の同じ判断(`src/shared/pull-request-conflict-text.ts` の `asksToResolveConflict`)は、サーバーの型を使えないので、別に持つ。
 * 2つが同じ答えを返すことは、画面の側のテストが確かめる。
 *
 * @param entries 依頼の中身。
 */
export function asksToResolveConflict(
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
): boolean {
  return entries.some((entry) => isConflictEntryKind(entry.kind));
}

/**
 * 依頼の中身が、衝突の解消の依頼だけでできているかを答える。
 *
 * ほかの中身(質問や直し)がなければ、衝突がもうないとき、エージェントを起こす用がない。
 *
 * @param entries 依頼の中身。
 * @returns 中身がなければ false。
 */
export function asksOnlyToResolveConflict(
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
): boolean {
  return (
    entries.length > 0 &&
    entries.every((entry) => isConflictEntryKind(entry.kind))
  );
}

/** 衝突の解消の依頼(`conflict`)の中身の文。人が書かず、いつも同じ文である。 */
export const CONFLICT_ENTRY_BODY =
  "PR と既定のブランチの衝突を解消してください。";

/** ファクトリーが並べた衝突の解消の依頼(`auto_conflict`)の中身の文。いつも同じ文である。 */
export const AUTO_CONFLICT_ENTRY_BODY =
  "PR と既定のブランチの衝突を解消してください。（ファクトリーが自動で並べた依頼です）";

/**
 * 衝突の解消の依頼の中身に、衝突がもうなかったときに返す答えの文。
 *
 * ファクトリーが自動のマージで、衝突がないと確かめたときに書く。エージェントの文は使わない。
 */
export const CONFLICT_GONE_REPLY_BODY =
  "PR は、既定のブランチと衝突していませんでした。";

const CHANGE_REQUEST_REPLY_KINDS = ["fix", "answer", "decline"] as const;

/**
 * 修正の実行が、依頼の中身1件に返す答えの種別。
 *
 * - `fix`: 直した。何を直したかを書く
 * - `answer`: 質問に答えた。直す必要はない
 * - `decline`: 直さない。理由を書く
 *
 * `change_request_entries.reply_kind` は CHECK を付けず、この値で決める。
 */
export type ChangeRequestReplyKind =
  (typeof CHANGE_REQUEST_REPLY_KINDS)[number];

/**
 * 値が `ChangeRequestReplyKind` かを答える。DB の種別の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isChangeRequestReplyKind(
  value: string,
): value is ChangeRequestReplyKind {
  return CHANGE_REQUEST_REPLY_KINDS.some((kind) => kind === value);
}

/** GitHub のコメントの本文を、エージェントに渡す長さの上限(コードポイントの数)。超えた分は、先頭だけを渡す。 */
export const ENTRY_BODY_PROMPT_MAX_LENGTH = 4000;

/** GitHub のコメントの差分の断片を、エージェントに渡す長さの上限(コードポイントの数)。コメントを付けた行は末尾にあるので、超えた分は、末尾だけを渡す。 */
export const DIFF_HUNK_PROMPT_MAX_LENGTH = 2000;

/** 答えの文の長さの上限(UTF-16 の単位の数)。エージェントの出力なので、保存の前にここで切る代わりに、超えた答えは決まった形でないものとして扱う。GitHub のコメントの上限(65,536 字)に、枠と返信先の行を足しても収まり、1件が合計の上限(`REPLIES_TOTAL_MAX_LENGTH`)の3分の1までに収まる値にする。 */
export const REPLY_BODY_MAX_LENGTH = 10_000;

/** すべての中身への答えの文の長さの合計の上限(UTF-16 の単位の数)。依頼は最大 50 件の中身を持つので、1件ずつの上限だけでは、答えが大きくなりすぎる。超えた答えは、決まった形でないものとして扱う。 */
export const REPLIES_TOTAL_MAX_LENGTH = 30_000;

/** 答えの形に沿った結果を、2回聞いても得られなかったとき、直した依頼の中身に書く文。 */
export const FALLBACK_FIX_REPLY_BODY =
  "この依頼に沿って、PR に修正を足しました。変更はコミットで確かめられます。";

/**
 * 修正の実行が、依頼の中身1件に返した答え。画面と CLI に平文で出す。
 *
 * エージェントの出力なので、Markdown としても、リンクとしても読まない。
 */
export type ChangeRequestReply = {
  readonly kind: ChangeRequestReplyKind;
  readonly body: string;
  /** 答えを書いた時刻。 */
  readonly repliedAt: Date;
};

/**
 * 依頼の中身が GitHub のコメントのときの、コメントの出どころ。
 *
 * コメントの位置(`path` から `commitOid` まで)は、レビューのコメントだけが持つ。ほかの種別では null である。
 */
export type GithubEntryOrigin = {
  /** コメントの ID(GraphQL のノードの ID)。 */
  readonly nodeId: string;
  /** コメントの整数の ID。REST の API で返信するときに使う。 */
  readonly databaseId: number;
  /** コメントが属するレビューのスレッドの ID。 */
  readonly threadNodeId: string | null;
  readonly path: string | null;
  /** コメントを付けた、今の差分の行。差分が変わって、行がなくなったコメントは null。 */
  readonly line: number | null;
  /** コメントを付けた時点の行。 */
  readonly originalLine: number | null;
  /** 複数行のコメントの先頭の行。 */
  readonly startLine: number | null;
  /** コメントを付けた差分の断片。リポジトリの文なので、エージェントには区切りに入れて渡す。 */
  readonly diffHunk: string | null;
  /** コメントを付けたコミット。 */
  readonly commitOid: string | null;
  /** 差分が変わって、コメントの行が古くなったか。 */
  readonly outdated: boolean;
  /** コメントを書いた時刻。 */
  readonly commentedAt: Date;
};

/**
 * GitHub のコメントを付けた場所を、`ファイル:行` の形にする。
 *
 * 複数行のコメントは `ファイル:先頭の行-末尾の行` にする。差分が変わって行がなくなったコメントは、付けたときの行を使う。
 * ファイルを持たないコメント(会話のコメントとレビューの本文)には、場所がない。
 * エージェントへの文と、画面と `afkctl` の出どころの行が、この1つの関数の結果を使う。
 *
 * @param github コメントの位置。
 * @returns 場所。ファイルがなければ undefined。行がなければ、ファイルだけ。
 */
export function entryLocation(
  github: Pick<
    GithubEntryOrigin,
    "path" | "line" | "originalLine" | "startLine"
  >,
): string | undefined {
  if (github.path === null) return undefined;
  const end = github.line ?? github.originalLine;
  if (end === null) return github.path;
  const start = github.startLine;
  return start === null || start === end
    ? `${github.path}:${end}`
    : `${github.path}:${start}-${end}`;
}

/** 人が頼んだことの1件。依頼は、1つ以上の中身を並び順に持つ。 */
export type ChangeRequestEntry = {
  readonly id: string;
  readonly kind: ChangeRequestEntryKind;
  /** 人が書いた文。画面で打った文は、前後の空白を除いてある。 */
  readonly body: string;
  /** GitHub のコメントの出どころ。GitHub のコメント(`isGithubEntryKind`)は必ず持ち、人が今頼んだ種別と、ファクトリーが並べた種別は null である。 */
  readonly github: GithubEntryOrigin | null;
  /** 修正の実行が返した答え。返すまでは null。 */
  readonly reply: ChangeRequestReply | null;
};

/** 依頼を出すときに決まる中身。答えは、実行が返すまで持たない。 */
export type NewChangeRequestEntry = Omit<ChangeRequestEntry, "reply">;

/** GitHub のコメントから作る、依頼の中身。出どころを必ず持つ。 */
export type NewGithubEntry = NewChangeRequestEntry & {
  readonly github: GithubEntryOrigin;
};

/**
 * コミットを足さなかった修正の実行が、成功で終われるときの、作業項目を確認待ちへ戻す理由。
 *
 * - `request_answered`: すべての中身に、質問への答え(`answer`)を返した
 * - `request_declined`: 直さないと決めた中身(`decline`)があり、直した(`fix`)中身はない
 */
export type NoCommitEnding = "request_answered" | "request_declined";

/**
 * コミットを足さなかった修正の実行が、成功で終われるかを、答えの種別から決める。
 *
 * 直した(`fix`)と答えた中身が1つでもあれば、コミットがないのは食い違いなので、終われない。
 * 答えが1つもないときも、終われない。
 *
 * @param kinds 依頼の中身ごとの、答えの種別。
 * @returns 終われるときの理由。終われなければ undefined。
 */
export function judgeNoCommitEnding(
  kinds: readonly ChangeRequestReplyKind[],
): NoCommitEnding | undefined {
  if (kinds.length === 0 || kinds.includes("fix")) return undefined;
  return kinds.includes("decline") ? "request_declined" : "request_answered";
}

/** 確認待ちの PR に出した修正依頼。 */
export type ChangeRequest = {
  readonly id: string;
  readonly workItemId: string;
  /** PR を作った実行。 */
  readonly originRunId: string;
  /** 依頼の中身。並び順に、1つ以上。 */
  readonly entries: readonly ChangeRequestEntry[];
  readonly requestedAt: Date;
  /** 依頼で始めた実行。始めるまでは null。 */
  readonly runId: string | null;
  /** 取り下げた時刻。取り下げていなければ null。 */
  readonly withdrawnAt: Date | null;
};

/**
 * 画面で打つ依頼の内容が決まりに合うかを確かめる。
 *
 * 前後の空白を除いた文が、空でなく、説明と同じ上限(`DESCRIPTION_MAX_LENGTH`)に収まることを求める。
 * 上限は、書記素の数で数える。
 *
 * @param content 人が書いた依頼の内容。
 * @returns 決まりに合えば前後の空白を除いた内容を、合わなければ理由を返す。
 */
export function validateChangeRequestContent(content: string): Result<string> {
  const trimmed = content.trim();
  const length = countGraphemes(trimmed);
  if (length === 0) {
    return { ok: false, errors: [{ field: "content", code: "required" }] };
  }
  if (length > DESCRIPTION_MAX_LENGTH) {
    return {
      ok: false,
      errors: [
        { field: "content", code: "too_long", max: DESCRIPTION_MAX_LENGTH },
      ],
    };
  }
  return { ok: true, value: trimmed };
}

/**
 * 依頼を受けられない理由。名前は、API の 409 の `reason` と同じである。
 *
 * - `not_change_requestable`: 確認待ちでない
 * - `setup_not_change_requestable`: 初期設定の項目である
 * - `change_request_full`: 並んでいる依頼の中身が、上限の数に達している
 */
export type ChangeRequestRefusal =
  | "not_change_requestable"
  | "setup_not_change_requestable"
  | "change_request_full";

/**
 * 作業項目が、修正依頼を受けられるかを答える。
 *
 * 依頼の回数の上限は置かない。人が毎回自分で頼むので、勝手には回らないため。
 * 1つの依頼が持てる中身の数の上限は、別にある(`REQUEST_ENTRIES_MAX`)。この関数は見ない。
 * 実行を始めていない依頼があっても、受ける。その依頼の末尾に、中身を足す。
 *
 * @param item 作業項目の状態と種別。
 * @returns 受けられれば成功を、受けられなければ理由を返す。理由は、確認待ちか、種別の順に見る。
 */
export function judgeChangeRequest(item: {
  readonly status: WorkItemStatus;
  readonly kind: WorkItemKind;
}):
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: ChangeRequestRefusal } {
  if (item.status !== "in_review") {
    return { ok: false, reason: "not_change_requestable" };
  }
  switch (flowOf(item.kind)) {
    case "setup":
      return { ok: false, reason: "setup_not_change_requestable" };
    // 調査とレビューは、確認待ちにならないので、上の状態の確かめで断っている。ここに来る項目はない。
    case "investigation":
    case "review":
      return { ok: false, reason: "not_change_requestable" };
    case "implementation":
      return { ok: true };
  }
}
