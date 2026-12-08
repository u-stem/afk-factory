import type { CheckPushTarget } from "@/server/application/check-push-target";
import {
  draftFixPrompt,
  draftIssueText,
  draftTask,
  type PreviousFailure,
} from "@/server/application/config-draft-prompts";
import { interruptDraft } from "@/server/application/interrupt-draft";
import type { Clock } from "@/server/application/ports/clock";
import type { ConfigDraftFormat } from "@/server/application/ports/config-draft-format";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type {
  PreparationChange,
  PreparationRecords,
} from "@/server/application/ports/preparation-records";
import type { RunControl } from "@/server/application/run-control";
import type {
  ReadOnlyOutcome,
  RunReadOnly,
} from "@/server/application/run-read-only";
import {
  CONFIG_PATH,
  type ConfigDraft,
  finishDraft,
  isWithoutChecks,
} from "@/server/domain/config-draft";
import {
  type DraftFailureKind,
  type DraftUsage,
  NO_DRAFT_USAGE,
  type Preparation,
} from "@/server/domain/repository-preparation";

type DraftInput = {
  /** 始めた試み。`baseSha` を書いてあること。 */
  readonly preparation: Preparation;
  /** 読むリポジトリの今の `owner/name`。先に `sync` してあること。 */
  readonly repository: string;
  readonly baseSha: string;
  /** 同じリポジトリの前の試みの案。消えた検証を出すために使う。なければ null。 */
  readonly previousDraft: ConfigDraft | null;
  /** 直前の試みの確かめで落ちたコマンドと出力の末尾。作り直しの案作りに渡す。なければ null。 */
  readonly previousFailure: PreviousFailure | null;
};

export type DraftRepositoryConfig = (input: DraftInput) => Promise<void>;

type DraftDeps = {
  readonly runReadOnly: RunReadOnly;
  readonly format: ConfigDraftFormat;
  readonly preparations: Pick<PreparationRecords, "list" | "add" | "update">;
  readonly git: Pick<GitWorkspace, "listPaths">;
  /** 案を作る前に、試みのリポジトリを GitHub で確かめ直す。PR を作る前の確かめと同じものを渡す。 */
  readonly checkPushTarget: CheckPushTarget;
  readonly gitTurn: <T>(task: () => Promise<T>) => Promise<T>;
  readonly status: Pick<FactoryStatus, "recordRateLimit" | "lastRateLimit">;
  /** 案作りの流れを、試みの ID で登録する。枠を使っているとみなし、サーバーを止めるときに止めるため。 */
  readonly control: Pick<RunControl, "begin">;
  readonly clock: Clock;
  readonly ids: IdGenerator;
};

/**
 * 案作りの流れを作る。
 *
 * 最初に、試みのリポジトリを GitHub で確かめる(`checkPushTarget`)。使えなければ、読むだけの場所を作らず、エージェントを動かさずに、リポジトリを使えない理由(`access_` で始まる種類)で失敗にする。
 * 読むだけの実行で、決まった形の案を作らせる。形に合わなければ、同じセッションで1回だけ直させる。
 * 終わったら、利用の知らせを記録し、結果を試みに書く。
 * 利用の上限で止まったのに知らせがなければ、解除の時刻の分からない上限を記録する。
 * 形に合えば、仕上げて(`finishDraft`)承認待ちにし、版を上げる。読んだコミットに設定のファイルがあれば、済みにする。
 * 仕上げた案に検証が1つも残らず、人が手で足せるコマンドもなければ(`isWithoutChecks`)、承認待ちにせず、失敗(`no_checks`)にする。
 * 承認しても使えない案を、人に見せないため。そのときは、仕上げた案も書く。何を外したかを、人に見せるため。
 * 形に合わないか、読むだけの実行が失敗すれば、理由と一緒に失敗にする。
 * 利用の上限で止まったら、試みを捨てて順番待ちを足す(`interruptDraft`)。
 * 止める合図が出たら(サーバーが止まった)、例外が起きても何も書かずに抜ける。起動のときに捨てる。
 * 止めた後は、古い DB の接続が閉じているため。
 * 思わぬ例外は、試みを失敗(`unexpected_error`)にしてから投げ直す。読むだけの実行が終わっていれば、使った分も書く。
 * 書くのは、試みがまだ案作りの状態のときだけである。
 *
 * @param deps 読むだけの実行、案の形、保存先、git、リポジトリの確かめ、利用の知らせ、流れの登録、時刻、ID。
 * @returns 始めた試みの案を作り、書き終えるまで待つ関数。
 */
