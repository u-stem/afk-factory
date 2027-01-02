import { recordCallTotalsOf } from "@/server/application/fill-call-totals";
import { NameOnly } from "@/server/application/loggable-error";
import type {
  AgentOutcome,
  AgentRequest,
  AgentTelemetryTarget,
  RateLimitInfo,
  ReadAudit,
} from "@/server/application/ports/agent-runner";
import type { WrittenExtensions } from "@/server/application/ports/extension-store";
import type { RunStop } from "@/server/application/run-control";
import {
  createConditionsReminder,
  REMIND_NOTHING,
  type RemindConditions,
  type TaskConditions,
} from "@/server/application/run-work-item-conditions";
import {
  type AgentSession,
  type RunContext,
  RunFailure,
  type RunUsage,
  type RunWorkItemDeps,
  type SecondarySessionOptions,
  type SessionUsage,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  type RunImages,
  runImagesPrompt,
} from "@/server/application/run-work-item-image-prompts";
import { sessionChoiceOf } from "@/server/application/session-choice";
import {
  type InstructionAudience,
  readOnlyExpected,
} from "@/server/domain/extension";
import type {
  LaunchChoiceSettings,
  RunLaunchPurpose,
} from "@/server/domain/launch-purpose";
import {
  canShareTools,
  sharedExpected,
  supportsReadGuard,
} from "@/server/domain/read-guard";
import type { FailureKind, RunPhase } from "@/server/domain/run";
import type { LaunchToolSet, PreviousLaunch } from "@/server/domain/run-launch";
import { ON_MAC, type RunPlace } from "@/server/domain/run-place";
import {
  launchLabelOfRole,
  type SecondarySessionRole,
} from "@/server/domain/run-session";
import type { LaunchLabel } from "@/server/domain/work-log";

const FAILURE_KINDS = {
  budget_exceeded: "budget_exceeded",
  timed_out: "time_exceeded",
  error: "agent_error",
  sandbox_failed: "sandbox_failed",
} as const satisfies Record<
  Exclude<
    AgentOutcome["kind"],
    "completed" | "extension_mismatch" | "usage_limited"
  >,
  FailureKind
>;

/**
 * 起動のための、モデルを呼んだ記録の送り先を開く。
 *
 * 記録は読むための内訳である。開けなくても、起動は止めず、送り先なしで起動する。
 * 開けなかった理由は、ログに残す。
 *
 * @param deps 起動の鍵を作る `ids` と、送り先の開閉と、ログ。
 * @param runId 起動する実行の ID。
 * @returns 送り先と起動の鍵。開けなかったときは null。
 */
function openTelemetry(
  deps: Pick<RunWorkItemDeps, "ids" | "agentTelemetry" | "logError">,
  runId: string,
): {
  readonly target: AgentTelemetryTarget;
  readonly launchKey: string;
} | null {
  try {
    const launchKey = deps.ids.generate();
    return {
      target: deps.agentTelemetry.open({ runId, launchKey }),
      launchKey,
    };
  } catch (error) {
    deps.logError(
      `Failed to open the telemetry connection of run ${runId}; launching without it:`,
      error,
    );
    return null;
  }
}

/**
 * 起動の送り先を閉じる。閉じられなくても、投げない。
 *
 * 投げると、起動の結果や、起動の例外を隠すため。
 *
 * @param deps 送り先の開閉と、ログ。
 * @param runId 起動した実行の ID。
 * @param connection `openTelemetry` が返した値。null なら、何もしない。
 */
function closeTelemetry(
  deps: Pick<RunWorkItemDeps, "agentTelemetry" | "logError">,
  runId: string,
  connection: ReturnType<typeof openTelemetry>,
): void {
  if (connection === null) return;
  try {
    deps.agentTelemetry.close(connection.target);
  } catch (error) {
    deps.logError(
      `Failed to close the telemetry connection of run ${runId}:`,
      error,
    );
  }
}

