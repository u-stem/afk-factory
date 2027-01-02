import type {
  OpenedSandbox,
  SandboxRequest,
} from "@/server/application/open-sandbox";
import type { RepoConfig } from "@/server/application/ports/repo-config";
import {
  type FailedPreparation,
  MS_PER_MINUTE,
  outputTail,
  type ReviewContext,
  RunFailure,
  type RunUsage,
} from "@/server/application/run-work-item-context";
import type { RunFlow } from "@/server/application/run-work-item-flow";
import { placeKindOf, setupRequirements } from "@/server/domain/config-rules";
import { ON_MAC, type RunPlace } from "@/server/domain/run-place";
import { isSetupKind, setsUpDocker } from "@/server/domain/work-item";

// サービスのコマンド1つを待つ時間の上限(ミリ秒)。大きいイメージの取得に、4分半かかったことがある。
const SERVICE_TIMEOUT_MS = 20 * MS_PER_MINUTE;

/** VM を開いた結果のうち、準備のコマンドを流す側が使うもの。 */
type OpenedPlace = Pick<
  Extract<OpenedSandbox, { readonly ok: true }>,
  "needsSetup" | "markPrepared"
>;

// 以後のコマンドと主のセッションの場所を決め、実行の記録に残す。
function settlePlace({ deps, run, place }: RunFlow, settled: RunPlace): void {
  place.current = settled;
  deps.runs.update(run.id, { placeKind: settled.kind });
}

/** コマンドを動かさない、読むだけのレビューの場所を、この Mac に決める。 */
export function stayOnMac(flow: RunFlow): void {
  settlePlace(flow, ON_MAC);
}

// 以後のコマンドを、囲いの中で動かすようにする。囲いが効かなければ、外で動かさずに失敗にする。
async function openConfinement(flow: RunFlow, mode: SandboxRequest["mode"]) {
  const { deps, run, stop } = flow;
  const opened = await deps.openConfinement(run, mode);
  stop.check();
  if (!opened.ok) throw new RunFailure("sandbox_failed", opened.detail);
  settlePlace(flow, opened.place);
}

/**
 * 設定が Docker を使うなら、VM を開き、以後のコマンドと主のセッションの場所にする。
 * 設定が囲いを求めるなら、以後のコマンドの場所にする。どちらでもなければ、Mac のままにする。
 * 決めた場所は、実行の記録に残す。開けずに失敗すれば、書かない。
 * 初期設定の実行は、設定をこれから書くので、書かせる設定の `requires`(`setupRequirements`)で決める。Docker を使わなければ、初めから囲いの中になる。
 *
 * @param flow 実行の流れ。
 * @param config 準備で決めたコミットの設定。なければ null。
 * @param mode 残っている VM と、囲いの中のホームの扱い(`SandboxRequest`)。
 * @returns VM を開いた結果。VM を使わなければ undefined。
 * @throws VM か囲いを使えなければ、`sandbox_failed` の失敗。
 */
export async function openPlace(
  flow: RunFlow,
  config: RepoConfig | null,
  mode: SandboxRequest["mode"],
): Promise<OpenedPlace | undefined> {
  const { deps, run, stop, item } = flow;
  const needs = isSetupKind(item.kind)
    ? { requires: setupRequirements(setsUpDocker(item)) }
    : config;
  const kind = placeKindOf(needs);
  if (kind !== "sandbox") {
    if (kind === "confined") await openConfinement(flow, mode);
    else settlePlace(flow, ON_MAC);
    return undefined;
  }
  const opened = await deps.openSandbox?.({ run, mode, signal: stop.signal });
  stop.check();
  if (opened === undefined) {
    throw new RunFailure("sandbox_failed", "sbx is not installed");
  }
  if (!opened.ok) throw new RunFailure("sandbox_failed", opened.detail);
  settlePlace(flow, opened.place);
  return opened;
}

/**
 * 設定の `services` のコマンドを、順に流す。通らなければ、そこで止める。
 *
 * 動いているサービスには、何も起きない(`docker compose up` など)ことを前提に、何度でも流す。
 *
 * @param usage 実行の金額と時間を数えるもの。
 * @param config 準備で決めたコミットか、初期設定の実行が書いた設定。なければ null。
 * @returns 通らなかったコマンドと、その出力の末尾。すべて通れば undefined。
 */
export async function findFailedService(
  usage: RunUsage,
  config: Pick<RepoConfig, "services"> | null,
): Promise<FailedPreparation | undefined> {
  for (const command of config?.services ?? []) {
    const result = await usage.runCommand(command, {
      timeoutMs: SERVICE_TIMEOUT_MS,
    });
    if (!result.ok) return { command, output: outputTail(result.output) };
  }
  return undefined;
}

// 準備で、サービスを起こす。通らなければ、`services_failed` の失敗を投げる。
async function startServices(
  usage: RunUsage,
  config: RepoConfig | null,
): Promise<void> {
  const failed = await findFailedService(usage, config);
  if (failed === undefined) return;
  throw new RunFailure(
    "services_failed",
    `service command ${failed.command} failed:\n${failed.output}`,
  );
}

