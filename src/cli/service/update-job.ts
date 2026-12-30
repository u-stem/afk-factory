import { dirname, join } from "node:path";

import { failure } from "@/cli/errors";
import type {
  ServiceBackend,
  UpdateJob,
  UpdateJobState,
} from "@/cli/service/backend";
import type { ServiceHost } from "@/cli/service/host";
import { startBudget } from "@/cli/service/wait-budget";
import { COMMAND_NAME } from "@/shared/app-name";

// 更新の job を登録する操作の鍵のファイルの名前。サービスのログのフォルダに置く。
// 登録の確かめから登録までの間と、終わった登録の片づけの間に、ほかの操作が入らないようにする。
// サービスを変える操作の鍵(`service-lock.ts`)とは別である。更新の job は、その鍵を取って動くので、登録の最中に同じ鍵を持つと、job が断られる。
const JOB_LOCK_NAME = "update.lock.db";

// 終わった登録が消えるのを待つ上限(ミリ秒)と、確かめる間隔。`bootout` は、終わった job には、すぐ効く。
const JOB_GONE_WAIT_MS = 10_000;
const JOB_GONE_POLL_MS = 250;
// 待つ間に、壁時計が飛んでも(スリープの後など)、1回の確かめに数える長さの上限(ミリ秒)。
const JOB_GONE_STEP_CAP_MS = JOB_GONE_POLL_MS + 30_000;

/**
 * 更新の job を登録する操作の鍵を取って、操作を動かし、終わったら必ず手放す。
 *
 * 鍵は、OS の排他の鍵である。持ち主が、どう終わっても、OS が外す。
 * 同時に登録しようとした操作と、登録を片づける操作は、互いを待たず、断る。
 * 鍵のファイルは、サービスのログのフォルダに置く。呼ぶ側が、先に `makeLogDir` で作っておく。
 *
 * @param host 環境。
 * @param backend サービスを動かす仕組み。ログのフォルダを持つ。
 * @param action 鍵を持って動かす操作。
 * @returns 操作の結果。
 * @throws {CliError} ほかの操作が、鍵を持っているとき。
 */
export async function withJobLock<T>(
  host: ServiceHost,
  backend: ServiceBackend,
  action: () => Promise<T>,
): Promise<T> {
  const lock = await host.files.lockExclusive(
    join(dirname(backend.logPath), JOB_LOCK_NAME),
  );
  if (lock === undefined) {
    throw failure(
      "ほかの CLI が、更新の job を登録しているところです。",
      "終わるのを待ってから、もう一度実行してください。",
    );
  }
  try {
    return await action();
  } finally {
    await lock.release();
  }
}

/**
 * 更新の job の状態を、問い合わせる。
 *
 * @param job 更新の job。
 * @returns 状態。問い合わせが失敗したときは、読み取れないものとして `unknown`。
 */
export async function inspectJobQuietly(
  job: UpdateJob,
): Promise<UpdateJobState> {
  try {
    return await job.inspect();
  } catch {
    return { kind: "unknown" };
  }
}

/**
 * 動いているか、動き出すところかもしれない job があるときの断り。
 *
 * 動いているか読めない登録は、自分では外さない。
 * 読めない登録が、いつまでも続くときのために、手で外すコマンドを添える。
 *
 * @param state `running` か `unknown` の状態。
 * @param refusal 断りの1行目。
 * @param job 更新の job。
 * @returns 利用者に見せて終える失敗。
 */
export function jobBusyFailure(
  state: Extract<UpdateJobState, { readonly kind: "running" | "unknown" }>,
  refusal: string,
  job: UpdateJob,
) {
  const pid =
    state.kind === "running" && state.pid !== undefined
      ? `（pid ${state.pid}）`
      : "";
  return failure(
    `${refusal}${pid}`,
    [
      ...(state.kind === "running"
        ? ["更新が終わるのを待ってから、もう一度実行してください。"]
        : [
            "更新の job が、始まるところか、状態を読めません。しばらくしてから、もう一度実行してください。",
            "いつまでも変わらないときは、動いている更新がないことを、ps と update.log で確認してください。",
            "ないときは、次で登録を外せます。",
            `  ${job.removeCommand}`,
          ]),
      `経過は ${COMMAND_NAME} service status で見られます。`,
      `ログ: ${job.logPath}`,
    ].join("\n"),
  );
}

// 終わった登録が消えるのを待つ。
async function waitUntilGone(host: ServiceHost, job: UpdateJob): Promise<void> {
  const budget = startBudget(host.now, JOB_GONE_WAIT_MS, JOB_GONE_STEP_CAP_MS);
  for (;;) {
    const state = await job.inspect();
    if (state.kind === "absent") return;
    // 消えるまで待つだけである。外した後に、ほかの操作が登録し直しても、止めない。
    if (budget.exhausted()) {
      throw failure(
        "終わった更新の登録が、消えませんでした。",
        "しばらくしてから、もう一度実行してください。",
      );
    }
    await host.sleep(JOB_GONE_POLL_MS);
  }
}

/**
 * 更新の job の登録が空くようにする。鍵を持って呼ぶ。
 *
 * 登録がなければ、何もしない。
 * 終わった job の登録があれば、外して、消えるのを待つ。
 * 動いている job と、動いているか読めない job は、外さずに断る。外すと、その更新を止めてしまう。
 *
 * @param host 環境。
 * @param backend サービスを動かす仕組み。更新の job を持つ。
 * @param refusal 断るときの1行目。
 * @returns 終わった登録を外したか。
 * @throws {CliError} 動いている job があるとき、状態を読めない job があるとき、登録が消えないとき。
 */
export async function clearFinishedJob(
  host: ServiceHost,
  backend: ServiceBackend,
  refusal: string,
): Promise<boolean> {
  const { updateJob: job } = backend;
  const state = await job.inspect();
  if (state.kind === "absent") return false;
  if (state.kind !== "finished") {
    throw jobBusyFailure(state, refusal, job);
  }
  await job.remove();
  await waitUntilGone(host, job);
  return true;
}

/**
 * 終わった更新の登録と定義を、片づける。鍵を持って呼ぶ。
 *
 * 動いている job と、動いているか読めない job は、外さずに断る。
 * ログと記録は、消さない。ログとデータは、残すものだからである。
 *
 * @param host 環境。
 * @param backend サービスを動かす仕組み。更新の job を持つ。
 * @returns 何かを片づけたか。
 * @throws {CliError} 更新が動いているとき、登録が消えないとき。
 */
export async function retireUpdateJob(
  host: ServiceHost,
  backend: ServiceBackend,
): Promise<boolean> {
  const cleared = await clearFinishedJob(
    host,
    backend,
    "更新が動いているので、サービスを外せません。",
  );
  const { unitPath } = backend.updateJob;
  const hadUnit = await host.files.isFile(unitPath);
  if (hadUnit) await host.files.remove(unitPath);
  return cleared || hadUnit;
}
