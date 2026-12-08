import {
  type CheckPushTarget,
  isSamePushTarget,
} from "@/server/application/check-push-target";
import type { Clock } from "@/server/application/ports/clock";
import type { CommandRunner } from "@/server/application/ports/command-runner";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { RunFolders } from "@/server/application/ports/run-folders";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import type { RunControl, RunStop } from "@/server/application/run-control";
import {
  MS_PER_MINUTE,
  outputTail,
} from "@/server/application/run-work-item-context";
import type { StartBlocks } from "@/server/application/start-blocks";
import {
  CLAUDE_MD_PATH,
  existingInstructionPath,
} from "@/server/domain/claude-md";
import { type ApprovedConfig, CONFIG_PATH } from "@/server/domain/config-draft";
import {
  type ClaudeMdOutcome,
  noticePaths,
  type PreparationNotice,
  type PublishFailureReason,
  type VerificationRecord,
  watchedChanges,
} from "@/server/domain/preparation-verification";
import type { Preparation } from "@/server/domain/repository-preparation";

/** 確かめたコミットを push し、PR を作った結果。 */
export type PublishOutcome =
  | {
      readonly kind: "published";
      readonly branch: string;
      readonly prNumber: number;
      readonly prUrl: string;
    }
  | {
      readonly kind: "failed";
      readonly reason: PublishFailureReason;
      readonly detail: string | null;
      /** push したが PR を作れなかったときの、push したブランチ。PR を作り直すときに、同じブランチを使うため。ほかは null。 */
      readonly branch: string | null;
    };

/**
 * 確かめたコミットを push し、PR を作る。
 *
 * `preparation` は、確かめたコミット(`verifiedSha`)、作ったコミット(`commitSha`)、流したコマンド(`verification`)を書いた後の試みである。
 * `worktree` は、確かめたコミットで HEAD を切り離した worktree、`defaultBranch` は PR の向き先である。
 * `preparation.branch` があれば、前の試みで push したブランチなので、そこへ push し直す。
 */
export type PublishPreparation = (input: {
  readonly preparation: Preparation;
  readonly worktree: string;
  readonly defaultBranch: string;
  readonly stop: RunStop;
}) => Promise<PublishOutcome>;

/** 確かめの順番待ちの試みを確かめる。呼ぶ側は待たずに動かす(案作りと同じ)。 */
export type VerifyPreparation = (preparation: Preparation) => Promise<void>;

/** 確かめの worktree と場所の片付け(`cleanUpVerification`)に渡すもの。 */
export type CleanUpDeps = {
  readonly git: Pick<GitWorkspace, "removeWorktree">;
  readonly gitTurn: <T>(task: () => Promise<T>) => Promise<T>;
  /** 実装の実行と同じ置き場(`dirs.runs`)を指すこと。mise の信頼が、その置き場に効くため。 */
  readonly folders: Pick<RunFolders, "path" | "remove">;
  /** `message` は、どの試みの何を消せなかったかを書いた英語の文。 */
  readonly onError: (message: string, error: unknown) => void;
};

type VerifyDeps = CleanUpDeps & {
  readonly preparations: Pick<PreparationRecords, "update">;
  readonly git: Pick<
    GitWorkspace,
    | "sync"
    | "readFile"
    | "treeDiff"
    | "createDetachedWorktree"
    | "removeWorktree"
    | "changedPaths"
    | "writeWorktreeFile"
    | "readWorktreeFile"
    | "removeWorktreeFile"
    | "isIgnored"
    | "listPaths"
    | "commitConfig"
  >;
  readonly commands: CommandRunner;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  /** 設定のファイルの確かめの記憶。着手の確かめと同じものを渡す。 */
  readonly configs: Pick<RepositoryConfigs, "forget">;
  /** 着手できない印の置き場。着手の確かめと同じものを渡す。 */
  readonly blocks: Pick<StartBlocks, "clearConfig">;
  readonly publish: PublishPreparation;
  /** 取り込みとコマンドの前に、試みのリポジトリを GitHub で確かめ直す。PR を作る前の確かめと同じものを渡す。 */
  readonly checkPushTarget: CheckPushTarget;
  /** 確かめの流れを、試みの ID で登録する。枠を使っているとみなし、サーバーを止めるときに止めるため。 */
  readonly control: Pick<RunControl, "begin">;
  readonly clock: Clock;
};