export function createDraftRepositoryConfig(
  deps: DraftDeps,
): DraftRepositoryConfig {
  return async (input) => {
    const stop = deps.control.begin(input.preparation.id);
    let used = NO_DRAFT_USAGE;
    try {
      // 読むだけの場所を作り、エージェントを動かす前に確かめる。名前が別のリポジトリのものになっていれば、その中身を読ませない。
      const target = await deps.checkPushTarget(input.preparation, stop);
      if (target.kind === "refused") {
        fail(
          deps,
          input.preparation,
          target.reason,
          target.detail ?? target.reason,
          used,
        );
        return;
      }
      const outcome = await deps.runReadOnly({
        repository: input.repository,
        baseSha: input.baseSha,
        task: draftTask(input.previousFailure, () => deps.ids.generate()),
        jsonSchema: deps.format.jsonSchema,
        signal: stop.signal,
        review: (output) => {
          const read = deps.format.parse(output);
          return read.ok ? null : draftFixPrompt(read.issues);
        },
      });
      used = {
        sessionId: outcome.sessionId,
        costUsd: outcome.costUsd,
        activeMs: outcome.activeMs,
      };
      if (outcome.rateLimit !== null) {
        deps.status.recordRateLimit(outcome.rateLimit);
      } else if (outcome.kind === "usage_limited") {
        recordUnknownLimit(deps.status);
      }
      await settle(deps, input, outcome, used, stop.signal);
    } catch (error) {
      if (stop.signal.aborted) return;
      fail(
        deps,
        input.preparation,
        "unexpected_error",
        error instanceof Error ? error.message : String(error),
        used,
      );
      throw error;
    } finally {
      stop.end();
    }
  };
}

// 読むだけの実行の結果を、試みに書く。止める合図が出ていれば、何も書かない。
async function settle(
  deps: DraftDeps,
  input: DraftInput,
  outcome: ReadOnlyOutcome,
  used: DraftUsage,
  signal: AbortSignal,
): Promise<void> {
  // 読むだけの実行が結果を返した後(片付けの途中)に止められても、書かない。
  if (outcome.kind === "aborted" || signal.aborted) return;
  if (outcome.kind === "usage_limited") {
    interruptDraft(
      deps,
      input.preparation,
      used,
      "the usage limit was reached",
    );
    return;
  }
  if (outcome.kind === "failed") {
    fail(deps, input.preparation, outcome.reason, outcome.detail, used);
    return;
  }
  const read = deps.format.parse(outcome.output);
  if (!read.ok) {
    fail(
      deps,
      input.preparation,
      "invalid_draft",
      read.issues.map((issue) => draftIssueText(issue, "(root)")).join("; "),
      used,
    );
    return;
  }
  const paths = await deps.gitTurn(() =>
    deps.git.listPaths(input.repository, input.baseSha),
  );
  // git の錠を待つ間に止められたら、書かない。
  if (signal.aborted) return;
  const now = deps.clock.now();
  // 読み出しの失敗で「ない」と取り違えていたら、ある設定の案を人に見せず、済みにする。
  if (paths.includes(CONFIG_PATH)) {
    deps.preparations.update(input.preparation.id, "drafting", {
      state: "done",
      ...used,
      finishedAt: now,
      updatedAt: now,
    });
    return;
  }
  const draft = finishDraft(
    read.draft,
    new Set(paths),
    input.previousDraft,
    input.repository,
  );
  if (isWithoutChecks(draft)) {
    fail(
      deps,
      input.preparation,
      "no_checks",
      "no checks were left in the draft",
      used,
      { draft },
    );
    return;
  }
  deps.preparations.update(input.preparation.id, "drafting", {
    state: "awaiting_approval",
    version: input.preparation.version + 1,
    draft,
    ...used,
    updatedAt: now,
  });
}

// 解除の時刻の分からない利用の上限を記録する。着手の確かめは、記録した時刻から `UNKNOWN_RESET_WAIT_MS` の間、控える(`usageLimitEndMs`)。
// 記録しないと、捨てた後に足した順番待ちがすぐに始まり、上限に当たって捨てることを繰り返し、始め直しの上限を使い切るため。
// 最後に見た5時間の枠の値は残す。設定の画面の使用率を消さないため。
function recordUnknownLimit(
  status: Pick<FactoryStatus, "recordRateLimit" | "lastRateLimit">,
): void {
  const last = status.lastRateLimit()?.info;
  status.recordRateLimit({
    status: "rejected",
    resetsAt: null,
    fiveHourUtilization: last?.fiveHourUtilization ?? null,
    fiveHourResetsAt: last?.fiveHourResetsAt ?? null,
  });
}

function fail(
  deps: Pick<DraftDeps, "preparations" | "clock">,
  preparation: Preparation,
  kind: DraftFailureKind,
  detail: string,
  used: DraftUsage,
  // 失敗と一緒に書く案。検証なし(`no_checks`)のときだけ渡す。
  extra: Pick<PreparationChange, "draft"> = {},
): void {
  const now = deps.clock.now();
  deps.preparations.update(preparation.id, "drafting", {
    state: "failed",
    failureKind: kind,
    failureDetail: detail,
    ...extra,
    ...used,
    finishedAt: now,
    updatedAt: now,
  });
}