// 利用の上限が解ける時刻。codex と claude で、持つ場所が違う。知らされていなければ null。
function resetOf({
  usageResetsAt,
  rateLimit,
}: {
  readonly usageResetsAt?: Date | undefined;
  readonly rateLimit: RateLimitInfo | null;
}): Date | null {
  return usageResetsAt ?? rateLimit?.resetsAt ?? null;
}

/**
 * 起動が終わった後に知らせた、モデルを呼んだ記録を残す。残せなくても、投げない。
 *
 * 起動の間に送るエージェント(claude)では、何もしない。記録は、もう届いている。
 *
 * @param deps 記録の保存先と、ログ。
 * @param runId 起動した実行の ID。
 * @param connection `openTelemetry` が返した値。null なら、起動と結ぶ鍵がないので何もしない。
 * @param calls 起動が知らせた記録(`AgentOutcome.calls`)。
 */
function recordCalls(
  deps: Pick<RunWorkItemDeps, "apiCalls" | "logError">,
  runId: string,
  connection: ReturnType<typeof openTelemetry>,
  calls: AgentOutcome["calls"],
): void {
  if (connection === null || calls === undefined || calls.length === 0) return;
  try {
    deps.apiCalls.addAll(runId, connection.launchKey, calls);
  } catch (error) {
    deps.logError(
      `Failed to record the calls of a launch of run ${runId}:`,
      new NameOnly(error),
    );
  }
}

/**
 * 起動のモデルを呼んだ記録を集計し、起動の記録に書く。書けなくても、投げない。
 *
 * 送り先を閉じた後に呼ぶ。閉じた後は記録が増えないので、集計を確定できる。失敗、中止、時間切れの起動も、使った分を残す。
 *
 * @param deps 記録と起動の保存先と、ログ。
 * @param runId 起動した実行の ID。
 * @param launchId 起動の記録の行を指す印。`system/init` の前に終わった起動は undefined で、書く先がないので何もしない。
 * @param connection `openTelemetry` が返した値。null なら、届いた記録がないので何もしない。
 */
function totalLaunch(
  deps: Pick<RunWorkItemDeps, "runLaunches" | "apiCalls" | "logError">,
  runId: string,
  launchId: number | undefined,
  connection: ReturnType<typeof openTelemetry>,
): void {
  if (launchId === undefined || connection === null) return;
  recordCallTotalsOf(deps, {
    id: launchId,
    runId,
    telemetryKey: connection.launchKey,
  });
}

/**
 * 起動が呼んだモデルを、起動の記録に書く。書けなくても、投げない。
 *
 * 呼んだモデルは読むための記録なので、書けなかったことで、起動の結果や、起動の例外を隠さないため。
 *
 * @param deps 起動の記録の保存先と、ログ。
 * @param runId 起動した実行の ID。
 * @param launchId 起動の記録の行を指す印(`RunLaunchRepository.add` が返したもの)。
 * @param usedModels 呼んだモデルの完全な名前。分からなければ null か空で、何も書かない。
 */
function recordUsedModels(
  deps: Pick<RunWorkItemDeps, "runLaunches" | "logError">,
  runId: string,
  launchId: number,
  usedModels: readonly string[] | null | undefined,
): void {
  if (usedModels === null || usedModels === undefined) return;
  if (usedModels.length === 0) return;
  try {
    deps.runLaunches.recordUsedModels(launchId, usedModels);
  } catch (error) {
    deps.logError(
      `Failed to record the models that a launch of run ${runId} called:`,
      error,
    );
  }
}

// 起動の頼みに、タスクの画像を足す。読む起動には、読んでよいファイルとしても足す。
// 道具を使えない起動は、画像を開けないので、何も足さない。文は、もう渡したセッション(`imagesTold`)には足さない。
function withImages<
  T extends Pick<
    AgentRequest,
    "prompt" | "expected" | "readOnly" | "readableFiles" | "denyToolCalls"
  >,