/** 確かめの終わり方。 */
type Settled =
  | { readonly kind: "done" }
  | {
      readonly kind: "returned";
      readonly notice: PreparationNotice;
      /** 書く確かめの結果。省けば、試みの結果を書き換えない。 */
      readonly verification?: VerificationRecord | null | undefined;
      /** 書くブランチ。省けば、試みのブランチを書き換えない。 */
      readonly branch?: string;
    }
  | Extract<PublishOutcome, { kind: "published" }>
  /** 試みが、確かめの途中で `verifying` でなくなった。何も書かない。 */
  | { readonly kind: "lost" };

const COMMIT_MESSAGE = "chore: add .afk-factory/config.json";
const COMMIT_MESSAGE_WITH_CLAUDE_MD =
  "chore: add .afk-factory/config.json and CLAUDE.md";

// `CLAUDE.md` の結果のうち、承認になかったもの(`none`)。落ちた確かめの記録と、足す案がないときの計画が使う。
const NOTHING_ADDED: ClaudeMdOutcome = { kind: "none" };

/** `CLAUDE.md` をどうするかの決め。`text` は作業のフォルダに書く中身で、書かないなら null。 */
type ClaudeMdPlan = {
  readonly text: string | null;
  readonly outcome: ClaudeMdOutcome;
};

// 確かめの場所の、置き場の中の名前。実行の ID と重ならないよう、接頭辞を付ける。
function verificationFolder(preparationId: string): string {
  return `prep-${preparationId}`;
}

function worktreeOf(
  deps: Pick<CleanUpDeps, "folders">,
  preparationId: string,
): string {
  return `${deps.folders.path(verificationFolder(preparationId))}/worktree`;
}