// 設定の `setup` のコマンドを、順に流す。通らなければ、そこで止めて、そのコマンドを返す。
async function findFailedSetup(
  usage: RunUsage,
  config: Pick<RepoConfig, "setup"> | null,
): Promise<FailedPreparation | undefined> {
  for (const command of config?.setup ?? []) {
    const result = await usage.runCommand(command);
    if (!result.ok) return { command, output: outputTail(result.output) };
  }
  return undefined;
}

/**
 * 実行の場所を新しく用意する。VM を作り(Docker を使うときだけ)、サービスを起こし、`setup` のコマンドを流す。
 *
 * @param flow 実行の流れ。
 * @param usage 実行の金額と時間を数えるもの。
 * @param config 準備で決めたコミットの設定。なければ null。
 * @throws 通らなければ、`sandbox_failed`、`services_failed`、`setup_failed` のどれかの失敗。
 */
export async function preparePlace(
  flow: RunFlow,
  usage: RunUsage,
  config: RepoConfig | null,
): Promise<void> {
  const opened = await openPlace(flow, config, "new");
  await startServices(usage, config);
  const failed = await findFailedSetup(usage, config);
  if (failed !== undefined) {
    throw new RunFailure(
      "setup_failed",
      `setup command ${failed.command} failed:\n${failed.output}`,
    );
  }
  opened?.markPrepared();
}

// サービスを起こし、`setsUp` なら `setup` のコマンドも流す。通らなくても進み、通らなかったコマンドを返す。
// `setup` が通ったときだけ、VM に準備を終えた印を付ける。
async function tryPreparation(
  usage: RunUsage,
  config: RepoConfig | null,
  opened: OpenedPlace | undefined,
  setsUp: boolean,
): Promise<readonly FailedPreparation[]> {
  const failedService = await findFailedService(usage, config);
  const failedSetup = setsUp ? await findFailedSetup(usage, config) : undefined;
  if (setsUp && failedSetup === undefined) opened?.markPrepared();
  return [failedService, failedSetup].filter((one) => one !== undefined);
}

/**
 * 衝突の印が残った木で、実行の場所を新しく用意する。することは `preparePlace` と同じで、コマンドが通らなくても進む。
 *
 * 印がロックファイルや compose のファイルに入ると、解消するまで通らない。解消できるのはエージェントだけなので、ここで失敗にすると、何度やり直しても進まない。
 *
 * @param flow 実行の流れ。
 * @param usage 実行の金額と時間を数えるもの。
 * @param config 準備で決めたコミットの設定。
 * @returns 通らなかったコマンド。エージェントへの頼みに添える。すべて通れば空。
 * @throws VM か囲いを使えなければ、`sandbox_failed` の失敗。
 */
export async function prepareConflictedPlace(
  flow: RunFlow,
  usage: RunUsage,
  config: RepoConfig,
): Promise<readonly FailedPreparation[]> {
  const { deps, run } = flow;
  const opened = await openPlace(flow, config, "new");
  const failed = await tryPreparation(usage, config, opened, true);
  // 衝突している間は、通らないのがふつうなので、内部エラーに数えない。出力は、エージェントに渡す。
  for (const { command } of failed) {
    deps.log(
      `${command} failed on the conflicts of run ${run.id}, so the agent fixes it`,
    );
  }
  return failed;
}

/**
 * 準備を終えた実行の続きのために、場所を開き直して実行の記録に残し、サービスを起こす。Docker を使わない実行では、VM を開かず、囲いの中かこの Mac に決める。
 *
 * 続ける会話があれば、同じ VM がなければ失敗にする。会話の記録が、その中にしかないためである。
 * 会話がなければ(入力待ちの続きなど)、VM がなくなっていても作り直し、準備のコマンドを流し直す。
 * サービスも準備のコマンドも、通らなくても進む。前の作業が compose のファイルやロックファイルを壊していれば、エージェントにしか直せないためである。
 * 準備のコマンドが通らなかった VM には、準備を終えた印を付けない。次の続きが、もう1度流す。
 *
 * レビューの実行は、コードを動かすものだけが VM を使う。サービスと準備のコマンドは、動かす段階が流す。
 *
 * @param flow 実行の流れ。
 * @param usage 実行の金額と時間を数えるもの。
 * @param config 準備で決めたコミットの設定。なければ null。
 * @param review レビューの実行の、準備で決まった値。ほかの実行は null。
 * @returns 通らなかったコマンド。エージェントへの頼みに添える。すべて通れば空。
 */
export async function reopenPlace(
  flow: RunFlow,
  usage: RunUsage,
  config: RepoConfig | null,
  review: Pick<ReviewContext, "mode"> | null,
): Promise<readonly FailedPreparation[]> {
  if (review?.mode === "read_only") {
    stayOnMac(flow);
    return [];
  }
  const mode = usage.sessionId() === null ? "reuse" : "resume";
  const opened = await openPlace(flow, config, mode);
  if (review !== null) return [];
  const failed = await tryPreparation(
    usage,
    config,
    opened,
    opened?.needsSetup === true,
  );
  for (const { command, output } of failed) {
    flow.deps.logError(
      `${command} failed when run ${flow.run.id} went on:`,
      new Error(output),
    );
  }
  return failed;
}