>(
  request: T,
  {
    images,
    imagesTold,
  }: { readonly images: RunImages; readonly imagesTold: ReadonlySet<string> },
  sessionId: string | null,
): { readonly asked: T; readonly tellsImages: boolean } {
  if (request.expected.tools.length === 0 || request.denyToolCalls === true) {
    return { asked: request, tellsImages: false };
  }
  const told = sessionId !== null && imagesTold.has(sessionId);
  const text = told ? undefined : runImagesPrompt(images);
  const paths = images.files.map(({ path }) => path);
  return {
    asked: {
      ...request,
      ...(text === undefined ? {} : { prompt: `${request.prompt}\n\n${text}` }),
      ...(request.readOnly && paths.length > 0
        ? { readableFiles: [...(request.readableFiles ?? []), ...paths] }
        : {}),
    },
    tellsImages: text !== undefined,
  };
}

/**
 * 1つの実行のための、エージェントのセッションを作る。
 *
 * 金額、動いた時間、セッションは、起動のたびに `usage` が数えて実行に書く。
 * 主のセッションと、主のセッションのほかに持つセッションは、`usage` の違いだけで見分ける。
 * 起動の前に、書いた拡張のファイルが変わっていないかを確かめる。変わっていれば、起動せずに `extension_mismatch` にする。
 * 起動時の `system/init` は、設定の中身(deny の規則など)までは映さないため。
 * 起動が最初の `system/init` を受けたときに、起動の名前と claude の版と起動の鍵と、頼んだモデルと effort と、動くモデルを、実行の起動の記録(`runLaunches`)に足す。`system/init` の前に終わった起動は、記録を持たない。
 * 起動が `result` を受けて、呼んだモデルが読めたときは、足した行に呼んだモデルを書く。書けなくても、起動は止めない。
 * 起動の直前に、モデルを呼んだ記録の送り先(`agentTelemetry`)を、起動の鍵と結んで開く。起動が終わったら、どう終わっても閉じる。
 * 閉じた後に、起動のモデルを呼んだ記録を、モデルと effort の組ごとに足し、足した行に書く(`recordCallTotalsOf`)。書けなくても、起動は止めない。
 * 送り先は、起動ごとに作る。起動の鍵は、`ids` から作る。送り先を開けなかった起動は、送り先なしで起動し、起動の鍵も書かない。
 * 起動に渡すモデルと effort は、呼ぶ側が渡した起動の目的(`RunLaunchPurpose`)から、`input.settings` で選ぶ(`sessionChoiceOf`)。道具の違い(`work`、`read`、`answer`)では選ばない。
 * `input.settings` は、実行が始まったとき、または再開したときに写した設定である。実行の途中で設定を変えても、続きの起動は変わらない。
 * 再開したときの設定が、別の CLI のモデルを選んでいても、続けるセッションは、始めた CLI のまま続ける。
 * 利用の上限の知らせがあれば、記録する。
 * 利用の上限に達したら、`UsageLimitReached` を投げる。
 * `work` が完了したときは、エージェントの最後の文を `onWorkCompleted` に渡す。入力待ちの止まりに残すためと、PR の文を書く段が上限に達したときに、本文の代わりに使うため(`RunContext.lastMessage`)。
 * `read` は、読む道具(`READ_ONLY_TOOLS`)と、GitHub を読む MCP サーバーだけで起動する。`withoutMcp` なら、MCP サーバーも渡さない。フックは切る(`AgentRequest.readOnly`)。
 * コードを動かすレビューの `read` は、条件が揃えば、続く動かす起動と同じ道具を渡し、読む道具だけをフックで通す(起動の記録の組は `shared`)。道具の一覧が変わらないので、続けるセッションのキャッシュを書き直さない。
 * 条件は、拡張(`canShareTools`)、作業のフォルダの追跡しているファイルが変わっていないこと、claude の版(`supportsReadGuard`)である。1つでも欠けるか、確かめられなければ、読む道具だけの起動にする。
 * その `read` の後に、追跡しているファイルが変わっていれば、実行を失敗にする。
 * 続く `work` と `answerKeepingCache` は、直前の起動が `shared` なら、同じ組を渡す。版が途中で変わっても、直前の起動の記録で決めるので、組は食い違わない。
 * 読む起動は、始める前に `reads.begin` を、終わった後に `reads.end` を呼ぶ。終わり方によらず、起動が返した、読んだ場所の確かめを渡す。
 * `answerKeepingCache` は、直前の起動(`work` か `read`)と同じ道具と MCP サーバーで起動し、道具の呼び出しだけを断る。続けるセッションのキャッシュを読むため。`keepsCache` が、キャッシュを読めるかを答える。
 * 直前の起動の道具とモデルは、起動の記録(`runLaunches`)に残し、そこから読む。再開した実行と、上限を重ねたセッション(`cappedSession`)も、同じ記録を読むため。
 * 呼び出しを断る起動は、ファイルを読まないので、読んだ場所の確かめ(`reads`)を行わない。
 * タスクの画像(`input.images`)があれば、セッションごとに、道具を使える最初の起動の頼みの後ろに、画像の文を足す(`runImagesPrompt`)。流れを始め直した後の最初の起動にも足す。
 * 頼みごとに足さず、ここで足すのは、足し漏れを防ぐためである。読む起動には、読んでよいファイル(`readableFiles`)としても渡す。
 * 会話が要約に置き換えられたセッションには、次の起動の頼みの前に、タスクの条件を足す(`input.remind`)。ここで足す理由は、画像と同じである。
 *
 * @param deps エージェントと、エージェントの版の読み出しと、利用の上限の記録先と、起動の記録の保存先と、モデルを呼んだ記録の保存先と、時計と、起動の鍵を作る `ids` と、記録の送り先の開閉。
 * @param input `runId` は、起動の記録を結ぶ実行。`usage` は、このセッションの金額と時間を数えるもの。`cwd` は worktree。
 *   `extensions` は書いた拡張。`logFile` はエージェントの出力を追記するファイル。
 *   `images` は、エージェントに渡す画像。`imagesTold` は、画像の文を渡したセッション。
 *   `stop` は、エージェントに渡す止める合図。`onWorkCompleted` は、`work` が完了したときの最後の文の受け口。
 *   `phase` は、起動する時点の、実行の段階を返す。起動のたびに呼び、起動の印(`AgentRequest.launchLabel`)に書かせる。
 *   起動が名前を持つとき(`AgentSession` の各起動の `label`)は、段階の代わりにその名前を書かせる。
 * @returns 起動するたびに、同じセッションを続けるもの。
 */