/**
 * 承認した設定を確かめる流れを作る。
 *
 * 順番待ちから確かめの状態に移し(負けたら何もしない)、試みのリポジトリを GitHub で確かめる(`checkPushTarget`)。
 * 使えなければ、取り込まず、コマンドを流さずに、知らせ `publish_failed` で承認待ちへ戻す。理由は、リポジトリを使えない理由(`access_` で始まる種類)である。確かめの結果は書き換えない。
 * 通れば、既定のブランチを取り込む。取り込んだ後、worktree を作る前に、もう一度確かめる。答えの名前、ID、登録しているプロダクトのどれかが最初と違えば、最初の拒否と同じく、worktree を作らず、コマンドを流さずに戻す。git の錠を待つ間に、名前が別のリポジトリのものになりうるため。
 * 取り込んだ先頭に設定のファイルがあれば、流さずに済みにする。続けて、そのリポジトリを使う作業項目の、設定のファイルの印を外し、設定のファイルの確かめの記憶を忘れる。古い「ない」の記憶と印を残さないため。
 * 案作りのコミットから先頭までに、変わっていたとみなすパス(`watchedChanges`)が変わっていれば、流さずに承認待ちへ戻す。
 * 先頭で HEAD を切り離した worktree に、承認した設定を書き、`setup` と `checks` を順に流す。
 * 承認が案の `CLAUDE.md` を足すとしていれば(`approvalClaudeMd`)、先に、確かめたコミットの追跡しているパスを調べる。人が書いた指示のファイルがあれば(`existingInstructionPath`)、足さない(`exists`)。
 * 足すときは、設定のファイルと一緒に `CLAUDE.md` を書いてから流す。整形や文書の検証が、足すファイルも見るため。git が作業のフォルダで `CLAUDE.md` を無視していれば、消して足さない(`ignored`)。
 * `checks` のコマンドが落ち、`CLAUDE.md` を書いていれば、`CLAUDE.md` を消して `checks` を最初から流し直す。通れば足さずに進み(`dropped`)、落ちれば、流し直したほうの落ちたコマンドで戻す。時間の上限は流し直しも含めて分け合う。
 * 時間の上限(`timeLimitMinutes`)は、すべてのコマンドで分け合う。数えるのはコマンドが動いた時間で、残りを各コマンドの上限に渡す。残りがなければ、そのコマンドを流さずに落ちたものとする。
 * 各段の後に、設定のファイルのほかに作業ツリーの変更が残っていれば、承認待ちへ戻す。書いたままの `CLAUDE.md` は除き、中身が違えば残った変更に数える。
 * 通れば、設定のファイルと、足すなら `CLAUDE.md` だけを足すコミットを作り、確かめたコミット、作ったコミット、流したコマンドと `CLAUDE.md` の結果を書いてから、`publish` に渡す。
 * 試みがコミットを持っていれば(`commitSha`)、PR を作り直す確かめとする。取り込んで設定のファイルを確かめた後、保存した確かめたコミットで worktree を作り、流さずに保存したコミットを `publish` に渡す。
 * 保存した結果が `CLAUDE.md` を足したもの(`added`)で、取り込んだ先頭に人が書いた指示のファイルがあれば、コミットを使い回さず、知らせ `changed` でそのパスを並べて承認待ちへ戻す。承認し直すと、コマンドから流し直す。
 * PR を作れば確認待ちにする。落ちたら、知らせを付けて承認待ちへ戻し、版を1つ上げる。作ったコミットは残す。
 * push した後に PR を作れなかったときは、push したブランチも書く。PR を作り直すときに、同じブランチを使うため。
 * 終わったら、worktree と確かめの場所を消す。消せなければ `onError` で知らせ、結果は変えない。
 * 止める合図が出たら(サーバーが止まった)、何も書かず、worktree も残して抜ける。起動のとき(`createInterruptVerifications`)に片付ける。
 * 思わぬ例外は、知らせ `unexpected` で承認待ちへ戻し、`onError` に渡す。投げない。保存した流したコマンドは残す。
 * 書くのは、試みがまだ確かめの状態のときだけである。
 *
 * @param deps リポジトリの準備の保存先、git、git の錠、コマンド、設定、設定のファイルの確かめの記憶、着手できない印の置き場、PR の作成、リポジトリの確かめ、流れの登録、確かめの場所、時刻、失敗の記録先。
 * @returns 確かめの順番待ちの試みを受け取り、書き終えるまで待つ関数。
 */
export function createVerifyPreparation(deps: VerifyDeps): VerifyPreparation {
  return async (preparation) => {
    const started = deps.preparations.update(preparation.id, "verify_queued", {
      state: "verifying",
      updatedAt: deps.clock.now(),
    });
    if (!started) return;
    const stop = deps.control.begin(preparation.id);
    const worktree = { attempted: false };
    try {
      const settled = await verify(deps, preparation, stop, worktree);
      stop.check();
      settle(deps, preparation, settled);
    } catch (error) {
      if (stop.signal.aborted) return;
      returnToApproval(deps, preparation, { kind: "unexpected" });
      deps.onError(`Failed to verify preparation ${preparation.id}:`, error);
    } finally {
      if (worktree.attempted && !stop.signal.aborted) {
        await cleanUpVerification(deps, preparation);
      }
      stop.end();
    }
  };
}

