import type {
  ChangeRequestStop,
  FailureKind,
  WorkItemKind,
  WorkItemStatus,
} from "@/shared/api-types";

/**
 * 確認待ちのタスクの PR が、既定のブランチと衝突していることの題。
 * 人の出番の通知(`attentionText`)と、詳細の知らせが使う。
 */
export const PULL_REQUEST_CONFLICT_TITLE =
  "PR が既定のブランチと衝突しています";

/** 一覧の行の、PR の番号の後ろに添える文(`PR #34 · 衝突しています`)。 */
export const PULL_REQUEST_CONFLICT_ROW_TEXT = "衝突しています";

/** 衝突の解消を頼む操作の名前。画面のボタンの名前になる。 */
export const PULL_REQUEST_CONFLICT_ASK_LABEL = "衝突の解消を依頼";

// 初期設定のタスクには、修正依頼を出せないので、衝突の解消も頼めない。解消は、人が GitHub か手元で行う。
const PULL_REQUEST_CONFLICT_MANUAL_DETAIL =
  "このままではマージできません。GitHub かローカルで衝突を解消して PR のブランチに push してください。解消すると、次に PR を確認したときにこの知らせが消えます。";

// 衝突の解消を頼んだが、ファクトリーが解消できない種類だったときの説明。頼んでも同じ結果になるので、頼む操作は置かない。
const PULL_REQUEST_CONFLICT_UNSUPPORTED_DETAIL =
  "ファクトリーでは解消できない種類の衝突です。GitHub かローカルで衝突を解消して PR のブランチに push してください。";

/**
 * 衝突の知らせの出し方。
 *
 * - `available`: 頼める。説明に、頼む操作を添える
 * - `manual`: 頼めない(初期設定のタスクか、ファクトリーでは解消できない衝突)。人が GitHub か手元で解消する
 */
type PullRequestConflictResolution = "available" | "manual";

const RESOLVES_CONFLICT_TEXT =
  "この回は既定のブランチの取り込みと、衝突があればその解消も含みます。";

/**
 * 既定のブランチを取り込んだ実行の回に添える行を返す。画面の回と `afktory show` が、同じ文を出す。
 *
 * 落ちた CI の修正のための取り込みでは、衝突がないこともある。実行は、衝突の有無を持たないので、どちらでも正しい文にする。
 *
 * 依頼に書いていない解消も、ファクトリーが同じ実行に載せることがあるので、依頼の文とは別に伝える。
 *
 * @param run 実行。`resolvesConflict` は、既定のブランチを取り込んだか。欄を持たない古いサーバーでは undefined で、取り込んでいないものとする。
 * @returns 出す行。取り込んでいなければ空。
 */
export function resolvesConflictLines(run: {
  readonly resolvesConflict?: boolean;
}): readonly string[] {
  return run.resolvesConflict === true ? [RESOLVES_CONFLICT_TEXT] : [];
}

/** 詳細に出す、衝突の知らせ。画面と CLI が同じ文を出す。 */
export type PullRequestConflictNotice = {
  readonly title: string;
  /** 何が起きていて、どうすればよいかの説明。 */
  readonly detail: string;
  readonly resolution: PullRequestConflictResolution;
};

// 衝突の解消の依頼の種別。サーバーの `CONFLICT_ENTRY_KINDS`(`server/domain/change-request.ts`)と同じ並びである。
// `shared` はサーバーの層を import できないので写している。食い違わないことは、テストが種別ごとに確かめる。
const CONFLICT_ENTRY_KINDS: readonly string[] = [
  "conflict",
  "auto_conflict",
  "delegated_conflict",
];

/**
 * 並んでいる修正依頼が、衝突の解消を含むかを答える。
 *
 * @param entries 並んでいる依頼の中身。
 * @returns 衝突の解消の中身があれば true。
 */
export function asksToResolveConflict(
  entries: readonly { readonly kind: string }[],
): boolean {
  return entries.some((entry) => CONFLICT_ENTRY_KINDS.includes(entry.kind));
}

