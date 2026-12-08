import type { ApprovedConfig, ConfigDraft } from "@/server/domain/config-draft";
import { ACCESS_FAILURE_REASONS } from "@/server/domain/preparation-access";
import type {
  PreparationNotice,
  VerificationRecord,
} from "@/server/domain/preparation-verification";
import {
  isSameRepository,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";

/**
 * リポジトリの準備の1回の試みの状態。
 *
 * `drafting` は案作り(`baseSha` が null なら順番待ち)、`awaiting_approval` は人の承認待ち、`done` は済み、
 * `dismissed` はやめた、`failed` は案を作れなかった、`discarded` は途中で止まって捨てた試み。
 * `verify_queued` は承認後の確かめの順番待ち、`verifying` は確かめを流している間、`in_review` は PR を作って人の確認を待つ間。
 */
export const PREPARATION_STATES = [
  "drafting",
  "awaiting_approval",
  "verify_queued",
  "verifying",
  "in_review",
  "done",
  "dismissed",
  "failed",
  "discarded",
] as const;
export type PreparationState = (typeof PREPARATION_STATES)[number];

/** 試みを始めたもの。`auto` はファクトリー、`human` は人の「作り直す」。 */
export const PREPARATION_TRIGGERS = ["auto", "human"] as const;
export type PreparationTrigger = (typeof PREPARATION_TRIGGERS)[number];

/**
 * 案を作れなかった理由。読むだけの実行の失敗の種類に、案の形、検証なし、中断の繰り返し、思わぬ例外を足したもの。
 *
 * `access_` で始まるものは、案を作る前の、リポジトリの確かめで使えないと分かったこと(`ACCESS_FAILURE_REASONS`)。
 * `no_checks` は、ファクトリーの仕上げの後に、流せる検証が1つも残らず、人が手で足せるコマンドもなかったこと(`isWithoutChecks`)。
 */
export const DRAFT_FAILURE_KINDS = [
  "timed_out",
  "budget_exceeded",
  "agent_error",
  "extension_mismatch",
  "worktree_changed",
  "worktree_unavailable",
  ...ACCESS_FAILURE_REASONS,
  "invalid_draft",
  "no_checks",
  "interrupted",
  "unexpected_error",
] as const;
export type DraftFailureKind = (typeof DRAFT_FAILURE_KINDS)[number];

/** 途中で止まった案作りを、自動で始め直す回数の上限。超えたら「失敗」にする。 */
const MAX_AUTO_RESTARTS = 3;

/** リポジトリの準備の1回の試み。リポジトリは GitHub の ID(なければ名前)で見分ける。 */
export type Preparation = RepositoryOwner & {
  readonly id: string;
  readonly trigger: PreparationTrigger;
  readonly state: PreparationState;
  /** 承認待ちに入るたびに上げる版の番号。承認と操作が、見せた案に向いているかを確かめる。 */
  readonly version: number;
  /** 仕上げた案。まだなければ null。 */
  readonly draft: ConfigDraft | null;
  /** 案作りが読んだコミット。順番待ちの間は null。 */
  readonly baseSha: string | null;
  readonly sessionId: string | null;
  /** セッションの費用の合計(米ドル)。知らされていなければ null。 */
  readonly costUsd: number | null;
  /** エージェントが動いていた時間(ミリ秒)。 */
  readonly activeMs: number;
  readonly failureKind: DraftFailureKind | null;
  /** 失敗か、捨てた理由の、人が読める短い英語の説明。 */
  readonly failureDetail: string | null;
  /** 人が承認した設定。承認するまでは null。 */
  readonly approval: ApprovedConfig | null;
  /** 人が、案の `CLAUDE.md` を足すと承認したか。承認するまでは false。 */
  readonly approvalClaudeMd: boolean;
  /** 確かめが読んだコミット。確かめるまでは null。 */
  readonly verifiedSha: string | null;
  /** PR にするために作ったコミット。作るまでは null。 */
  readonly commitSha: string | null;
  /** 確かめで流したコマンドと結果。まだなければ null。 */
  readonly verification: VerificationRecord | null;
  /** 承認待ちに戻った理由など、人に見せる知らせ。なければ null。 */
  readonly notice: PreparationNotice | null;
  /** PR のブランチ。作るまでは null。 */
  readonly branch: string | null;
  readonly prNumber: number | null;
  readonly prUrl: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** 終わった時刻。終わるまでは null。 */
  readonly finishedAt: Date | null;
};

/** 案作りで使った分。 */
export type DraftUsage = Pick<
  Preparation,
  "sessionId" | "costUsd" | "activeMs"
>;

/** 使った分が分からないときの値。エージェントを起こす前に終わったか、サーバーごと止まって受け取れなかったとき。 */
export const NO_DRAFT_USAGE: DraftUsage = {
  sessionId: null,
  costUsd: null,
  activeMs: 0,
};

/** 画面が見せた試みと版。操作の本文で送る。 */
export type ShownPreparation = {
  readonly preparationId: string;
  readonly version: number;
};

/**
 * 案作りの新しい試みを作る。
 *
 * @param input `baseSha` は、すぐ始めるなら読むコミット、順番待ちにするなら null。
 * @returns 案作りの状態の、使った分のない試み。
 */
export function newAttempt(input: {
  readonly id: string;
  readonly repository: RepositoryOwner;
  readonly trigger: PreparationTrigger;
  readonly baseSha: string | null;
  readonly now: Date;
}): Preparation {
  return {
    id: input.id,
    githubId: input.repository.githubId,
    fullName: input.repository.fullName,
    trigger: input.trigger,
    state: "drafting",
    version: 0,
    draft: null,
    baseSha: input.baseSha,
    sessionId: null,
    costUsd: null,
    activeMs: 0,
    failureKind: null,
    failureDetail: null,
    approval: null,
    approvalClaudeMd: false,
    verifiedSha: null,
    commitSha: null,
    verification: null,
    notice: null,
    branch: null,
    prNumber: null,
    prUrl: null,
    createdAt: input.now,
    updatedAt: input.now,
    finishedAt: null,
  };
}

/** 頼まれたが、まだ始めていない案作りか。 */
export function isQueued(preparation: Preparation): boolean {
  return preparation.state === "drafting" && preparation.baseSha === null;
}

/**
 * 始める順番を待っている案作りを、今始めてよいか。
 *
 * ファクトリーが頼んだ試みは、自動進行が入っているときだけ始める。人の「作り直す」は、切れていても始める。
 *
 * @param latest リポジトリの最新の試み。
 * @param autoRun 自動進行が入っているか。
 */
export function isStartableDraft(
  latest: Preparation,
  autoRun: boolean,
): boolean {
  return isQueued(latest) && (latest.trigger !== "auto" || autoRun);
}

/**
 * 試みを、新しさの順(作った時刻、同じなら ID の順)に並べる比べ方。古い方が先に来る。
 *
 * 保存先が「リポジトリの最新の試み」を選ぶ順と同じである。
 */
export function compareByAge(
  a: Pick<Preparation, "createdAt" | "id">,
  b: Pick<Preparation, "createdAt" | "id">,
): number {
  const byTime = a.createdAt.getTime() - b.createdAt.getTime();
  if (byTime !== 0) return byTime;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * リポジトリの、案を持つ最新の試みの案を返す。作り直しで消えた検証を出すために使う。
 *
 * 失敗の種類を持つ試みの案(検証なし `no_checks` の案)は、人に承認を求めていないので除く。
 * 状態では見ない。失敗の後に、設定のファイルが見つかって済みになった試みも、失敗の種類を残すため。
 *
 * @param rows すべての試み。古い順。
 * @returns 案。どの試みも案を持たなければ null。
 */
export function previousDraft(
  repository: RepositoryOwner,
  rows: readonly Preparation[],
): ConfigDraft | null {
  return (
    rows.findLast(
      (row) =>
        isSameRepository(repository, row) &&
        row.draft !== null &&
        row.failureKind === null,
    )?.draft ?? null
  );
}

/**
 * 始める試みの、直前の試みを選ぶ。作り直しが捨てた試みの、落ちた確かめを渡すために使う。
 *
 * @param started 始める試み。
 * @param rows すべての試み。古い順。始める試みを含めて渡す。
 * @returns 同じリポジトリの、始める試みより前の最新の試み。なければ undefined。
 */
export function previousAttempt(
  started: Preparation,
  rows: readonly Preparation[],
): Preparation | undefined {
  const index = rows.findIndex((row) => row.id === started.id);
  if (index === -1) return undefined;
  return rows.slice(0, index).findLast((row) => isSameRepository(started, row));
}

/**
 * 途中で止まった案作りを、捨てて始め直すか、失敗にするかを決める。
 *
 * 同じリポジトリで、止まった試みの直前に続く捨てた試みが `MAX_AUTO_RESTARTS` 個あれば、失敗にする。
 *
 * @param interrupted 止まった試み。
 * @param rows すべての試み。古い順。止まった試みを含めて渡す。含まなければ、呼び出しの誤りなので例外を投げる(黙って別の試みを数えない)。
 */
export function interruptionPlan(
  interrupted: Preparation,
  rows: readonly Preparation[],
): "restart" | "fail" {
  const own = rows.filter((row) => isSameRepository(interrupted, row));
  const index = own.findIndex((row) => row.id === interrupted.id);
  if (index === -1) {
    throw new Error(`Interrupted attempt ${interrupted.id} is not in rows`);
  }
  const before = own.slice(0, index).reverse();
  const kept = before.findIndex((row) => row.state !== "discarded");
  const discarded = kept === -1 ? before.length : kept;
  return discarded >= MAX_AUTO_RESTARTS ? "fail" : "restart";
}

/**
 * 設定のファイルが見つかったときに、済みにする試みか。
 *
 * 承認待ち、順番待ち、確かめの順番待ち、やめた試み、失敗した試みを済みにする。
 * やめた試みと失敗した試みも済みにするのは、人が設定のファイルを足した後に、その表示を残さないため。
 * 動いている案作りは最後まで続け、次の確かめで済みにする。
 */
export function closesWhenConfigFound(latest: Preparation): boolean {
  return (
    latest.state === "awaiting_approval" ||
    latest.state === "verify_queued" ||
    latest.state === "dismissed" ||
    latest.state === "failed" ||
    isQueued(latest)
  );
}

function isShown(latest: Preparation, shown: ShownPreparation): boolean {
  return latest.id === shown.preparationId && latest.version === shown.version;
}

/**
 * 画面が見せた試みから「作り直す」ができるか。
 *
 * 承認待ち、やめた、失敗の最新の試みと、設定のファイルがないと分かった済みの最新の試みだけ。
 *
 * @param configMissing 設定のファイルの確かめの記憶が、「ない」であること。
 */
export function canRedraft(
  latest: Preparation,
  shown: ShownPreparation,
  configMissing: boolean,
): boolean {
  return (
    isShown(latest, shown) &&
    (latest.state === "awaiting_approval" ||
      latest.state === "dismissed" ||
      latest.state === "failed" ||
      (latest.state === "done" && configMissing))
  );
}

/** 画面が見せた案を「やめる」ができるか。承認待ちの最新の試みだけ。 */
export function canDismiss(
  latest: Preparation,
  shown: ShownPreparation,
): boolean {
  return isShown(latest, shown) && latest.state === "awaiting_approval";
}

/** 画面が見せた案を「承認する」ができるか。「やめる」と同じく、承認待ちの最新の試みだけ。 */
export function canApprove(
  latest: Preparation,
  shown: ShownPreparation,
): boolean {
  return canDismiss(latest, shown);
}

/**
 * CI の判断が済んだときに、人の操作なしに確かめの順番待ちへ戻してよい試みか。
 *
 * 承認待ちで、PR にする前に CI の確かめで止めた試みだけである。次の3つを全部満たす。
 * - 知らせが `publish_failed` の `ci_blocked` である
 * - 知らせに詳細がない。詳細があるのは、gh で CI を確かめられなかったときで、判断が済んだことを意味しないため
 * - 承認した設定、確かめたコミット、作ったコミット、確かめの結果を持つ。コマンドを流し直さずに、PR だけを作り直せる
 * 承認した設定をそのまま使うので、人が承認していないコマンドは流れない。
 */
export function canRequeueAfterCi(latest: Preparation): boolean {
  return (
    latest.state === "awaiting_approval" &&
    latest.notice?.kind === "publish_failed" &&
    latest.notice.reason === "ci_blocked" &&
    latest.notice.detail === null &&
    latest.approval !== null &&
    latest.verifiedSha !== null &&
    latest.commitSha !== null &&
    latest.verification !== null
  );
}

/** 確かめの順番待ちを「中止する」ができるか。順番待ちの最新の試みだけ。 */
export function canCancelVerification(
  latest: Preparation,
  shown: ShownPreparation,
): boolean {
  return isShown(latest, shown) && latest.state === "verify_queued";
}

/** 人に見せる案の1つのコマンド。直したものは、案の理由と出どころを持たない。 */
type ShownCommand = {
  readonly run: string;
  readonly source: ConfigDraft["setup"][number]["source"];
  readonly reason: string | null;
  /** 人が案から直したコマンドなら真。 */
  readonly edited: boolean;
};

/** 人に見せる検証。 */
type ShownCheck = ShownCommand & { readonly name: string };

/** 人に見せる `CLAUDE.md` の案。`included` は、案の `CLAUDE.md` を足すか。 */
type ShownClaudeMd = {
  readonly text: string;
  readonly included: boolean;
};

/** 承認の中身を重ねて、人に見せる案。 */
export type ShownDraft = Omit<ConfigDraft, "setup" | "checks" | "claudeMd"> & {
  readonly setup: readonly ShownCommand[];
  readonly checks: readonly ShownCheck[];
  /** 組み立てた `CLAUDE.md`。案が持たなければ null。 */
  readonly claudeMd: ShownClaudeMd | null;
};

/**
 * 案に、人が承認した中身を重ねて、人に見せる案を作る。
 *
 * 承認があれば、`setup`、`checks`、`prTemplate`、`protectedPaths` は承認の中身から作る。
 * 案に同じコマンド(`setup` は同じ `run`、`checks` は同じ `name` と `run`)があれば、案の理由と出どころを付ける。なければ直したものとする。
 * 案に `CLAUDE.md` があれば、組み立てた文と、足すか(`included`)を付ける。承認がなければ足すもの、あれば承認の値とする。
 *
 * @param draft エージェントの案。
 * @param approval 人が承認した中身。承認していなければ null で、案のまま見せる。
 * @param approvedClaudeMd 承認で、案の `CLAUDE.md` を足すとしたか。承認がなければ見ない。
 */
export function shownDraft(
  draft: ConfigDraft,
  approval: ApprovedConfig | null,
  approvedClaudeMd: boolean,
): ShownDraft {
  const claudeMd =
    draft.claudeMd === null
      ? null
      : {
          text: draft.claudeMd,
          included: approval === null || approvedClaudeMd,
        };
  if (approval === null) {
    return {
      ...draft,
      setup: draft.setup.map((command) => ({ ...command, edited: false })),
      checks: draft.checks.map((check) => ({ ...check, edited: false })),
      claudeMd,
    };
  }
  return {
    ...draft,
    claudeMd,
    setup: approval.setup.map((run) => {
      const same = draft.setup.find((command) => command.run === run);
      return same === undefined
        ? { run, source: null, reason: null, edited: true }
        : { ...same, edited: false };
    }),
    checks: approval.checks.map(({ name, run }) => {
      const same = draft.checks.find(
        (check) => check.name === name && check.run === run,
      );
      return same === undefined
        ? { name, run, source: null, reason: null, edited: true }
        : { ...same, edited: false };
    }),
    prTemplate: approval.prTemplate,
    protectedPaths: approval.protectedPaths,
  };
}

/** 画面に出す、失敗した案作りに使った時間と金額。エージェントを動かした試みだけが持つ。 */
type PreparationUsage = {
  /** エージェントが動いていた時間(ミリ秒)。 */
  readonly activeMs: number;
  /** セッションの費用の合計(米ドル)。知らされていなければ null。 */
  readonly costUsd: number | null;
};

/**
 * 画面に出す失敗の詳細を、長さで切る上限(文字数。サロゲートペアは1文字)。
 *
 * エージェントの文は長くなりうるので、応答に載せる量を抑える。画面は、高さに上限を付けた箱に出す。
 */
export const MAX_FAILURE_DETAIL_LENGTH = 2000;

/** 失敗の詳細を切ったとき、切った後ろに足す印。箱の中で、続きがあったと分かるようにする。 */
export const DETAIL_CUT_MARK = "\n… (truncated)";

/**
 * 失敗の詳細を、画面に出してよい種類。
 *
 * 失敗の文だけでは理由が分からない、エージェントと読むだけの場所の失敗と、案の形の誤りの場所に限る。
 * 画面が文で言い切れるもの(時間と金額の上限、リポジトリを使えないこと、検証なし)と、サーバーのログを見るべきもの(思わぬ例外、中断の繰り返し)は出さない。
 * 出す詳細は、エージェントやリポジトリが書いた文を含みうるので、画面は信頼しない文として出す。
 */
const DETAIL_FAILURE_KINDS: ReadonlySet<DraftFailureKind> = new Set([
  "agent_error",
  "extension_mismatch",
  "worktree_changed",
  "worktree_unavailable",
  "invalid_draft",
]);

/** 行の下に出す、リポジトリの準備の表示の値。 */
export type PreparationView =
  | { readonly kind: "drafting"; readonly queued: boolean }
  | {
      readonly kind: "awaiting_approval";
      readonly id: string;
      readonly version: number;
      readonly draft: ShownDraft;
      /** 人が承認した中身。承認する前は null。 */
      readonly approval: ApprovedConfig | null;
      readonly notice: PreparationNotice | null;
    }
  | {
      readonly kind: "verify_queued";
      readonly id: string;
      readonly version: number;
    }
  | { readonly kind: "verifying" }
  | {
      readonly kind: "in_review";
      readonly prNumber: number;
      readonly prUrl: string;
    }
  | {
      readonly kind: "dismissed";
      readonly id: string;
      readonly version: number;
    }
  | {
      readonly kind: "failed";
      readonly id: string;
      readonly version: number;
      readonly failureKind: DraftFailureKind;
      /** 案に入れなかったコマンド。検証なし(`no_checks`)の失敗だけが持ち、ほかは空。 */
      readonly excluded: ConfigDraft["excluded"];
      /** 失敗の詳細。画面に出してよい種類(`DETAIL_FAILURE_KINDS`)だけが持ち、`MAX_FAILURE_DETAIL_LENGTH` で切る。ほかは null。 */
      readonly detail: string | null;
      /** 案作りに使った時間と金額。エージェントを動かしていなければ null。 */
      readonly usage: PreparationUsage | null;
    }
  /** 設定の PR がマージされて済みになった。設定が入った PR を、1行で出す。 */
  | {
      readonly kind: "done";
      readonly prNumber: number;
      readonly prUrl: string;
    }
  | {
      readonly kind: "config_missing";
      readonly id: string;
      readonly version: number;
    }
  /** 試みがなく、設定のファイルがないと分かっている。人が「案を作る」を選べる。 */
  | { readonly kind: "no_draft" };

// 失敗の詳細のうち、画面に出してよいものを、長さで切って返す。出さないものは null。
function failureDetailOf(latest: Preparation): string | null {
  if (
    latest.failureKind === null ||
    !DETAIL_FAILURE_KINDS.has(latest.failureKind) ||
    latest.failureDetail === null ||
    latest.failureDetail.trim() === ""
  ) {
    return null;
  }
  // 文字数は、サロゲートペアを1文字として数える。途中で切ると、半端な文字が残るため。
  const characters = Array.from(latest.failureDetail);
  return characters.length <= MAX_FAILURE_DETAIL_LENGTH
    ? latest.failureDetail
    : `${characters.slice(0, MAX_FAILURE_DETAIL_LENGTH).join("")}${DETAIL_CUT_MARK}`;
}

// 案作りに使った時間と金額。エージェントを動かさなかった試み(時間がなく、金額も知らされていない)は null。
function usageOf(latest: Preparation): PreparationUsage | null {
  return latest.activeMs === 0 && latest.costUsd === null
    ? null
    : { activeMs: latest.activeMs, costUsd: latest.costUsd };
}

/**
 * 最新の試みから、行の下に出す表示の値を決める。
 *
 * @param latest リポジトリの最新の試み。なければ undefined。
 * @param configMissing 設定のファイルの確かめの記憶が、「ない」であること。試みがないときと、済みの後に、それを出すために使う。
 * @returns 出すものがなければ(試みがなく設定のファイルがあるか分からない、PR のない済み、捨てた、案のない承認待ち、PR のない確認待ち) null。
 */
export function preparationView(
  latest: Preparation | undefined,
  configMissing: boolean,
): PreparationView | null {
  if (latest === undefined) return configMissing ? { kind: "no_draft" } : null;
  switch (latest.state) {
    case "drafting":
      return { kind: "drafting", queued: latest.baseSha === null };
    case "awaiting_approval":
      return latest.draft === null
        ? null
        : {
            kind: "awaiting_approval",
            id: latest.id,
            version: latest.version,
            draft: shownDraft(
              latest.draft,
              latest.approval,
              latest.approvalClaudeMd,
            ),
            approval: latest.approval,
            notice: latest.notice,
          };
    case "verify_queued":
      return { kind: "verify_queued", id: latest.id, version: latest.version };
    case "verifying":
      return { kind: "verifying" };
    case "in_review":
      return latest.prNumber === null || latest.prUrl === null
        ? null
        : { kind: "in_review", prNumber: latest.prNumber, prUrl: latest.prUrl };
    case "dismissed":
      return { kind: "dismissed", id: latest.id, version: latest.version };
    case "failed":
      return {
        kind: "failed",
        id: latest.id,
        version: latest.version,
        failureKind: latest.failureKind ?? "unexpected_error",
        excluded: latest.draft === null ? [] : latest.draft.excluded,
        detail: failureDetailOf(latest),
        usage: usageOf(latest),
      };
    case "done":
      if (configMissing) {
        return {
          kind: "config_missing",
          id: latest.id,
          version: latest.version,
        };
      }
      return latest.prNumber === null || latest.prUrl === null
        ? null
        : {
            kind: "done",
            prNumber: latest.prNumber,
            prUrl: latest.prUrl,
          };
    case "discarded":
      return null;
  }
}

/**
 * 設定のファイルがない作業項目に添える、リポジトリの準備の状況。
 *
 * 承認待ちは持たない。作業項目に着手できない理由 `config_awaiting_approval` が言う。
 * 出さない状態(試みがなく設定のファイルがあるか分からない、案のない承認待ち、PR のない確認待ち、捨てた試み、済み)は、null になる。
 * 試みがなく設定のファイルがないと分かっている状態(`no_draft`)は、済みの後に設定のファイルがない状態と同じ文なので、同じ `config_missing` にする。
 */
export type ItemPreparation =
  | { readonly kind: "drafting"; readonly queued: boolean }
  | { readonly kind: "verify_queued" }
  | { readonly kind: "verifying" }
  | { readonly kind: "in_review"; readonly prNumber: number }
  | { readonly kind: "dismissed" }
  | { readonly kind: "failed" }
  | { readonly kind: "config_missing" };

/**
 * リポジトリの準備の表示の値から、作業項目に添えるリポジトリの準備の状況を決める。
 *
 * 行の下の表示(設定の画面)と同じ値から決めるので、作業項目とリポジトリの行は食い違わない。
 * 一覧の応答が、項目ごとに大きな値を持たないよう、文に要るものだけを残す。
 *
 * @param view リポジトリの準備の表示の値(`preparationView`)。
 * @returns リポジトリの準備の状況。出さない状態と承認待ちは null。
 */
export function itemPreparation(
  view: PreparationView | null,
): ItemPreparation | null {
  if (view === null) return null;
  switch (view.kind) {
    case "drafting":
      return { kind: "drafting", queued: view.queued };
    case "awaiting_approval":
      return null;
    case "verify_queued":
      return { kind: "verify_queued" };
    case "verifying":
      return { kind: "verifying" };
    case "in_review":
      return { kind: "in_review", prNumber: view.prNumber };
    case "dismissed":
      return { kind: "dismissed" };
    case "failed":
      return { kind: "failed" };
    case "done":
      return null;
    case "config_missing":
    case "no_draft":
      return { kind: "config_missing" };
  }
}