async function verify(
  deps: VerifyDeps,
  preparation: Preparation,
  stop: RunStop,
  worktree: { attempted: boolean },
): Promise<Settled> {
  const { fullName } = preparation;
  const approval = required(preparation.approval, "approval");
  const retry = preparation.commitSha !== null;
  // CI の判断が済んで、ファクトリーが確かめの順番待ちへ戻した試みは、前の知らせを持ったままである(人の承認は消す)。
  // 人が押した後なら、確かめてから時間が経っていても、その人が見ている。自動で戻した試みは、人が見ていないので、取り込んだ先頭で変わったパスを確かめる。
  const automatic = retry && isCiBlocked(preparation.notice);
  // 取り込みとコマンドの前に確かめる。名前が別のリポジトリのものになっていれば、その中身を取り込まず、流さない。
  // 試みの確かめの結果は書き換えない。PR を作り直す確かめで、保存した結果を残すため。
  const target = await deps.checkPushTarget(preparation, stop);
  if (target.kind === "refused") return refusedNotice(target);
  const head = await deps.gitTurn(() =>
    readHead(deps, preparation, retry, automatic),
  );
  stop.check();
  if (head.kind !== "ready") return head;
  // git の錠を待つ間に、名前が別のリポジトリのものになりうる。取り込んだ中身で worktree を作り、コマンドを流す前に、確かめ直す。
  // 最初の確かめと違う答えなら、最初と同じ扱いで戻す。
  const again = await deps.checkPushTarget(preparation, stop);
  if (again.kind === "refused") return refusedNotice(again);
  if (!isSamePushTarget(target.target, again.target)) {
    return refusedNotice({
      reason: "access_renamed",
      detail: null,
    });
  }
  const path = worktreeOf(deps, preparation.id);
  worktree.attempted = true;
  const created = await deps.gitTurn(() =>
    deps.git.createDetachedWorktree(fullName, path, head.verifiedSha),
  );
  stop.check();
  if (!created) {
    throw new Error(
      `Could not create a detached worktree at ${head.verifiedSha}`,
    );
  }
  let saved: Preparation = { ...preparation, state: "verifying" };
  if (!retry) {
    const plan = await planClaudeMd(deps, preparation, head.verifiedSha);
    const ran = await runCommands(deps, path, approval, plan, stop);
    if (ran.kind === "returned") return ran;
    const committed = await deps.gitTurn(() =>
      deps.git.commitConfig(
        fullName,
        head.verifiedSha,
        configContent(approval),
        ran.claudeMd === null ? COMMIT_MESSAGE : COMMIT_MESSAGE_WITH_CLAUDE_MD,
        ran.claudeMd ?? undefined,
      ),
    );
    stop.check();
    if (!committed.ok) {
      return {
        kind: "returned",
        notice: {
          kind: "publish_failed",
          reason: "commit_failed",
          detail: committed.reason,
        },
        verification: ran.verification,
      };
    }
    const change = {
      verifiedSha: head.verifiedSha,
      commitSha: committed.sha,
      verification: ran.verification,
      updatedAt: deps.clock.now(),
    };
    if (!deps.preparations.update(preparation.id, "verifying", change)) {
      return { kind: "lost" };
    }
    saved = { ...saved, ...change };
  }
  const outcome = await deps.publish({
    preparation: saved,
    worktree: path,
    defaultBranch: head.defaultBranch,
    stop,
  });
  if (outcome.kind === "published") return outcome;
  return {
    kind: "returned",
    notice: {
      kind: "publish_failed",
      reason: outcome.reason,
      detail: outcome.detail,
    },
    verification: saved.verification,
    ...(outcome.branch === null ? {} : { branch: outcome.branch }),
  };
}

// リポジトリを確かめて通らなかったときの、承認待ちへ戻す終わり方。確かめの結果は書き換えない。
function refusedNotice(refusal: {
  readonly reason: PublishFailureReason;
  readonly detail: string | null;
}): Extract<Settled, { kind: "returned" }> {
  return {
    kind: "returned",
    notice: {
      kind: "publish_failed",
      reason: refusal.reason,
      detail: refusal.detail,
    },
  };
}

// CI の判断が要って PR にしなかった知らせか。
function isCiBlocked(notice: Preparation["notice"]): boolean {
  return notice?.kind === "publish_failed" && notice.reason === "ci_blocked";
}