function createAgentSession(
  deps: Pick<
    RunWorkItemDeps,
    | "agent"
    | "agentVersion"
    | "status"
    | "runLaunches"
    | "apiCalls"
    | "clock"
    | "ids"
    | "agentTelemetry"
    | "logError"
  >,
  input: {
    /** 起動の記録(`runLaunches`)を結ぶ実行の ID。 */
    readonly runId: string;
    readonly usage: SessionUsage;
    readonly cwd: string;
    /** エージェントを動かす場所。セッションの記録はその場所にだけ残るので、途中で替えない。 */
    readonly place: RunPlace;
    readonly extensions: WrittenExtensions;
    /** 指示の届け先。セッションのすべての起動に、同じものを渡す。 */
    readonly audience: InstructionAudience;
    readonly logFile: string;
    /** タスクの画像。流れを始めるたびに書き出したもの(`writeRunImages`)。 */
    readonly images: RunImages;
    /**
     * 画像の文を渡したセッションの ID。段だけの上限を重ねたセッションは、主のセッションと同じものを使う。
     * 流れを始めるたびに空から始めるので、再開の後にも、もう一度渡す。書き出したファイルの場所を、伝え直すため。
     */
    readonly imagesTold: Set<string>;
    /** 会話が要約に置き換えられたセッションの頼みに、タスクの条件を足す。段だけの上限を重ねたセッションは、主のセッションと同じものを使う。 */
    readonly remind: RemindConditions;
    readonly phase: () => RunPhase;
    readonly stop: RunStop;
    /** モデルと effort を選ぶ設定。実行が写したものを渡し、起動のたびに読み直さない。 */
    readonly settings: LaunchChoiceSettings;
    /** `work` の起動が完了したときに、エージェントが最後に書いた文を受け取る。 */
    readonly onWorkCompleted: (resultText: string) => void;
    /** レビューする PR の木が持つ、プロジェクトの skill とサブエージェントの名前。`read` の起動で、現れたら食い違いにする。 */
    readonly projectNames?: readonly string[];
    /** 真なら、`read` の起動に、MCP サーバーを1つも渡さない。主のセッションのほかに持つセッションが、GitHub も読まずに、ファイルだけを読むため。 */
    readonly withoutMcp?: boolean;
    /** 起動の名前の既定。省くと、起動する時点の実行の段階を使う。役割を持つセッションが、主のセッションの起動と見分けるために渡す。 */
    readonly launchLabel?: LaunchLabel;
    /**
     * 続けるセッションの起動の記録がないときに、直前の起動とみなす、作業の起動の目的。
     * null なら、直前の起動は分からないものとして、キャッシュを読む起動を使わない(`keepsCache`)。
     * 読む道具だけで動くことのあるセッション(レビューの実行と、役割を持つセッション)は、null にする。読むだけの起動の続きに、作業の道具を渡さないため。
     */
    readonly assumedWorkPurpose: RunLaunchPurpose | null;
    /**
     * 読む起動と動かす起動に、同じ道具を渡すための確かめ。コードを動かすレビューの実行だけが渡し、ほかの実行は null にする。
     * `trackedFilesUnchanged` は、作業のフォルダの追跡しているファイルが、変わっていないかを答える。確かめられなければ false。
     */
    readonly sharing: {
      readonly trackedFilesUnchanged: () => Promise<boolean>;
    } | null;
    /** 読む起動が、読んだ場所の確かめを残す先。レビューの実行だけが残し、ほかの実行は何もしない関数を渡す。 */
    readonly reads: {
      readonly begin: () => void;
      readonly end: (audit: ReadAudit | undefined) => void;
    };
  },
): AgentSession {
  const { usage, extensions, projectNames = [] } = input;
  const choiceOf = (purpose: RunLaunchPurpose) =>
    sessionChoiceOf(
      deps.runLaunches,
      input.settings,
      { runId: input.runId, sessionId: usage.sessionId() },
      purpose,
    );
  // `label` を渡さない起動は、`input.launchLabel` を、それもなければ、起動する時点の実行の段階を、起動の名前にする。
  const start = async (
    request: Pick<
      AgentRequest,
      | "prompt"
      | "expected"
      | "jsonSchema"
      | "readOnly"
      | "readableFiles"
      | "denyToolCalls"
      | "sharesWorkTools"
    >,
    toolSet: LaunchToolSet,
    purpose: RunLaunchPurpose,
    label?: LaunchLabel,
  ) => {
    input.stop.check();
    const changed = await extensions.findChange();
    input.stop.check();
    if (changed !== undefined) {
      throw new RunFailure(
        "extension_mismatch",
        `the extension file ext/${changed} changed after the factory wrote it`,
      );
    }
    // 呼び出しをすべて断る起動は、何も読まないので、確かめる場所がない。
    const auditsReads = request.readOnly && request.denyToolCalls !== true;
    const reminder = await input.remind(request, usage.sessionId());
    input.stop.check();
    const { asked, tellsImages } = withImages(
      reminder.asked,
      input,
      usage.sessionId(),
    );
    if (auditsReads) input.reads.begin();
    // 起動の印に書く名前と、起動の記録の名前は、同じ値にする。
    const launchLabel = label ?? input.launchLabel ?? input.phase();
    // 渡すモデルと effort。起動の記録にも、頼んだものとして書く。
    const choice = choiceOf(purpose);
    // 記録は、起動ごとに1行にする。1回の起動が `system/init` を2回知らせても、行を重ねない。
    // 行を足したら、行を指す印を持つ。起動が終わったときに、呼んだモデルを書くため。
    let launchId: number | undefined;
    // モデルを呼んだ記録の送り先は、起動ごとに開く。起動の鍵で、起動の記録と、モデルを呼んだ記録を結ぶ。
    // 記録は読むための内訳なので、送り先を開けなくても、起動の進み方は変えない。
    const connection = openTelemetry(deps, input.runId);
    let outcome: AgentOutcome;
    try {
      outcome = await deps.agent.run({
        ...asked,
        model: choice.model,
        effort: choice.effort,
        cwd: input.cwd,
        place: input.place,
        extensionDir: extensions.dir,
        audience: input.audience,
        budgetUsd: usage.budgetLeft(),
        timeoutMs: usage.timeLeft(),
        resumeSessionId: usage.sessionId(),
        // 次の段階と修正が、同じセッションを続ける。
        persistSession: true,
        logFile: input.logFile,
        launchLabel,
        launchKey: connection?.launchKey ?? null,
        // 記録に失敗したら、握りつぶさずに、起動の外へ出す(`AgentRequest.onInit`)。セッションの ID は、先に残す。
        onInit: ({ sessionId, claudeCodeVersion, model }) => {
          usage.recordSession(sessionId);
          reminder.told();
          if (tellsImages) input.imagesTold.add(sessionId);
          if (launchId !== undefined) return;
          launchId = deps.runLaunches.add(
            {
              runId: input.runId,
              label: launchLabel,
              claudeCodeVersion,
              initializedAt: deps.clock.now(),
              telemetryKey: connection?.launchKey ?? null,
              requestedModel: choice.model,
              requestedEffort: choice.effort,
              model,
              usedModels: null,
              callTotals: null,
            },
            { sessionId, toolSet },
          );
        },
        telemetry: connection?.target ?? null,
        signal: input.stop.signal,
      });
      recordCalls(deps, input.runId, connection, outcome.calls);
    } finally {
      // 起動が終われば、送り先は使えなくする。どう終わっても閉じる。
      closeTelemetry(deps, input.runId, connection);
      totalLaunch(deps, input.runId, launchId, connection);
    }
    // 呼んだモデルは、`result` を受けた起動だけが持つ。読めなければ、書かずに、分からないままにする。
    if (launchId !== undefined) {
      recordUsedModels(deps, input.runId, launchId, outcome.usedModels);
    }
    // 起動が途中で終わっても、読んだ場所の確かめは、先に残す。
    if (auditsReads) input.reads.end(outcome.readAudit);
    if (outcome.kind === "extension_mismatch") {
      usage.addAgent({ ...outcome, totalCostUsd: null });
      throw new RunFailure("extension_mismatch", outcome.mismatches.join("\n"));
    }
    usage.addAgent(outcome);
    if (outcome.rateLimit !== null) {
      deps.status.recordRateLimit(outcome.rateLimit);
    }
    // 終わる間際に止めたときも、次の段階を実行に書かないようにする。金額と時間は使った分なので、先に数える。
    input.stop.check();
    if (outcome.kind === "completed") return outcome;
    // 利用の上限は、失敗にせず、一時停止にする(`run-work-item.ts`)。
    if (outcome.kind === "usage_limited") {
      throw new UsageLimitReached(resetOf(outcome));
    }
    // 役割の上限で止まった起動は、実行の上限の失敗とは別の例外にする(`SessionCapReached`)。
    const limit =
      outcome.kind === "budget_exceeded"
        ? "budget"
        : outcome.kind === "timed_out"
          ? "time"
          : undefined;
    throw (
      (limit === undefined ? undefined : usage.capReached(limit)) ??
      new RunFailure(FAILURE_KINDS[outcome.kind], outcome.detail)
    );
  };
  // 続けるセッションの、直前の起動。記録から読む。分からなければ undefined。
  const previousLaunch = (): PreviousLaunch | undefined => {
    const sessionId = usage.sessionId();
    const recorded =
      sessionId === null
        ? undefined
        : deps.runLaunches.findLastOfSession(input.runId, sessionId);
    if (recorded !== undefined) return recorded;
    if (input.assumedWorkPurpose === null) return undefined;
    return {
      toolSet: "work",
      requestedModel: choiceOf(input.assumedWorkPurpose).model,
    };
  };
  // 読むだけの起動に渡す、道具と MCP サーバーの組。
  const readExpected = () => {
    const expected = readOnlyExpected(extensions.expected, projectNames);
    return input.withoutMcp === true
      ? { ...expected, mcpServers: [] }
      : expected;
  };
  // 読む起動と動かす起動に、同じ道具を渡してよいときの、確かめ。渡さないなら null。
  const sharing = canShareTools(extensions) ? input.sharing : null;
  // 直前の起動が、同じ道具の組を渡した起動か。
  const continuesShared = () =>
    sharing !== null && previousLaunch()?.toolSet === "shared";
  // 同じ道具の組の、読むだけの起動に渡す値。PR の木が足した skill などの見張りは、読む道具だけの起動と同じに行う。
  const sharedRead = () => ({
    expected: { ...sharedExpected(extensions.expected), projectNames },
    readOnly: true,
    sharesWorkTools: true,
  });
  // 読む起動を、動かす起動と同じ道具で起こしてよいときの、確かめ。よいと確かめられなければ null。
  const sharingNow = async () =>
    sharing !== null &&
    (await sharing.trackedFilesUnchanged()) &&
    supportsReadGuard(await deps.agentVersion.read(input.cwd))
      ? sharing
      : null;
  return {
    work: async (prompt, purpose, label) => {
      const shared = continuesShared();
      const outcome = await start(
        {
          prompt,
          expected: shared
            ? sharedExpected(extensions.expected)
            : extensions.expected,
          jsonSchema: null,
          readOnly: false,
        },
        shared ? "shared" : "work",
        purpose,
        label,
      );
      input.onWorkCompleted(outcome.resultText);
      return outcome;
    },
    // 読むだけの起動の文は、`onWorkCompleted` に渡さない。入力待ちの止まりに残す文と、上限に達した PR の本文に使う文は、作業の起動のものだけである。
    read: async (prompt, purpose, readableFiles, label) => {
      const shared = await sharingNow();
      const outcome = await start(
        {
          prompt,
          ...(shared === null
            ? { expected: readExpected(), readOnly: true }
            : sharedRead()),
          jsonSchema: null,
          readableFiles,
        },
        shared === null ? "read" : "shared",
        purpose,
        label,
      );
      if (shared === null) return outcome;
      // フックが断ったはずの道具が、ファイルを書き換えていないか。出力の見張りとは別の、二重の守りである。
      const unchanged = await shared.trackedFilesUnchanged();
      input.stop.check();
      if (!unchanged) {
        throw new RunFailure(
          "extension_mismatch",
          "the tracked files of the worktree changed, or could not be checked, after a launch that may only read",
        );
      }
      return outcome;
    },
    answer: (prompt, jsonSchema, purpose, label) =>
      start(
        {
          prompt,
          // 道具を渡さない起動には、MCP サーバーも渡さない。答えを書くだけの起動に、外を読む道具を残さないため。
          expected: { ...extensions.expected, tools: [], mcpServers: [] },
          jsonSchema,
          readOnly: false,
        },
        "none",
        purpose,
        label,
      ),
    // 道具と MCP サーバーは、直前の起動と同じ。道具の一覧が変わると、続けるセッションのキャッシュを書き直す。
    // `--json-schema` も渡さない(内蔵の道具が増え、同じく書き直す)。呼び出しは、フックが断る。
    // 作業の起動か、同じ道具の組の起動の続きだと分かるときだけ、動かす道具を渡す。分からなければ、読む道具だけにする。
    answerKeepingCache: async (prompt, purpose, label) => {
      const works = previousLaunch()?.toolSet === "work";
      const shared = continuesShared();
      return start(
        {
          prompt,
          ...(shared
            ? sharedRead()
            : {
                expected: works ? extensions.expected : readExpected(),
                readOnly: !works,
              }),
          jsonSchema: null,
          denyToolCalls: true,
        },
        shared ? "shared" : works ? "work" : "read",
        purpose,
        label,
      );
    },
    // プロダクトの拡張のフックは、この起動でも動く。起動の前後で、作業のフォルダのファイルを書き換えうる。
    // 検証を通ったコミットの後に変更が残ると、実行が失敗する。フックがあるときは、フックを切る起動に倒す。
    keepsCache: (purpose) => {
      if (extensions.record.some((part) => part.kind === "hooks")) return false;
      const previous = previousLaunch();
      return (
        previous !== undefined &&
        previous.toolSet !== "none" &&
        previous.requestedModel === choiceOf(purpose).model
      );
    },
  };
}