// 自動進行によらず始まる種別。サーバーの問い `startsWithoutAutoRun`(`server/domain/change-request.ts`)と同じ答えである。
// `shared` はサーバーの層を import できないので写している。食い違わないことは、テストが種別ごとに確かめる。
const HUMAN_ENTRY_KINDS: readonly string[] = [
  "screen",
  "conflict",
  "delegated",
  "delegated_conflict",
];

/**
 * 並んでいる依頼が、人が今頼んだ中身(画面と端末で打った文と、衝突の解消の依頼)か、MCP からの中身を持つかを答える。
 *
 * @param entries 並んでいる依頼の中身。
 * @returns そういう中身が1件でもあれば true。
 */
export function holdsHumanEntry(
  entries: readonly { readonly kind: string }[],
): boolean {
  return entries.some((entry) => HUMAN_ENTRY_KINDS.includes(entry.kind));
}

/**
 * 並んでいる依頼が、ファクトリーが並べた衝突の解消のまま、今は始まらないかを答える。
 *
 * 人が今頼んだ中身を持つ依頼は、人が頼んだ依頼なので、始まらなくても、これには当たらない。
 * 衝突の解消の依頼でも、頼む操作は何もしないので、ファクトリーが並べた依頼の文を、出さないためである。
 *
 * @param request 並んでいる依頼の、中身と、始まるか(詳細の応答の `changeRequest`)。
 * @returns 衝突の解消を含み、人が今頼んだ中身を持たず、始まらないなら true。
 */
export function isAutomaticResolutionNotStarting(request: {
  readonly entries: readonly { readonly kind: string }[];
  readonly willStart: boolean;
}): boolean {
  return (
    !request.willStart &&
    asksToResolveConflict(request.entries) &&
    !holdsHumanEntry(request.entries)
  );
}

// 人が頼み直しても止めるものごとの、頼むとどうなるかの文。「<頼む操作>と…」に続く。
// 人が頼んだ依頼を止めうるものだけを載せる。ほかの値と、新しいサーバーの知らない値は、いつ始まるかを言わない(`ASKED_UNKNOWN_TEXT`)。
const ASKED_TEXTS: Partial<Record<ChangeRequestStop["cause"], string>> = {
  repository_unavailable: "リポジトリを使えるようになったときに始めます。",
  usage_limited: "利用の上限が解除されたときに始めます。",
  repository_busy: "同じリポジトリの作業が終わったときに始めます。",
  pull_request_busy: "この PR の別の作業が終わったときに始めます。",
  docker_busy: "VM が空いたときに始めます。",
  docker_not_ready: "Docker Sandboxes の準備ができたときに始めます。",
  docker_login_missing: "VM で使う Claude にログインしたときに始めます。",
  docker_github_login:
    "Docker Sandboxes から GitHub の認証を消したときに始めます。",
  held: "更新の準備が終わったときに始めます。",
  update_pending: "新しいバージョンへの更新が終わったときに始めます。",
};
const ASKED_FREE_TEXT = "実行の枠が空いたときに始めます。";
const ASKED_UNKNOWN_TEXT = "あなたの依頼として扱います。";

// 何が止めているかは、サーバーが決める(詳細の応答の `changeRequest.askedWait`)。ここでは、その答えを文にするだけである。
function askedText(
  stop: Pick<ChangeRequestStop, "cause"> | null | undefined,
): string {
  return stop == null
    ? ASKED_FREE_TEXT
    : (ASKED_TEXTS[stop.cause] ?? ASKED_UNKNOWN_TEXT);
}