// 取り込み、設定のファイルと、変わったパスを確かめる。git の錠の中で呼ぶ。
// 人が頼んだ PR の作り直し(`retry`)は、変わったパスを確かめない。自動の作り直し(`automatic`)は、確かめたコミットから先頭までを確かめる。
async function readHead(
  deps: VerifyDeps,
  preparation: Preparation,
  retry: boolean,
  automatic: boolean,
): Promise<
  | Settled
  | {
      readonly kind: "ready";
      readonly defaultBranch: string;
      readonly verifiedSha: string;
    }
> {
  const { fullName } = preparation;
  const synced = await deps.git.sync(fullName);
  if (!synced.ok) {
    return {
      kind: "returned",
      notice: { kind: "unsynced" },
      verification: null,
    };
  }
  if (
    (await deps.git.readFile(fullName, synced.sha, CONFIG_PATH)) !== undefined
  ) {
    return { kind: "done" };
  }
  // 作り直しは、確かめたコミットが基準で、そのコミットで PR を作る。最初の確かめは、案を作ったコミットが基準で、取り込んだ先頭で確かめる。
  const verified = retry
    ? required(preparation.verifiedSha, "verified commit")
    : null;
  // 保存したコミットが `CLAUDE.md` を足していて、取り込んだ先頭に人が書いた指示のファイルが増えていれば、コミットを使い回さない。
  // 後から足された `AGENTS.md` を隠さず、`CLAUDE.md` が `AGENTS.md` の代わりに読まれることを避けるため。
  const instruction =
    verified !== null && preparation.verification?.claudeMd.kind === "added"
      ? existingInstructionPath(await deps.git.listPaths(fullName, synced.sha))
      : null;
  const claudeMdChanges = instruction === null ? [] : [instruction];
  if (verified !== null && !automatic) {
    if (claudeMdChanges.length > 0) {
      return changedNotice(claudeMdChanges);
    }
    return {
      kind: "ready",
      defaultBranch: synced.defaultBranch,
      verifiedSha: verified,
    };
  }
  const draft = required(preparation.draft, "draft");
  const diff = await deps.git.treeDiff(
    fullName,
    verified ?? required(preparation.baseSha, "drafted commit"),
    synced.sha,
  );
  const sources = [...draft.setup, ...draft.checks].flatMap((command) =>
    command.source === null ? [] : [command.source.path],
  );
  const changed = [
    ...watchedChanges(
      diff.map((entry) => entry.path),
      sources,
    ),
    ...claudeMdChanges,
  ];
  if (changed.length > 0) return changedNotice(changed);
  return {
    kind: "ready",
    defaultBranch: synced.defaultBranch,
    verifiedSha: verified ?? synced.sha,
  };
}

// 変わったパスを並べて、承認待ちへ戻す終わり方。確かめの結果は書き換えない(捨てる)。
function changedNotice(
  paths: readonly string[],
): Extract<Settled, { kind: "returned" }> {
  return {
    kind: "returned",
    notice: { kind: "changed", ...noticePaths(paths) },
    verification: null,
  };
}

// `CLAUDE.md` をどうするかを決める。承認になければ、足さない。
// 確かめたコミットに人が書いた指示のファイルがあれば、足さない。待つ間に、人が足したときである。
async function planClaudeMd(
  deps: Pick<VerifyDeps, "git" | "gitTurn">,
  preparation: Preparation,
  verifiedSha: string,
): Promise<ClaudeMdPlan> {
  const text = preparation.approvalClaudeMd
    ? (preparation.draft?.claudeMd ?? null)
    : null;
  if (text === null) return { text: null, outcome: NOTHING_ADDED };
  const existing = existingInstructionPath(
    await deps.gitTurn(() =>
      deps.git.listPaths(preparation.fullName, verifiedSha),
    ),
  );
  return existing === null
    ? { text, outcome: { kind: "added" } }
    : { text: null, outcome: { kind: "exists", path: existing } };
}