/**
 * 1つの実行のための、主のセッションと、役割を持つセッションを開くものを作る。
 *
 * 主のセッションは `createAgentSession` で作る。
 * 役割を持つセッションは、`usage.openSession` が数える、別のセッションで始める。
 * 主のセッションの文脈も、ID も、続けない。
 * 役割を持つセッションの `work` が完了しても、その最後の文は `onWorkCompleted` に渡さない。入力待ちの止まりに残す文と、上限に達した PR の本文に使う文は、主のセッションのものだけである。
 * 読んだ場所の確かめは、実行の記録(`reads`)には、主のセッションのものだけを書く。役割を持つセッションの確かめは、`SecondarySessionOptions.onReadAudit` で、呼ぶ側に渡す。
 * 役割を持つセッションの `read` は、MCP サーバーを渡さない。
 * 役割を持つセッションは、主のセッションが VM の中でも、いつも Mac で動く。
 * 起動の名前は、役割ごとの名前(`launchLabelOfRole`)にする。作業ログで、主のセッションの起動と見分けるため。起動に名前(`label`)を渡せば、それを使う。
 *
 * @param deps `createAgentSession` の `deps` と同じ。
 * @param input `createAgentSession` の `input` と同じ。`usage` は実行の金額と時間を数えるもの。`assumedWorkPurpose` と `sharing` は主のセッションのもので、役割を持つセッションは、いつも null にする。
 * @returns 主のセッション(`session`)と、役割を持つセッションを開く関数(`secondarySession`)。
 */