/**
 * 詳細に出す、PR の衝突の知らせを決める。
 *
 * 衝突の印は、取り込みの回の終わりにしか外れない。PR の確認待ち(`in_review`)を離れたタスクには、印が残っていても出さない。
 * 調査の確認待ち(`reported`)は、PR を持たないので、出さない。
 * 衝突の解消を頼んである間(並んでいる依頼が、衝突の解消を含み、始まるとき)は、出さない。
 * 知らせの帯が、いつ始まるかを言い、状況のタブの回が、頼んだ文を出しているため。
 * ファクトリーが並べた依頼が、始まらないとき(`isAutomaticResolutionNotStarting`)は、出す。始まらないことを言い、頼む操作を添える。人が頼むと、人が頼んだ依頼になるため。
 * 人が頼んでも、リポジトリの印や利用の上限などが止める間は、すぐには始まらない。何が解ければ始まるかを、サーバーの答え(`askedWait`)から言う。
 * 人が今頼んだ中身を持つ依頼は、始まらなくても、並んでいる間は出さない。頼む操作は、人が頼んだ依頼には何もしないため。
 * 初期設定のタスクは、衝突の解消を頼めないので、人が解消する文を出す。
 * 最新の実行が、衝突の解消の依頼で失敗した実行(`conflict_unsupported`)のときは、頼んでも同じ結果になるので、人が解消する文を出す。
 * `conflict_unresolved` で失敗した後は、頼み直せるので、頼む操作を出す。
 *
 * @param item タスクの状態と種別、PR が衝突しているか(詳細の応答の `pullRequestConflicting`)、並んでいる修正依頼、最新の実行。依頼の `askedWait` は、人が頼み直しても止めているもので、欄を持たない古いサーバーでは undefined である。
 * @param ask 頼めるタスクの説明に入れる、頼む操作。「<操作>とファクトリーが…」と続く。画面は「「衝突の解消を依頼」を押す」、CLI はコマンドを実行する、と書く。
 * @returns 題と説明と出し方。PR の確認待ちでないか、衝突していないか、頼んである間は undefined。
 */
export function pullRequestConflictNotice(
  item: {
    readonly status: WorkItemStatus;
    readonly kind: WorkItemKind;
    readonly pullRequestConflicting: boolean;
    readonly changeRequest: {
      readonly entries: readonly { readonly kind: string }[];
      readonly willStart: boolean;
      readonly askedWait?: Pick<ChangeRequestStop, "cause"> | null | undefined;
    } | null;
    readonly run: {
      readonly originRunId: string | null;
      readonly result: string;
      readonly failureKind: FailureKind | null;
    } | null;
  },
  ask: string,
): PullRequestConflictNotice | undefined {
  if (item.status !== "in_review" || !item.pullRequestConflicting) {
    return undefined;
  }
  const queued = item.changeRequest;
  // ファクトリーが並べた解消が始まらないとき(自動進行が切れている、レビューの指摘の扱いを待っているなど)だけ、頼む操作と一緒に出す。人が頼むと、人が頼んだ依頼になる。
  const waiting = queued !== null && isAutomaticResolutionNotStarting(queued);
  if (queued !== null && asksToResolveConflict(queued.entries) && !waiting) {
    return undefined;
  }
  const title = PULL_REQUEST_CONFLICT_TITLE;
  if (item.kind === "setup") {
    return {
      title,
      detail: PULL_REQUEST_CONFLICT_MANUAL_DETAIL,
      resolution: "manual",
    };
  }
  if (
    item.run !== null &&
    item.run.originRunId !== null &&
    item.run.result === "failed" &&
    item.run.failureKind === "conflict_unsupported"
  ) {
    return {
      title,
      detail: PULL_REQUEST_CONFLICT_UNSUPPORTED_DETAIL,
      resolution: "manual",
    };
  }
  return {
    title,
    detail: waiting
      ? `このままではマージできません。並べてある衝突の解消は今は始まりません。${ask}と${askedText(queued.askedWait)}GitHub かローカルで解消して push することもできます。`
      : `このままではマージできません。${ask}とファクトリーが既定のブランチを取り込み、衝突を解消して PR に push します。GitHub かローカルで解消して push することもできます。`,
    resolution: "available",
  };
}