type Ran =
  | Extract<Settled, { kind: "returned" }>
  | {
      readonly kind: "passed";
      readonly verification: VerificationRecord;
      /** コミットに足す `CLAUDE.md` の中身。足さないなら null。 */
      readonly claudeMd: string | null;
    };

type Step = {
  readonly phase: "setup" | "checks";
  readonly name: string | null;
  readonly run: string;
};

// 1回の確かめの間、段をまたいで持つもの。
type RunContext = {
  readonly deps: VerifyDeps;
  readonly worktree: string;
  readonly stop: RunStop;
  readonly timeLimitMinutes: number;
  readonly limitMs: number;
  /** コマンドが動いた時間の合計。流し直しも、同じ上限を分け合う。 */
  usedMs: number;
  /** 今の流しで、流したコマンドと結果。 */
  commands: VerificationRecord["commands"][number][];
};

// 設定のファイルと、あれば `CLAUDE.md` を書き、`setup` と `checks` を流す。落ちたか、変更が残れば、承認待ちへ戻す終わり方を返す。
// `checks` のコマンドが落ち、`CLAUDE.md` を書いていれば、`CLAUDE.md` を消して `checks` を最初から流し直す。通れば、`CLAUDE.md` を足さずに進む(`dropped`)。
async function runCommands(
  deps: VerifyDeps,
  worktree: string,
  approval: ApprovedConfig,
  plan: ClaudeMdPlan,
  stop: RunStop,
): Promise<Ran> {
  if (
    !(await deps.git.writeWorktreeFile(
      worktree,
      CONFIG_PATH,
      configContent(approval),
    ))
  ) {
    throw new Error(`Could not write ${CONFIG_PATH} into ${worktree}`);
  }
  // 書いたままの中身。無視されたか、検証が落ちて消したら null にする。
  let written = plan.text;
  let outcome = plan.outcome;
  if (written !== null) {
    if (
      !(await deps.git.writeWorktreeFile(worktree, CLAUDE_MD_PATH, written))
    ) {
      throw new Error(`Could not write ${CLAUDE_MD_PATH} into ${worktree}`);
    }
    // git が無視していれば(実行する人の全体の除外の設定も含む。足さない向きにだけ働く)、マージの後の取り込みが、人の手元の無視された `CLAUDE.md` を黙って上書きしうる。足さない。
    if (await deps.git.isIgnored(worktree, CLAUDE_MD_PATH)) {
      await removeClaudeMd(deps, worktree);
      written = null;
      outcome = { kind: "ignored" };
    }
  }
  stop.check();
  const { timeLimitMinutes } = deps.settings.get();
  const context: RunContext = {
    deps,
    worktree,
    stop,
    timeLimitMinutes,
    limitMs: timeLimitMinutes * MS_PER_MINUTE,
    usedMs: 0,
    commands: [],
  };
  const setup: Step[] = approval.setup.map((run) => ({
    phase: "setup",
    name: null,
    run,
  }));
  const checks: Step[] = approval.checks.map(({ name, run }) => ({
    phase: "checks",
    name,
    run,
  }));
  const setupReturned = await runPhase(context, setup, written);
  if (setupReturned !== undefined) return setupReturned;
  const checksReturned = await runPhase(context, checks, written);
  if (checksReturned === undefined) {
    return passed(
      context,
      written === null ? outcome : { kind: "added" },
      written,
    );
  }
  // 落ちたコマンドがあり、`CLAUDE.md` を書いていて、時間が残っていれば、`CLAUDE.md` を消して流し直す。
  // 変更が残ったときは、流し直さない。時間がなければ、落ちたコマンドをそのまま返す(流し直しの最初の検証が、時間切れで落ちたと取り違えないため)。
  if (
    written === null ||
    checksReturned.notice.kind !== "check_failed" ||
    context.usedMs >= context.limitMs
  ) {
    return checksReturned;
  }
  await removeClaudeMd(deps, worktree);
  // 結果は、決めた流しのものにする。最初の流しの `checks` の結果は捨てる。
  context.commands = context.commands.slice(0, setup.length);
  const rerun = await runPhase(context, checks, null);
  return rerun ?? passed(context, { kind: "dropped" }, null);
}