export function createAgentSessions(
  deps: Pick<
    RunWorkItemDeps,
    | "agent"
    | "agentVersion"
    | "status"
    | "runLaunches"
    | "apiCalls"
    | "clock"
    | "ids"
    | "agentTelemetry"
    | "logError"
  >,
  input: Omit<
    Parameters<typeof createAgentSession>[1],
    "usage" | "imagesTold" | "remind"
  > & {
    readonly usage: RunUsage;
    /** 主のセッションの会話が要約に置き換えられたときに、渡し直す条件。渡し直さない実行は null。 */
    readonly conditions: TaskConditions | null;
  },
): Pick<RunContext, "session" | "secondarySession" | "cappedSession"> {
  const imagesTold = new Set<string>();
  const remind = createConditionsReminder(deps, input);
  return {
    session: createAgentSession(deps, { ...input, imagesTold, remind }),
    // 主のセッションを続けたまま、段だけの上限を重ねる。直す段の最後の文は、主のセッションの最後の文として残す。
    cappedSession: (cap, stage) =>
      createAgentSession(deps, {
        ...input,
        imagesTold,
        remind,
        usage: input.usage.capMain(cap, stage),
        // 画面の報告で、作業と直しの最後の文を消さない。
        ...(stage === "look_at_screens" || stage === "look_in_fix"
          ? { onWorkCompleted: () => {} }
          : {}),
      }),
    secondarySession: (
      role: SecondarySessionRole,
      options?: SecondarySessionOptions,
    ) =>
      createAgentSession(deps, {
        ...input,
        imagesTold,
        // 役割を持つセッションは、頼みのたびに要る材料を受け取るので、条件を渡し直さない。
        remind: REMIND_NOTHING,
        usage: input.usage.openSession(role, options),
        launchLabel: launchLabelOfRole(role),
        // どの役割も、読む道具だけか、道具なしで動く。MCP サーバーも渡さない。
        audience: "read",
        // コマンドを動かさないので、VM は要らない。VM のメモリも使わない。
        place: ON_MAC,
        assumedWorkPurpose: null,
        sharing: null,
        onWorkCompleted: () => {},
        withoutMcp: true,
        // 確かめは、実行の記録には書かない。呼ぶ側が決めた受け口に渡す。
        reads: {
          begin: () => {},
          end: (audit) => options?.onReadAudit?.(audit),
        },
      }),
  };
}
