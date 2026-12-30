import { toOneLine } from "@/cli/lib/text";
import type { UpdateJob } from "@/cli/service/backend";
import type { ServiceHost } from "@/cli/service/host";
import { inspectJobQuietly } from "@/cli/service/update-job";
import {
  defaultReportPath,
  FAILED_OUTCOMES,
  readUpdateRecord,
  type RecordedVersion,
  type UpdateOutcome,
  type UpdatePhase,
  type UpdateRecord,
} from "@/cli/service/update-record";

// 終わった形のうち、失敗のもの。
type FailedOutcome = (typeof FAILED_OUTCOMES)[number];

/**
 * `afkctl service status` が伝える、更新の状態。伝えることがなければ null。
 *
 * - `running`: 更新が動いている。`phase` は、動いている更新が書いた段階で、まだ書いていなければ null
 * - `failed`: 最後の更新が、失敗で終わった
 * - `stopped-midway`: 終わった形がないまま、更新するプロセスが消えた
 * - `no-record`: 更新の job が終わったが、記録がない
 * - `unreadable`: 更新の job が、動いているのか、終わったのか、読めない
 */
export type UpdateStatus =
  | { readonly state: "running"; readonly phase: UpdatePhase | null }
  | {
      readonly state: "failed";
      readonly outcome: FailedOutcome;
      readonly message: string | null;
      readonly updatedAt: string;
    }
  | {
      readonly state: "stopped-midway";
      readonly phase: UpdatePhase;
      readonly from: RecordedVersion | null;
      readonly updatedAt: string;
    }
  | { readonly state: "no-record"; readonly exit: string | null }
  | { readonly state: "unreadable" };

// 段階を、人が読む形にする。
const PHASE_TEXT: Readonly<Record<UpdatePhase, string>> = {
  fetch: "取得と停止前の確認",
  hold: "新しい作業の開始を止めて、動いている処理を待つ",
  stop: "サービスを外す",
  swap: "チェックアウトを進める",
  tools: "ツールと依存をインストールする",
  start: "サービスを起こす",
  verify: "新しいサーバーのバージョンを確認する",
  rollback: "元のバージョンに戻す",
};

// 失敗の終わりの形を、人が読む形にする。
const OUTCOME_TEXT: Readonly<Record<FailedOutcome, string>> = {
  refused: "何も変えずに終了しました",
  "rolled-back": "元のバージョンに戻しました",
  "left-stopped": "サービスを止めたままにしました",
  unconfirmed: "サービスの状態を確認できていません",
};

function isFailed(outcome: UpdateOutcome | null): outcome is FailedOutcome {
  return FAILED_OUTCOMES.some((failed) => failed === outcome);
}

// 記録を読む。読めなくても(権限など)、状態を出す側は止めない。
async function readQuietly(
  host: ServiceHost,
  path: string,
): Promise<UpdateRecord | undefined> {
  try {
    return await readUpdateRecord(host, path);
  } catch {
    return undefined;
  }
}

// 動いているサービスのサーバーの答え。サービス自身のプロセスが動き、ファクトリーのサーバーが答えたときだけ、持つ。
type ServerOfService = { readonly commit: string | null } | null;

// 失敗の後で、サーバーの版が変わっていたら、伝えない。
// 失敗した更新の元の版と、今のサーバーの版が違うなら、その後に、更新か戻す操作があった。
// 版を比べられないときは、伝える。
function isSuperseded(record: UpdateRecord, server: ServerOfService): boolean {
  const commit = server?.commit;
  if (record.from === null || commit === null || commit === undefined) {
    return false;
  }
  return !record.from.commit.startsWith(commit);
}

/**
 * 更新の状態を集める。何も書かない。
 *
 * 動いているかは、launchd の job で決める。job が動いていれば、更新は動いている。
 * 記録の pid は、記録が、その job のものかを見分けるだけに使う。
 * job の pid と記録の pid が等しいときだけ、記録の段階を出す。等しくなければ、始まったところとする。
 * 消えたプロセスの pid を、別のプロセスが使うことがあるためである。
 *
 * 更新が止まったことと、サービスが止まったままのことは、サービスが動いて、サーバーが答えていれば、伝えない。
 * 利用者が直した後も、古い記録が、サービスが止まっていると、言い続けないためである。
 * サーバーが答えなければ、サービスが読み込まれていても、伝える。
 * 記録を書く前に、0 以外で終わった job は、サーバーが答えていても、伝える。更新が失敗したと、どこにも出ないためである。
 *
 * @param host 環境。
 * @param job 更新の job。
 * @param dataDir サービスのデータのフォルダ。記録の既定の置き場所である。
 * @param server サービスのサーバーの答え。サービスが動いていて、サーバーが答えたときだけ。
 * @returns 更新の状態。伝えることがなければ null。
 */