function passed(
  context: RunContext,
  claudeMd: ClaudeMdOutcome,
  written: string | null,
): Ran {
  return {
    kind: "passed",
    verification: { commands: context.commands, claudeMd },
    claudeMd: written,
  };
}

async function removeClaudeMd(
  deps: Pick<VerifyDeps, "git">,
  worktree: string,
): Promise<void> {
  if (!(await deps.git.removeWorktreeFile(worktree, CLAUDE_MD_PATH))) {
    throw new Error(`Could not remove ${CLAUDE_MD_PATH} from ${worktree}`);
  }
}

// 1つの段のコマンドを順に流し、段の終わりに、作業ツリーに残った変更を確かめる。
// 落ちたコマンドか、残った変更があれば、承認待ちへ戻す終わり方を返す。何もなければ undefined。
async function runPhase(
  context: RunContext,
  steps: readonly Step[],
  written: string | null,
): Promise<Extract<Settled, { kind: "returned" }> | undefined> {
  const { deps, worktree, stop } = context;
  for (const step of steps) {
    const left = context.limitMs - context.usedMs;
    const startedAt = deps.clock.now().getTime();
    const result =
      left > 0
        ? await deps.commands.run(worktree, step.run, left, stop.signal)
        : {
            ok: false,
            output: `the time limit of ${context.timeLimitMinutes} minutes was used up before this command`,
          };
    context.usedMs += deps.clock.now().getTime() - startedAt;
    // 止めたコマンドを、落ちたコマンドと取り違えないようにする。
    stop.check();
    context.commands.push({ ...step, ok: result.ok });
    if (!result.ok) {
      return {
        kind: "returned",
        notice: {
          kind: "check_failed",
          ...step,
          outputTail: outputTail(result.output),
        },
        verification: returnedRecord(context),
      };
    }
  }
  // 段の終わり(最後の `setup` と、最後の `checks`)で、作業ツリーに残った変更を確かめる。
  const phase = steps[0]?.phase;
  if (phase === undefined) return undefined;
  const leftover = await leftoverPaths(deps, worktree, written);
  stop.check();
  if (leftover.length === 0) return undefined;
  return {
    kind: "returned",
    notice: { kind: "leftover", phase, ...noticePaths(leftover) },
    verification: returnedRecord(context),
  };
}

// 承認待ちへ戻すときの、確かめの結果。足したものがないので、`CLAUDE.md` は `none` にする。
function returnedRecord(context: RunContext): VerificationRecord {
  return { commands: [...context.commands], claudeMd: NOTHING_ADDED };
}

// 作業ツリーの、設定のファイルのほかの変更。
// `CLAUDE.md` は、書いたままの中身である間だけ除く。中身が違えば(整形の道具が書き換えた、消したなど)、残った変更に数える。
async function leftoverPaths(
  deps: Pick<VerifyDeps, "git">,
  worktree: string,
  written: string | null,
): Promise<readonly string[]> {
  const paths = await deps.git.changedPaths(worktree);
  if (paths === undefined) {
    throw new Error(`Could not read the changes in ${worktree}`);
  }
  const intact =
    written !== null &&
    (await deps.git.readWorktreeFile(worktree, CLAUDE_MD_PATH)) === written;
  const left = paths.filter(
    (path) => path !== CONFIG_PATH && !(intact && path === CLAUDE_MD_PATH),
  );
  // 書いた `CLAUDE.md` が消えていれば、git の状態には出ないが、書いたままではない。
  if (written !== null && !intact && !left.includes(CLAUDE_MD_PATH)) {
    left.push(CLAUDE_MD_PATH);
  }
  return left;
}

// 鍵の順は、`repoConfigSchema` の欄の順にそろえる。読み戻すと同じ値になる。
function configContent(approval: ApprovedConfig): string {
  const content = {
    setup: approval.setup,
    checks: approval.checks.map(({ name, run }) => ({ name, run })),
    prTemplate: approval.prTemplate,
    protectedPaths: approval.protectedPaths,
  };
  return `${JSON.stringify(content, null, 2)}\n`;
}

function required<T>(value: T | null, label: string): T {
  if (value === null) {
    throw new Error(`The attempt to verify has no ${label}`);
  }
  return value;
}

function settle(
  deps: Pick<VerifyDeps, "preparations" | "configs" | "blocks" | "clock">,
  preparation: Preparation,
  settled: Settled,
): void {
  switch (settled.kind) {
    case "done": {
      const now = deps.clock.now();
      const finished = deps.preparations.update(preparation.id, "verifying", {
        state: "done",
        finishedAt: now,
        updatedAt: now,
      });
      if (!finished) return;
      deps.blocks.clearConfig(preparation.fullName);
      deps.configs.forget(preparation.fullName);
      return;
    }
    case "returned":
      returnToApproval(deps, preparation, settled.notice, {
        verification: settled.verification,
        branch: settled.branch,
      });
      return;
    case "published":
      deps.preparations.update(preparation.id, "verifying", {
        state: "in_review",
        branch: settled.branch,
        prNumber: settled.prNumber,
        prUrl: settled.prUrl,
        updatedAt: deps.clock.now(),
      });
      return;
    case "lost":
      return;
  }
}

// 承認待ちへ戻す。承認待ちに入るので、版を1つ上げる。承認した設定は残す。
// `verification` と `branch` は、渡したものだけを書く。
// 思わぬ例外では `verification` を渡さない。起動のときに戻すとき(`createInterruptVerifications`)と同じく、保存した結果を残すため。
// `branch` は、PR を作れなかったときに、push したブランチを、作り直しで使うために渡す。
function returnToApproval(
  deps: Pick<VerifyDeps, "preparations" | "clock">,
  preparation: Preparation,
  notice: PreparationNotice,
  written: {
    readonly verification?: VerificationRecord | null | undefined;
    readonly branch?: string | undefined;
  } = {},
): void {
  const { verification, branch } = written;
  deps.preparations.update(preparation.id, "verifying", {
    state: "awaiting_approval",
    version: preparation.version + 1,
    notice,
    ...(verification === undefined ? {} : { verification }),
    ...(branch === undefined ? {} : { branch }),
    updatedAt: deps.clock.now(),
  });
}

/**
 * 確かめの worktree と場所を消す。片方が消せなくても、もう片方を消す。
 *
 * 両方を、1回の git の錠の中で消す。場所には worktree の中身があるので、その削除を、ほかの git の操作と重ねないため。
 * 失敗は `onError` で知らせるだけにして投げない。確かめの結果を、片付けの失敗で隠さないため。
 *
 * @param deps git、git の錠、確かめの場所、失敗の記録先。
 * @param preparation 片付ける試み。worktree は、試みの今の `fullName` の複製から消す。
 */
export async function cleanUpVerification(
  deps: CleanUpDeps,
  preparation: Preparation,
): Promise<void> {
  await deps.gitTurn(async () => {
    try {
      await deps.git.removeWorktree(
        preparation.fullName,
        worktreeOf(deps, preparation.id),
        null,
      );
    } catch (error) {
      deps.onError(
        `Failed to remove the worktree of preparation ${preparation.id}:`,
        error,
      );
    }
    try {
      await deps.folders.remove(verificationFolder(preparation.id));
    } catch (error) {
      deps.onError(
        `Failed to remove the folder of preparation ${preparation.id}:`,
        error,
      );
    }
  });
}