export async function readUpdateStatus(
  host: ServiceHost,
  job: UpdateJob,
  dataDir: string,
  server: ServerOfService,
): Promise<UpdateStatus | null> {
  const state = await inspectJobQuietly(job);
  if (state.kind === "unknown") return { state: "unreadable" };
  const record = await readQuietly(host, defaultReportPath(dataDir));
  if (state.kind === "running") {
    const own =
      record !== undefined &&
      state.pid !== undefined &&
      record.pid === state.pid;
    // 終わりを書いた後、プロセスが消えるまでの間は、終わった更新として扱う。
    if (own && record.outcome !== null) return failedStatus(record, server);
    return {
      state: "running",
      phase: own ? record.phase : null,
    };
  }
  // サービスが動いていれば、止まったとは言わない。失敗の理由だけを、伝える。
  // 記録がなく、0 以外で終わった job は、記録を書く前に失敗した(`afkctl` が mise を見つけられないなど)。
  // サービスには触れていないので、サーバーは答えるが、更新が失敗したことは、伝える。
  if (server !== null) {
    if (record === undefined) {
      return state.kind === "finished" && state.exit !== "0"
        ? { state: "no-record", exit: state.exit ?? null }
        : null;
    }
    return record.outcome === null ? null : failedStatus(record, server);
  }
  // 終了コード 0 で終わった job は、最後まで動いた。終わりの形がないのは、最後の書き込みが失敗したためである。
  if (
    state.kind === "finished" &&
    (record === undefined || (record.outcome === null && state.exit === "0"))
  ) {
    return { state: "no-record", exit: state.exit ?? null };
  }
  if (record === undefined) return null;
  if (record.outcome === null) {
    return {
      state: "stopped-midway",
      phase: record.phase,
      from: record.from,
      updatedAt: record.updatedAt,
    };
  }
  return failedStatus(record, server);
}

// 終わった更新が、失敗なら、その状態。成功か、その後に版が変わっていれば、null。
// サービスを止めたままにした失敗も、サーバーが答えていれば、もう止まっていないので、伝えない。
function failedStatus(
  record: UpdateRecord,
  server: ServerOfService,
): UpdateStatus | null {
  if (!isFailed(record.outcome) || isSuperseded(record, server)) return null;
  if (record.outcome === "left-stopped" && server !== null) return null;
  return {
    state: "failed",
    outcome: record.outcome,
    message: record.message,
    updatedAt: record.updatedAt,
  };
}

/**
 * 動いている更新を、表の1行にする。
 *
 * @param status 更新の状態。
 * @returns 動いていなければ undefined。
 */
export function updateRow(status: UpdateStatus | null): string | undefined {
  if (status?.state !== "running") return undefined;
  return status.phase === null
    ? "動いています（始まったところです）"
    : `動いています（${PHASE_TEXT[status.phase]}）`;
}

/**
 * 更新について、気をつけることの文を作る。
 *
 * @param status 更新の状態。
 * @param log 更新のログのファイル。
 * @param checkout サービスのチェックアウト。直し方の文書の場所を示す。
 * @returns 注意の文。伝えることがなければ空。
 */
export function updateProblems(
  status: UpdateStatus | null,
  log: string,
  checkout: string,
): string[] {
  const where = `ログ: ${toOneLine(log)}`;
  switch (status?.state) {
    case undefined:
    case "running":
      return [];
    case "failed": {
      // 記録の理由は、「更新に失敗しました: …」で始まることがある。ここでは、失敗したとは、言い足さない。
      const reason = status.message === null ? "" : toOneLine(status.message);
      return [
        `最後の更新: ${OUTCOME_TEXT[status.outcome]}。${reason}（${where}）`,
      ];
    }
    case "stopped-midway":
      return [
        `更新が、途中で止まりました（段階: ${PHASE_TEXT[status.phase]}）。サービスが外れたままのことがあります。${where}`,
        `直し方は、${toOneLine(checkout)}/docs/reference/upgrading.md の「更新する側が止まったとき」にあります。`,
      ];
    case "no-record":
      return [
        `更新の job が、記録を書かずに終わりました（終了コード ${status.exit === null ? "不明" : toOneLine(status.exit)}）。${where}`,
      ];
    case "unreadable":
      return [
        `更新の job が、動いているのか、終わったのか、読めません。${where}`,
      ];
  }
}
