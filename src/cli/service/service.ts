import { dirname, isAbsolute, join } from "node:path";

import { CliError, failure } from "@/cli/errors";
import type { Step, StepOptions } from "@/cli/lib/step";
import { createStyle, type MarkKind, type Style } from "@/cli/lib/style";
import { stripControl, toOneLine } from "@/cli/lib/text";
import type {
  InstalledService,
  ServiceBackend,
  ServiceDefinition,
  ServiceState,
} from "@/cli/service/backend";
import {
  DATA_LOCKED_EXIT_CODE,
  holderText,
  lockPathOf,
} from "@/cli/service/data-lock";
import {
  DEFAULT_PORT,
  type InstallFlags,
  keepPlaces,
  type Locations,
  locationsOf,
  planEnvironment,
  SERVER_ENTRY,
} from "@/cli/service/definition";
import type { ServerAnswer, ServiceHost } from "@/cli/service/host";
import { makeLogDir } from "@/cli/service/log-dir";
import { removeNotifier } from "@/cli/service/notifier-app";
import { withServiceLock } from "@/cli/service/service-lock";
import { guardSignals } from "@/cli/service/signal-guard";
import { markingStop } from "@/cli/service/stop-mark";
import { checkTools } from "@/cli/service/tools";
import { retireUpdateJob, withJobLock } from "@/cli/service/update-job";
import {
  readUpdateStatus,
  updateProblems,
  updateRow,
  type UpdateStatus,
} from "@/cli/service/update-status";
import { startBudget } from "@/cli/service/wait-budget";
import { formatPairs } from "@/cli/table";
import { COMMAND_NAME } from "@/shared/app-name";

/**
 * 操作の結果を書く先。
 *
 * 端末(標準出力が端末のとき)とパイプで、見せ方が違う。
 * パイプには、今までの文をそのまま書く。印も、字下げも、段階の行も付けない。
 */
export type Say = {
  /** 標準出力に1行書く。端末では、場面の字下げを付ける。 */
  readonly line: (text: string) => void;
  /** 標準出力に、そのまま書く。改行は含めて渡す。字下げも印も付けないので、質問と、自分で整えた行に使う。 */
  readonly raw: (text: string) => void;
  /** 標準エラーに、助言を1行書く。 */
  readonly note: (text: string) => void;
  /** 印を付けた1行を書く。印は、端末のときだけ付く。 */
  readonly mark: (kind: MarkKind, text: string) => void;
  /** 前の行の文に揃えて、補足を1行書く。端末では字下げし、パイプでは字下げしない。 */
  readonly detail: (text: string) => void;
  /** パイプのときだけ書く1行。端末では、段階の行や題が、同じことを伝える。 */
  readonly plain: (text: string) => void;
  /** 空行を書く。端末のときだけで、パイプには何も書かない。 */
  readonly blank: () => void;
  /** 標準出力の装飾。端末でなければ、印も色も付けない。 */
  readonly style: Style;
  /** 標準出力に収める桁数。端末でなければ undefined(折らない)。 */
  readonly width: number | undefined;
  /** 題を太字で書く。端末のときだけで、パイプには何も書かない。 */
  readonly title: (text: string) => void;
  /**
   * 終わりの文を書く。
   *
   * @param text 端末に書く文。太字で書き、前に空行を置く。
   * @param plain パイプに書く文。
   * @param took 端末で、文に薄く添える、かかった時間。
   */
  readonly conclude: (
    text: string,
    plain: string,
    took: string | undefined,
  ) => void;
  /** 待つ間の1行を始める。 */
  readonly step: (doing: string, options?: StepOptions) => Step;
  /** 端末に見せるパスを短くする(`~/…`)。パイプでは、そのまま返す。 */
  readonly place: (path: string) => string;
};

const nothing = (): void => {};

/** 何も書かない `Say`。入れるかどうかを決める確かめの助言を、2度書かないときと、JSON の報告のときに使う。 */
export const SILENT_SAY: Say = {
  line: nothing,
  raw: nothing,
  note: nothing,
  mark: nothing,
  detail: nothing,
  plain: nothing,
  blank: nothing,
  style: createStyle(false),
  width: undefined,
  title: nothing,
  conclude: nothing,
  step: () => ({ done: nothing, fail: nothing, clear: nothing }),
  place: (path) => path,
};

/** サービスの操作が使うもの。 */
export type ServiceDeps = {
  readonly host: ServiceHost;
  readonly say: Say;
};

/** ログがこの大きさ(バイト)を超えていたら、起動の前に、退避する。launchd は、ログを回さない。 */
const LOG_LIMIT_BYTES = 10 * 1024 * 1024;

// 外した後、読み込みが消えるのを待つ上限(ミリ秒)。launchd は、SIGTERM の後、長くても60秒で SIGKILL を送る。
const UNLOAD_WAIT_MS = 70_000;
const UNLOAD_POLL_MS = 500;
// 待つ間に、壁時計が飛んでも(スリープの後など)、1回の確かめに数える長さの上限(ミリ秒)。
// 1回の `launchctl print` の上限(15秒)に、余裕を足した長さである。
const UNLOAD_STEP_CAP_MS = UNLOAD_POLL_MS + 30_000;

// 起こした後、サーバーが答えるのを待つ上限(ミリ秒)。
const ANSWER_WAIT_MS = 20_000;
const ANSWER_POLL_MS = 1000;
// 1回の問い合わせの上限(8秒)に、余裕を足した長さ。`UNLOAD_STEP_CAP_MS` と同じ理由である。
const ANSWER_STEP_CAP_MS = ANSWER_POLL_MS + 20_000;

// 止める前に、動いている処理が終わるのを待つ上限(ミリ秒)と、確かめる間隔。
const DRAIN_WAIT_MS = 30_000;
const DRAIN_POLL_MS = 1000;
// 待つ間、サーバーに新しい作業の開始を止めてもらう長さ(秒)。待つ上限より長くする。
// サーバーを止めるまでの間に切れても、サーバーが自分で解くので、止めたままにはならない。
const DRAIN_HOLD_SECONDS = 60;

// サーバーが、起動のときに読む設定のファイル。中身は、決して読まない。あるかどうかだけを見る。
const ENV_FILES = [".env", ".env.production"] as const;

/**
 * `install` が、終わりに添える助言。コマンドの前後に分けて持つ。
 * `afktory setup` が、コマンドを水色の行にして、助言の下に置くために使う。
 */
export const REINSTALL_NOTE = {
  before: "PATH や Bun の場所が変わったら、",
  command: `${COMMAND_NAME} service install`,
  after: " をもう一度実行してください。",
} as const;

const UNREADABLE_HINT = `${COMMAND_NAME} service install で、書き直してください。--database、--data-dir、--port を変えて入れていたら、同じ値を付けてください。`;

const NOT_INSTALLED_HINT = `${COMMAND_NAME} service install で入れてください。`;

/**
 * root で動いていたら、断る。
 *
 * サービスも、PATH に置くリンクも、ユーザーごとのものなので、root の置き場所には置かない。
 *
 * @param host 環境。
 * @param what 断る文に入れる、使えないものの名前と助詞。例: `afktory setup を`
 * @throws {CliError} uid が 0 のとき。
 */
export function refuseRoot(host: ServiceHost, what: string): void {
  if (host.uid === 0) {
    throw failure(
      `root では、${what}使えません。`,
      "サービスは、ユーザーごとに動きます。ふだんのユーザーで、実行してください。",
    );
  }
}

/**
 * サービスを動かす仕組みを取り出す。
 *
 * @param host 環境。
 * @throws {CliError} macOS でないとき、root で動いているとき。
 */
export function backendOf(host: ServiceHost): ServiceBackend {
  if (host.backend === undefined) {
    throw failure(
      "サービスのコマンドは、今のところ macOS だけに対応しています。",
    );
  }
  refuseRoot(host, "サービスのコマンドを");
  return host.backend;
}

/** インストール済みの定義の読み取りの結果。 */
export type Definition =
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable" }
  | {
      readonly kind: "ok";
      readonly installed: InstalledService;
      readonly text: string;
      readonly port: number;
      /** サービスが使う DB の場所。 */
      readonly database: string;
    };

/**
 * インストール済みの定義を読む。
 *
 * @param host 環境。
 * @param backend サービスを動かす仕組み。定義の置き場所を持つ。
 */
export async function readDefinition(
  host: ServiceHost,
  backend: ServiceBackend,
): Promise<Definition> {
  const text = await host.files.readText(backend.unitPath);
  if (text === undefined) return { kind: "missing" };
  const installed = backend.describe(text);
  if (installed === undefined) return { kind: "unreadable" };
  // 相対パスは、サーバーを動かす作業のフォルダ(定義の `WorkingDirectory`)を基準に読まれる。
  const locations = locationsOf(
    installed.environment,
    installed.workingDirectory,
    host.home,
  );
  return {
    kind: "ok",
    installed,
    text,
    port: locations.port,
    database: locations.database,
  };
}

// 定義が読めなければ、定義のない場合と同じく、既定のポートを使っているものとして扱う。
function portOfDefinition(definition: Definition): number {
  return definition.kind === "ok" ? definition.port : DEFAULT_PORT;
}

// 動いているサービスが使っている DB の場所。定義が読めなければ、既定の場所を使っているものとして扱う(ポートと同じ)。
function databaseOfDefinition(
  host: ServiceHost,
  definition: Definition,
): string {
  return definition.kind === "ok"
    ? definition.database
    : locationsOf({}, host.root, host.home).database;
}

// 読める定義が要る操作の前に、確かめる。
export function requireDefinition(
  definition: Definition,
): Extract<Definition, { readonly kind: "ok" }> {
  if (definition.kind === "missing") {
    throw failure("サービスは、入っていません。", NOT_INSTALLED_HINT);
  }
  if (definition.kind === "unreadable") {
    throw failure("インストール済みの定義を読めません。", UNREADABLE_HINT);
  }
  return definition;
}

export type LoadedState = Extract<ServiceState, { readonly loaded: true }>;

// 動いていると、分かっているか。
function isRunning(state: ServiceState): state is LoadedState {
  return state.loaded && state.running === true;
}

// 動いているかもしれないか。読み込まれていて、止まっているとは、分かっていない。
// 分からないときは、動いているものとして守る。
export function mayRun(state: ServiceState): state is LoadedState {
  return state.loaded && state.running !== false;
}

// サービスを止める操作を、人の操作の印で挟む。次の起動が、予期しない停止の後と数えられないようにするため。
async function stopByHand(
  deps: ServiceDeps,
  definition: Definition,
  state: ServiceState,
  stop: () => Promise<void>,
): Promise<void> {
  if (!mayRun(state)) {
    await stop();
    return;
  }
  await markingStop(
    deps.host,
    {
      database: databaseOfDefinition(deps.host, definition),
      servicePid: state.pid,
      by: "manual",
    },
    deps.say.note,
    stop,
  );
}

// 答えが分からないときの文。
const UNKNOWN_ANSWER = {
  timeout:
    "サーバーが、時間内に答えませんでした。実行が進行中かどうか、分かりません。",
  error: "サーバーが、エラーで答えました。実行が進行中かどうか、分かりません。",
  unauthorized:
    "サーバーが、アクセスキーを受け付けませんでした。実行が進行中かどうか、分かりません。",
  "not-factory":
    "サーバーの答えを読めませんでした。実行が進行中かどうか、分かりません。",
} as const;

/**
 * サーバーが鍵を断ったときの次の手。
 *
 * 断るのは、多くは、サービスの定義と違う置き場でサーバーが動いているときか、鍵のファイルがサーバーの起動の後に変わったときである。
 */
export const KEY_MISMATCH_HINT = `サービスの定義と違う XDG_DATA_HOME で起こしたサーバーが、動いているかもしれません。そのサーバーを止めて、もう一度実行してください。鍵のファイルを、サーバーを動かしたまま消すか書き換えたときは、${COMMAND_NAME} service restart --now で起こし直してください。`;

/**
 * 待つ処理を、待つ間の1行で包む。
 *
 * 終わったら `done` の行を残す。投げたら、何も残さない。失敗の文は、投げた側が書くため。
 *
 * @param say 書く先。
 * @param doing 待つ間に見せる文。
 * @param done 終わったときに残す文。undefined なら、何も残さない。
 * @param action 待つ処理。
 */
async function stepped<T>(
  say: Say,
  doing: string,
  done: string | undefined,
  action: () => Promise<T>,
): Promise<T> {
  const step = say.step(doing);
  try {
    const result = await action();
    if (done !== undefined) step.done(done);
    return result;
  } finally {
    step.clear();
  }
}

/**
 * 止める前にサーバーに頼んだ、新しい作業の開始の止め。
 *
 * 止めた後に失敗したときは、`release` で、外す。
 * 止めたまま進めたときは、そのままにする。サーバーは、止められて、止めも一緒に消えるため。
 */
export type ServerHold = {
  /** 頼んだ止めを、やめてもらう。サーバーに届かなくても、投げない。 */
  readonly release: () => Promise<void>;
};

// 進行中の実行があって、止められないときの断り。
function runInProgress(verb: string): CliError {
  return failure(
    `実行が進行中です。今${verb}と、進行中の実行は一時停止になります。`,
    [
      "自動進行が有効なら、サーバーを再起動した後に自動で再開します。",
      "実行が終わるのを待つか、--now を付けて、もう一度実行してください。",
    ].join("\n"),
  );
}

// 実行はないが、確かめや判断などが動いていて、止められないときの断り。待ったときは、待ったことも言う。
function processesRunning(
  verb: string,
  waitedMs: number | undefined,
): CliError {
  const waited =
    waitedMs === undefined
      ? ""
      : `${waitedMs / 1000}秒待ちましたが、終わりませんでした。`;
  return failure(
    `確認や判断など、ファクトリーの処理が動いています。${waited}今${verb}と、その処理は途中で止まります。`,
    [
      "実行は進行中ではありません。",
      ...(waitedMs === undefined
        ? []
        : ["新しい処理を止める依頼は取り消しました。"]),
      "処理が終わるのを待つか、--now を付けて、もう一度実行してください。",
    ].join("\n"),
  );
}

/**
 * 実行が進行中か、サーバーが始めたものが何か動いていれば、`--now` がなければ、断る。
 *
 * サーバーを止めると、進行中の実行は一時停止になり、動いている確かめや判断のエージェントは、何も答えずに止まる。止める前に、問い合わせる。
 * 何か動いているかは、サーバーが知らせる `inFlight` で決める。知らせない古いサーバーは、実行が進行中か(`running`)で決める。
 * 「つなぐのを拒まれた」(サーバーがいない)ときだけ、守るものがないので進める。
 * 時間切れや、読めない答えは、分からないので、断る。
 *
 * 実行が進行中なら、待たずに断る。実行は長いので、待っても終わらないことが多い。
 * 実行はなく、ほかの処理だけが動いているときは、サーバーに新しい作業の開始を止めてもらい(`holdServer`)、終わるのを待つ。
 * 見張りの1回(git の読み出しなど)は短く、待てば終わる。止めずに待つと、次の回が始まり、いつまでも空かないため。
 * 待つ上限は `DRAIN_WAIT_MS`。上限を超えるか、待つ間に実行が始まったら、止めをやめて(`releaseServer`)、断る。
 * 止める口がない古いサーバーと、止めを頼めなかったときは、待たずに断る。
 *
 * @param verb 「止める」「再起動する」のように、今からする操作。「今 ○○と」の形で文に入る。
 * @param holdAlways 何も動いていなくても、止めてもらうか。確かめた後から止めるまでの間に、新しい着手が入らないようにするときに使う。
 *   止める口がないサーバーと、止めを頼めなかったときは、止めずに進める。
 * @returns 進めてよいとき、頼んだ止め。止めを頼まずに進めるときは undefined。
 *   止めたままにするので、操作が失敗したら、呼ぶ側が `release` する。
 */
export async function refuseWhileRunInProgress(
  host: ServiceHost,
  say: Say,
  port: number,
  verb: string,
  now: boolean,
  holdAlways = false,
): Promise<ServerHold | undefined> {
  if (now) return undefined;
  const answer = await host.probeServer(port);
  if (answer.kind === "none") return undefined;
  if (answer.kind === "factory") {
    if (!answer.inFlight) {
      if (!holdAlways) return undefined;
      if ((await host.holdServer(port, DRAIN_HOLD_SECONDS)) !== "held") {
        return undefined;
      }
      // 確かめてから止めてもらうまでの間に、何かが始まったかもしれない。もう一度見る。
      return await waitForProcesses(host, say, port, verb, false);
    }
    if (answer.running) throw runInProgress(verb);
    // 実行がなくても、登録の前の確かめなどが動いている。止めてもらって、終わるのを待つ。
    if ((await host.holdServer(port, DRAIN_HOLD_SECONDS)) !== "held") {
      throw processesRunning(verb, undefined);
    }
    return await waitForProcesses(host, say, port, verb, true);
  }
  throw failure(
    UNKNOWN_ANSWER[answer.reason],
    [
      answer.reason === "unauthorized"
        ? KEY_MISMATCH_HINT
        : "サーバーが忙しいだけなら、少し待って、もう一度実行してください。",
      "実行が進行中でも、止めてよいなら、--now を付けて、もう一度実行してください。",
    ].join("\n"),
  );
}

// 止めてもらった後、動いている処理が終わるのを待つ。進めてよければ、止めを残して返す。
// 断るときは、止めをやめてから投げる。
// `announce` が false のときは、待つ必要が見つかるまで、待っているとは言わない。
async function waitForProcesses(
  host: ServiceHost,
  say: Say,
  port: number,
  verb: string,
  announce: boolean,
): Promise<ServerHold> {
  const hold: ServerHold = { release: () => host.releaseServer(port) };
  // 待つ必要が見つかるまでは、始めない。
  const waiting: { step: Step | undefined } = { step: undefined };
  const tell = () => {
    waiting.step ??= say.step(
      "サーバーの処理が終わるのを待っています（最長30秒）",
      {
        plain: "サーバーの処理が終わるのを待っています（最長30秒）…",
      },
    );
  };
  if (announce) tell();
  const deadline = host.now() + DRAIN_WAIT_MS;
  try {
    for (;;) {
      const answer = await host.probeServer(port);
      // サーバーが消えたか、終わった。進めてよい。
      if (answer.kind === "none") break;
      if (answer.kind === "factory" && !answer.inFlight) break;
      if (answer.kind === "factory" && answer.running) {
        await hold.release();
        throw runInProgress(verb);
      }
      if (answer.kind === "unknown") {
        await hold.release();
        throw failure(
          UNKNOWN_ANSWER[answer.reason],
          "少し待って、もう一度実行してください。",
        );
      }
      if (host.now() >= deadline) {
        await hold.release();
        throw processesRunning(verb, DRAIN_WAIT_MS);
      }
      tell();
      await host.sleep(DRAIN_POLL_MS);
    }
    waiting.step?.done("処理が終わりました");
    return hold;
  } finally {
    waiting.step?.clear();
  }
}

// サービスを外してから、起こし直すまでを、シグナルで途切れさせない。途切れると、止まったまま、何も伝えずに残るため。
// 起こした後の、サーバーの答えを待つ間は、見張らない。やめても、サービスは動いているため。
async function guardingRestart(
  say: Say,
  action: () => Promise<void>,
): Promise<void> {
  const guard = guardSignals(() =>
    say.note("中断の合図を受けました。サービスを起こすまで、続けます。"),
  );
  try {
    await action();
  } finally {
    guard.release();
  }
}

// 失敗したら、サーバーに頼んだ止めを外してから、投げ直す。止めがなければ、そのまま流す。
export async function releasingOnFailure(
  hold: ServerHold | undefined,
  action: () => Promise<void>,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    await hold?.release();
    throw error;
  }
}

/**
 * ほかのサーバーが、サービスが使う DB を使っていたら、断る。
 *
 * サーバーは、1つの DB を1つだけで使う。DB の隣の鍵を、起動の最初に持つ(`docs/development/database.md`)。
 * ここでは、鍵を持つサーバーがいるかを、取らずに調べる。起こす前に断るのは、案内のためである。守りは、サーバー自身の鍵である。
 * 持ち主が、サービス自身が動かしているプロセスなら、断らない。
 * サービスが動いていて、持ち主が分からないか、サービスの pid が分からないときも、断らない。サービス自身かもしれないためである。
 * 鍵を調べられなかったときは、断る。
 *
 * @param own サービス自身が動いているかもしれない状態。動いていなければ undefined。
 */
export async function refuseWhileDataHeld(
  host: ServiceHost,
  database: string,
  own: LoadedState | undefined,
): Promise<void> {
  const lock = await host.databaseLock(database);
  if (lock.kind === "free") return;
  if (lock.kind === "unknown") {
    throw failure(
      "ほかのサーバーがデータベースを使っていないかを確認できませんでした。",
      [
        `データベース: ${toOneLine(database)}`,
        `鍵のファイルを読み取れませんでした: ${toOneLine(lockPathOf(database))}`,
        "権限とファイルの中身を確認してください。",
      ].join("\n"),
    );
  }
  const { holder } = lock;
  if (
    own !== undefined &&
    (own.pid === undefined || holder === undefined || holder.pid === own.pid)
  ) {
    return;
  }
  throw failure(
    "ほかのサーバーがデータベースを使っています。",
    [
      `データベース: ${toOneLine(database)}`,
      `使っているサーバー: ${holderText(holder)}`,
      "同じデータを2つのサーバーで使わないよう、先にそのサーバーを止めてください。",
    ].join("\n"),
  );
}

// ポートが使われているのに、サービスのものと言えないときは、断る。
export async function refuseWhilePortHeld(
  host: ServiceHost,
  port: number,
): Promise<void> {
  if (!(await host.portHeld(port))) return;
  throw failure(
    `ポート ${port} を、ほかのプロセスが使っています。`,
    "手で起動したサーバー（bun start）があれば、止めてから、もう一度実行してください。",
  );
}

// ログが大きければ、`server.log.1` に移す。古い `server.log.1` は、置き換える。
export async function rotateLog(
  host: ServiceHost,
  backend: ServiceBackend,
  say: Say,
): Promise<void> {
  const size = await host.files.size(backend.logPath);
  if (size === undefined || size <= LOG_LIMIT_BYTES) return;
  await host.files.rename(backend.logPath, `${backend.logPath}.1`);
  say.line(`ログが10 MB を超えていたので、${backend.logPath}.1 に移しました。`);
}

// 外した後、読み込みが消えるのを待つ。消える前に登録し直すと、launchd が断る。
// 待つ間にスリープしても、期限が切れないよう、経過は `startBudget` で数える。
export async function waitUntilUnloaded(
  host: ServiceHost,
  backend: ServiceBackend,
): Promise<void> {
  const budget = startBudget(host.now, UNLOAD_WAIT_MS, UNLOAD_STEP_CAP_MS);
  while ((await backend.inspect()).loaded) {
    if (budget.exhausted()) {
      throw failure(
        "サービスの読み込みが、消えませんでした。止まるのを待ちましたが、終わりませんでした。",
        `しばらくしてから、もう一度実行してください。続くときは、${COMMAND_NAME} service status で状態を確認してください。`,
      );
    }
    await host.sleep(UNLOAD_POLL_MS);
  }
}

/** 起こした後、ファクトリーのサーバーが答えた、その答え。 */
export type FactoryAnswer = Extract<ServerAnswer, { readonly kind: "factory" }>;

/**
 * 起こした後、ファクトリーのサーバーが答えるのを待つ。
 *
 * 待つ間にスリープしても、期限が切れないよう、経過は `startBudget` で数える。
 *
 * @param host 環境。
 * @param port サーバーのポート。
 * @param waitMs 待つ上限(ミリ秒)。
 * @returns サーバーの答え。上限まで待っても、アクセスキーを断られ続けたら `"unauthorized"`。ほかに答えがなければ undefined。
 */
export async function waitForFactory(
  host: ServiceHost,
  port: number,
  waitMs: number,
): Promise<FactoryAnswer | "unauthorized" | undefined> {
  const budget = startBudget(host.now, waitMs, ANSWER_STEP_CAP_MS);
  for (;;) {
    const answer = await host.probeServer(port);
    if (answer.kind === "factory") return answer;
    if (budget.exhausted()) {
      return answer.kind === "unknown" && answer.reason === "unauthorized"
        ? "unauthorized"
        : undefined;
    }
    await host.sleep(ANSWER_POLL_MS);
  }
}

// 起こした後、サーバーが答えるのを待つ。答えたか。
async function awaitAnswer(deps: ServiceDeps, port: number): Promise<boolean> {
  const step = deps.say.step("サーバーが答えるのを待っています");
  try {
    const answer = await waitForFactory(deps.host, port, ANSWER_WAIT_MS);
    if (answer === "unauthorized") {
      step.fail("サーバーが、アクセスキーを受け付けませんでした");
      return false;
    }
    if (answer === undefined) {
      step.fail("サーバーは、時間内に答えませんでした");
      return false;
    }
    step.done("サーバーが答えました");
    return true;
  } finally {
    step.clear();
  }
}

// 起こした後の状態を伝える。答えなければ、読み込んだだけだと伝える。
async function reportStarted(
  deps: ServiceDeps,
  backend: ServiceBackend,
  answered: boolean,
  verb: string,
): Promise<void> {
  const { say } = deps;
  if (!answered) {
    say.mark(
      "attention",
      "サービスを読み込みましたが、サーバーは、まだ答えていません。",
    );
    say.detail(`${COMMAND_NAME} service logs で起動の状況を確認してください。`);
    return;
  }
  let state: ServiceState | undefined;
  try {
    state = await backend.inspect();
  } catch {
    state = undefined;
  }
  if (state === undefined) {
    say.mark(
      "done",
      `${verb}。状態は ${COMMAND_NAME} service status で確認してください。`,
    );
  } else if (
    state.loaded &&
    state.running === true &&
    state.pid !== undefined
  ) {
    say.mark("done", `${verb}（pid ${state.pid}）。`);
  } else {
    say.mark(
      "done",
      `${verb}。動き始めたかは、${COMMAND_NAME} service status で確認してください。`,
    );
  }
}

function placeLines(
  locations: Locations,
  envFiles: readonly string[],
  place: (path: string) => string,
): string[] {
  const rows: readonly (readonly [string, string])[] = [
    ["データベース", place(locations.database)],
    ["データのフォルダ", place(locations.dataDir)],
    ["Claude のログイン", place(locations.login)],
    ["ポート", String(locations.port)],
  ];
  const lines = formatPairs(
    rows.map(([label, value]) => [{ text: label }, { text: value }] as const),
    "  ",
  );
  if (envFiles.length > 0) {
    lines.push(`  （${envFiles.join("、")} の値で、変わることがあります）`);
  }
  return lines;
}

/** `install` のオプション。 */
export type InstallOptions = {
  readonly flags: InstallFlags;
  /** 実行が進行中でも、止めてよいか。 */
  readonly now: boolean;
  /**
   * すでに入っているときは、書き直さずに、見たものを返すか。
   *
   * 入っているかは、鍵を取った後に、定義と launchd を読んで決める。
   * 「入っていない」と見た後で、ほかの操作が入れたものを、上書きしないためである。
   */
  readonly onlyIfMissing?: boolean;
};

/** `installService` の結果。 */
export type InstallResult =
  | {
      readonly kind: "done";
      /** 起こした後、サーバーが答えたか。答えを待たなかったとき(変更がなかったとき)は true。 */
      readonly answered: boolean;
    }
  | {
      /** `onlyIfMissing` で、すでに入っていたので、何も書かなかった。 */
      readonly kind: "kept";
      readonly previous: Definition;
      readonly state: ServiceState;
    };

/**
 * 消えるかもしれないフォルダには、入れない。サービスの作業のフォルダが、後で、なくなってしまう。
 *
 * @param host 環境。
 * @throws {CliError} チェックアウトの一番上でないとき、git の worktree のとき。
 */
export async function refuseDisposableCheckout(
  host: ServiceHost,
): Promise<void> {
  const marker = join(host.root, ".git");
  if (await host.files.isDirectory(marker)) return;
  const hint = "残す方のチェックアウトの CLI で、もう一度実行してください。";
  if (await host.files.isFile(marker)) {
    throw failure(
      "このチェックアウトは、git の worktree です。サービスの置き場所にはできません。",
      hint,
    );
  }
  throw failure(
    "このフォルダは、git のチェックアウトの一番上ではありません。",
    hint,
  );
}

/**
 * チェックアウトの Bun を探して、動かせることを確かめる。
 *
 * @param host 環境。
 * @param root チェックアウトの絶対パス。`mise.toml` の Bun を探す場所。
 * @throws {CliError} 見つからないとき、実行できないとき。
 */
export async function bunOf(host: ServiceHost, root: string): Promise<string> {
  const bun = await host.resolveBun(root);
  if (bun === undefined || !isAbsolute(bun)) {
    throw failure(
      "このリポジトリの Bun を見つけられませんでした。",
      "mise が PATH にあることを確認して、リポジトリで mise install を実行してください。",
    );
  }
  if (!(await host.files.isExecutable(bun))) {
    throw failure(
      `Bun を実行できません: ${toOneLine(bun)}`,
      "リポジトリで mise install を実行してください。",
    );
  }
  return bun;
}

// 道具が PATH にあるかを確かめる。足りなければ、何も書かずに断る。足りなくても動くものは、助言にする。
async function checkEnvironmentTools(
  host: ServiceHost,
  path: string,
  say: Say,
): Promise<void> {
  const report = await checkTools(path, host.files.isExecutable);
  if (report.missing.length > 0) {
    throw failure(
      `${report.missing.join("、")} が PATH に見つかりません。`,
      "サーバーは、これらを PATH から探して動かします。インストールした PATH のシェルで、もう一度実行してください。",
    );
  }
  if (report.missingForAgents.length > 0) {
    throw failure(
      `${report.missingForAgents.join("、")} が、エージェントの PATH では見つかりません。`,
      [
        "エージェントには、PATH から、mise の installs の下と、絶対パスでないものを外して渡します。",
        "mise の shims か、installs の外の絶対パスから、見つかるようにしてください。",
      ].join("\n"),
    );
  }
  for (const name of report.warnings) {
    say.note(
      `${name} が PATH にありません。なくても動きますが、一部の機能が働きません。`,
    );
  }
}

// インストールのシェルにあったが、写さなかったものを知らせる。
function reportNotCopied(
  plan: ReturnType<typeof planEnvironment>,
  say: Say,
): void {
  if (plan.notCopiedTokens.length > 0) {
    say.note(
      `${plan.notCopiedTokens.join("、")} は、サービスの定義に写していません。サービスは gh のログインを使います。`,
    );
  }
  if (plan.notCopiedRelative.length > 0) {
    say.note(
      `${plan.notCopiedRelative.join("、")} は絶対パスでないので、写していません。`,
    );
  }
  for (const { name, flag } of plan.notCopiedWithoutFlag) {
    say.note(
      `${name} は、写していません。使うときは、${flag} を付けてください。`,
    );
  }
  if (plan.droppedPathEntries > 0) {
    say.note(
      `PATH から、空の要素と相対パスの要素を、${plan.droppedPathEntries}件除きました。`,
    );
  }
}

// サーバーが起動のときに読む設定のファイルがあれば、知らせる。中身は読まない。
async function findEnvFiles(host: ServiceHost, say: Say): Promise<string[]> {
  const found: string[] = [];
  for (const name of ENV_FILES) {
    if (await host.files.isFile(join(host.root, name))) found.push(name);
  }
  if (found.length > 0) {
    say.note(
      `${found.join("、")} があります。サーバーは、起動のときに読み込みます（中身は、読んでいません）。サービスの定義が示す場所やポートと、違う値を使うことがあります。`,
    );
  }
  return found;
}

/**
 * 入れる前の、読み取りだけの確かめ。ほかのサーバーとポートと、進行中の実行を見て、障りがあれば断る。
 *
 * 何も書かない。DB の鍵は、取らずに調べ(`probeDataLock`)、ポートは、つないですぐに切る(`isPortHeld`)。
 * `install` が書く前に通る。`setup` の `--check` も、入れられるかを伝えるために、同じ確かめを通る。
 *
 * @param say 動いている処理が終わるのを待つ間の、知らせの出力先。
 * @param previous 今、入っている定義。
 * @param state 今の、launchd の状態。
 * @param locations これから使う場所とポート。
 * @param now 実行が進行中でも、止めてよいか。
 * @returns サーバーに頼んだ止め。頼まなかったときは undefined。失敗したら、呼ぶ側が外す。
 * @throws {CliError} ほかのサーバーが DB かポートを使っているとき、動いている実行を止めることになるとき。
 */
export async function refuseInstallBlockers(
  host: ServiceHost,
  say: Say,
  previous: Definition,
  state: ServiceState,
  locations: Locations,
  now: boolean,
): Promise<ServerHold | undefined> {
  // 動いているサービスは、今のポートを使っている。定義が読めなければ、既定のポートとする。
  const own = mayRun(state) ? portOfDefinition(previous) : undefined;
  // サービス自身が持つ鍵として扱うのは、動いているサービスが使っている DB と、これから使う DB が同じときだけである。
  // 別の DB に移すときの、新しい DB を持つプロセスは、サービス自身ではない。
  const runningDatabase = databaseOfDefinition(host, previous);
  await refuseWhileDataHeld(
    host,
    locations.database,
    mayRun(state) && runningDatabase === locations.database ? state : undefined,
  );
  // 動いているサービスが使っているものとするのは、そのサービスが使っているはずのポートだけである。
  // 定義が読めないときの、既定のポートも同じで、ほかのポートは、ほかのプロセスが使っていないかを確かめる。
  if (own === undefined || own !== locations.port) {
    await refuseWhilePortHeld(host, locations.port);
  }
  if (own === undefined) return undefined;
  return await refuseWhileRunInProgress(host, say, own, "入れ直す", now);
}

/** `prepareInstall` の結果。何も書かずに決まる、入れるものの全部。 */
export type InstallPlan = {
  readonly backend: ServiceBackend;
  readonly plan: ReturnType<typeof planEnvironment>;
  /** チェックアウトの `mise.toml` が決める Bun の絶対パス。 */
  readonly bun: string;
  /** 書く定義の本文。 */
  readonly text: string;
};

/**
 * 入れる前の確かめをして、書く定義を決める。何も書かない。
 *
 * チェックアウト、道具、Bun、オプションを確かめる。
 * `install` と、サービスがまだ入っていないときの `setup` が、同じ道を通る。
 *
 * @param deps 環境と、出力の先。助言(足りなくても動く道具)は、`say` に書く。
 * @param flags 場所とポートのオプション。
 * @throws {CliError} 確かめに通らないとき。
 */
export async function prepareInstall(
  deps: ServiceDeps,
  flags: InstallFlags,
): Promise<InstallPlan> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const plan = planEnvironment(host.env, flags);
  await refuseDisposableCheckout(host);
  const bun = await bunOf(host, host.root);
  const entry = join(host.root, SERVER_ENTRY);
  if (!(await host.files.isFile(entry))) {
    throw failure(`サーバーの入口がありません: ${toOneLine(entry)}`);
  }
  await checkEnvironmentTools(host, plan.path, say);
  const definition: ServiceDefinition = {
    programArguments: [bun, SERVER_ENTRY],
    workingDirectory: host.root,
    environment: plan.environment,
  };
  let text: string;
  try {
    text = backend.render(definition);
  } catch {
    throw failure(
      "サービスの定義に書けない文字が、パスに含まれています。",
      "チェックアウトか Bun のパスに、制御文字がないかを確認してください。",
    );
  }
  return { backend, plan, bun, text };
}

/**
 * サービスを入れて、起こす。入っていれば、定義を書き直す。
 *
 * 何かを書く前に、チェックアウト、道具、Bun、ポート、ほかのサーバー、オプションを確かめる。
 * 定義が変わらず、すでに読み込まれていれば、何もしない。
 * 定義が変わるときは、動いている実行があれば、`--now` がなければ断る。
 * 読み込みを外し、消えるのを待ってから、定義を書き、登録し直す。外せなければ、定義は書かない。
 * 付けなかった場所とポートは、入っている定義の値のままにする。
 *
 * @throws {CliError} 確かめに通らないとき、操作に失敗したとき。
 */
export async function installService(
  deps: ServiceDeps,
  options: InstallOptions,
): Promise<InstallResult> {
  const backend = backendOf(deps.host);
  // 定義の本文と Bun のパスは、鍵を取った後に決める。待つ間に終わった `update` の Bun のパスを、戻さないためである。
  return await withServiceLock(deps.host, backend, "install", () =>
    installLocked(deps, options),
  );
}

// 入れ直すときの環境変数。データの置き場(`XDG_DATA_HOME`)だけは、シェルの値でなく、入っている定義の値にする。定義になければ、ないままにする。
// Claude のログインとアクセスキーの場所も、この変数で決まる。シェルの値にすると、DB だけが残り、ログインが移ってしまうため。
function envKeepingDataHome(
  host: ServiceHost,
  previous: Definition,
): ServiceHost["env"] {
  if (previous.kind !== "ok") return host.env;
  const { XDG_DATA_HOME } = previous.installed.environment;
  return { ...host.env, XDG_DATA_HOME };
}

// 付けなかった場所とポートを、入っている定義の値で埋める。定義がないか、読めなければ、そのまま返す。
// `asked` は、付けられたオプションのまま入れ直すときに、定義に書く環境変数。
function flagsKeepingPlaces(
  host: ServiceHost,
  previous: Definition,
  flags: InstallFlags,
  asked: ReturnType<typeof planEnvironment>,
): InstallFlags {
  if (previous.kind !== "ok") return flags;
  return keepPlaces(
    flags,
    locationsOf(
      previous.installed.environment,
      previous.installed.workingDirectory,
      host.home,
    ),
    locationsOf(asked.environment, host.root, host.home),
  );
}

// 入れ直しで移るチェックアウトと、引き継ぐ場所とポートを、1行ずつ伝える。
function reportReinstall(
  { host, say }: ServiceDeps,
  previous: Definition,
  given: InstallFlags,
  kept: InstallFlags,
): void {
  if (
    previous.kind === "ok" &&
    previous.installed.workingDirectory !== host.root
  ) {
    say.line(
      `サービスを、別のチェックアウトに移します: ${toOneLine(say.place(previous.installed.workingDirectory))} → ${toOneLine(say.place(host.root))}`,
    );
  }
  if (kept.database !== given.database || kept.port !== given.port) {
    say.line("指定のない場所とポートは、入っている定義の値のままにします。");
  }
}

// 鍵を持って、入れる。
async function installLocked(
  deps: ServiceDeps,
  options: InstallOptions,
): Promise<InstallResult> {
  const { host, say } = deps;
  const backend = backendOf(host);
  // 前の定義が読めなくても、これから書き直すので、止めない。
  const previous = await readDefinition(host, backend);
  const env = envKeepingDataHome(host, previous);
  const asked = planEnvironment(env, options.flags);
  const flags = flagsKeepingPlaces(host, previous, options.flags, asked);
  const { plan, bun, text } = await prepareInstall(
    { ...deps, host: { ...host, env } },
    flags,
  );
  const locations = locationsOf(plan.environment, host.root, host.home);
  const state = await backend.inspect();
  if (
    options.onlyIfMissing === true &&
    (previous.kind !== "missing" || state.loaded)
  ) {
    return { kind: "kept", previous, state };
  }
  // 写さなかった変数は、引き継ぐ前の指定で決める。引き継いだ値を、シェルの値を使ったものと読み違えさせないため。
  reportNotCopied(asked, say);
  const envFiles = await findEnvFiles(host, say);
  if (previous.kind === "ok" && previous.text === text && state.loaded) {
    say.mark("done", "変更はありません。サービスは、すでに入っています。");
    return { kind: "done", answered: true };
  }
  const hold = await refuseInstallBlockers(
    host,
    say,
    previous,
    state,
    locations,
    options.now,
  );
  const started = { answered: true };
  await releasingOnFailure(hold, async () => {
    reportReinstall(deps, previous, options.flags, flags);
    await guardingRestart(say, async () => {
      if (state.loaded) {
        await stepped(
          say,
          "サービスを止めています",
          "サービスを止めました",
          () =>
            stopByHand(deps, previous, state, async () => {
              await backend.unload();
              await waitUntilUnloaded(host, backend);
            }),
        );
      }
      await host.files.makeDir(dirname(backend.unitPath), 0o755);
      await makeLogDir(host, backend);
      await host.files.writeText(backend.unitPath, text, 0o600);
      await rotateLog(host, backend, say);
      await backend.start();
    });
    // 書く文は、答えを待った後に並べる。端末で、待つ間の行が、文の間に挟まらないようにする。
    const answered = await awaitAnswer(deps, locations.port);
    started.answered = answered;
    say.mark(
      "done",
      state.loaded ? "サービスを入れ直しました" : "サービスを入れました",
    );
    say.line(`  定義: ${toOneLine(say.place(backend.unitPath))}`);
    say.line(`  ログ: ${toOneLine(say.place(backend.logPath))}`);
    say.line(`  チェックアウト: ${toOneLine(say.place(host.root))}`);
    say.line(`  Bun: ${toOneLine(say.place(bun))}`);
    say.line("使う場所:");
    for (const line of placeLines(locations, envFiles, say.place)) {
      say.line(line);
    }
    await reportStarted(deps, backend, answered, "起動しました");
  });
  say.note(
    `${REINSTALL_NOTE.before}${REINSTALL_NOTE.command}${REINSTALL_NOTE.after}`,
  );
  return { kind: "done", answered: started.answered };
}

/** 止める操作が受けるオプション。 */
export type StopOptions = {
  /** 実行が進行中でも、止めてよいか。 */
  readonly now: boolean;
};

/**
 * サービスを外す。ログとデータは、残す。
 *
 * 定義のファイルが読めなくても、ないときも、launchd が読み込んでいれば、外す。
 * 終わった更新の登録と定義(`update.plist`)も、片づける。更新が動いていれば、何も外さずに断る。
 * 更新の記録とログは、データとログなので、残す。
 * 通知のアプリと印(`afktory setup` が作ったもの)も、消す。消せなくても、外すことは、失敗にしない。
 *
 * @throws {CliError} 動いている実行があって `--now` がないとき、更新が動いているとき、操作に失敗したとき。
 */
export async function uninstallService(
  deps: ServiceDeps,
  options: StopOptions,
): Promise<void> {
  const backend = backendOf(deps.host);
  // 更新を登録する操作も、止める。外している間に、更新が登録されないためである。
  await withServiceLock(deps.host, backend, "uninstall", () =>
    withJobLock(deps.host, backend, () => uninstallLocked(deps, options)),
  );
}

const RETIRED_JOB = "終わった更新の登録と定義を、片づけました。";

// 通知のアプリと印を消して、1行伝える。何もなければ、何も言わない。
// 消せなくても、サービスを外すことは、失敗にしない。
async function removeNotifierApp(host: ServiceHost, say: Say): Promise<void> {
  try {
    if (await removeNotifier(host)) say.line("通知のアプリを消しました。");
  } catch (error) {
    say.note(`通知のアプリを消せませんでした: ${toOneLine(String(error))}`);
  }
}

// 鍵を持って、外す。
async function uninstallLocked(
  deps: ServiceDeps,
  options: StopOptions,
): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  // 動いている更新があれば、ここで断る。サービスは、まだ何も変えていない。
  const retired = await retireUpdateJob(host, backend);
  const definition = await readDefinition(host, backend);
  const state = await backend.inspect();
  if (definition.kind === "missing" && !state.loaded) {
    say.mark("idle", "サービスは、入っていません。");
    if (retired) say.line(RETIRED_JOB);
    await removeNotifierApp(host, say);
    return;
  }
  const hold = mayRun(state)
    ? await refuseWhileRunInProgress(
        host,
        say,
        portOfDefinition(definition),
        "外す",
        options.now,
      )
    : undefined;
  await releasingOnFailure(hold, async () => {
    if (state.loaded) {
      await stopByHand(deps, definition, state, () => backend.unload());
    }
    await host.files.remove(backend.unitPath);
  });
  say.mark("done", "サービスを外しました。ログとデータは、残しています。");
  say.line(`  ログ: ${toOneLine(say.place(backend.logPath))}`);
  if (retired) say.line(RETIRED_JOB);
  await removeNotifierApp(host, say);
}

/**
 * 止まっているサービスを、起こす。
 *
 * @throws {CliError} 入っていないとき、ほかのサーバーが動いているとき、操作に失敗したとき。
 */
export async function startService(deps: ServiceDeps): Promise<void> {
  await withServiceLock(deps.host, backendOf(deps.host), "start", () =>
    startLocked(deps),
  );
}

// 鍵を持って、起こす。
async function startLocked(deps: ServiceDeps): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const definition = requireDefinition(await readDefinition(host, backend));
  const state = await backend.inspect();
  if (isRunning(state)) {
    say.mark(
      "done",
      state.pid === undefined
        ? "すでに動いています。"
        : `すでに動いています（pid ${state.pid}）。`,
    );
    return;
  }
  const own = mayRun(state) ? definition.port : undefined;
  await refuseWhileDataHeld(
    host,
    definition.database,
    mayRun(state) ? state : undefined,
  );
  if (own === undefined) await refuseWhilePortHeld(host, definition.port);
  await makeLogDir(host, backend);
  await rotateLog(host, backend, say);
  if (state.loaded) await backend.kick();
  else await backend.start();
  const answered = await awaitAnswer(deps, definition.port);
  await reportStarted(deps, backend, answered, "起動しました");
}

/**
 * サービスを止める。次に `start` するまで、ログインしても止まったままにする。
 *
 * 定義のファイルが読めなくても、ないときも、launchd が読み込んでいれば、止める。
 *
 * @throws {CliError} 入っていないとき、動いている実行があって `--now` がないとき、操作に失敗したとき。
 */
export async function stopService(
  deps: ServiceDeps,
  options: StopOptions,
): Promise<void> {
  await withServiceLock(deps.host, backendOf(deps.host), "stop", () =>
    stopLocked(deps, options),
  );
}

// 鍵を持って、止める。
async function stopLocked(
  deps: ServiceDeps,
  options: StopOptions,
): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const definition = await readDefinition(host, backend);
  const state = await backend.inspect();
  if (definition.kind === "missing" && !state.loaded) {
    throw failure("サービスは、入っていません。", NOT_INSTALLED_HINT);
  }
  const hold = mayRun(state)
    ? await refuseWhileRunInProgress(
        host,
        say,
        portOfDefinition(definition),
        "止める",
        options.now,
      )
    : undefined;
  await releasingOnFailure(hold, () =>
    stepped(say, "サービスを止めています", undefined, () =>
      stopByHand(deps, definition, state, () => backend.stop()),
    ),
  );
  say.mark(
    "done",
    `止めました。${COMMAND_NAME} service start で動かすまで、ログインしても止まったままです。`,
  );
}

/**
 * サービスを、起こし直す。止まっていれば、起こす。
 *
 * 動いているサービスは、外して(launchd が SIGTERM を送り、サーバーが自分で終わる)、消えるのを待ち、登録し直す。
 * `kickstart -k` は使わない。送る合図が文書になく、SIGKILL かもしれない。
 *
 * @throws {CliError} 入っていないとき、動いている実行があって `--now` がないとき、ほかのサーバーが動いているとき、操作に失敗したとき。
 */
export async function restartService(
  deps: ServiceDeps,
  options: StopOptions,
): Promise<void> {
  await withServiceLock(deps.host, backendOf(deps.host), "restart", () =>
    restartLocked(deps, options),
  );
}

// 鍵を持って、起こし直す。
async function restartLocked(
  deps: ServiceDeps,
  options: StopOptions,
): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const definition = requireDefinition(await readDefinition(host, backend));
  const state = await backend.inspect();
  const own = mayRun(state) ? definition.port : undefined;
  await refuseWhileDataHeld(
    host,
    definition.database,
    mayRun(state) ? state : undefined,
  );
  let hold: ServerHold | undefined;
  if (own === undefined) await refuseWhilePortHeld(host, definition.port);
  else {
    hold = await refuseWhileRunInProgress(
      host,
      say,
      own,
      "再起動する",
      options.now,
    );
  }
  await releasingOnFailure(hold, async () => {
    await guardingRestart(say, async () => {
      if (state.loaded) {
        await stepped(
          say,
          "サービスを止めています",
          "サービスを止めました",
          () =>
            stopByHand(deps, definition, state, async () => {
              await backend.unload();
              await waitUntilUnloaded(host, backend);
            }),
        );
      }
      // 古いプロセスが消えてから、ログを退避する。
      await makeLogDir(host, backend);
      await rotateLog(host, backend, say);
      await backend.start();
    });
    const answered = await awaitAnswer(deps, definition.port);
    await reportStarted(deps, backend, answered, "再起動しました");
  });
}

/** `status` が集めた事実。分からない欄は null。 */
export type StatusReport = {
  /** 定義のファイルがあるか。 */
  readonly installed: boolean;
  readonly loaded: boolean | null;
  readonly running: boolean | null;
  readonly pid: number | null;
  readonly runs: number | null;
  readonly lastExit: string | null;
  readonly checkout: string | null;
  readonly bun: string | null;
  readonly locations: Locations | null;
  readonly server: {
    readonly tag: string | null;
    readonly commit: string | null;
  } | null;
  /** 更新の状態。伝えることがなければ null。 */
  readonly update: UpdateStatus | null;
  readonly definition: string;
  readonly log: string;
  /** 更新の job のログ。 */
  readonly updateLog: string;
  /** 気をつけることの文。問題がなければ空。 */
  readonly problems: readonly string[];
};

// 起動に失敗し続けているかもしれないか。止まっているか、2回以上起動して、最後が正常に続いていないとき。
function maybeFailing(state: LoadedState): boolean {
  if (state.running === false) return true;
  return (
    state.runs !== undefined &&
    state.runs >= 2 &&
    state.lastExit !== undefined &&
    state.lastExit !== "(never exited)"
  );
}

// 定義が指す Bun とサーバーの入口が、まだあるかを確かめる。ないものを、挙げる。
async function missingParts(
  host: ServiceHost,
  installed: InstalledService,
): Promise<string[]> {
  const problems: string[] = [];
  const [bun, entry] = installed.programArguments;
  if (bun !== undefined && !(await host.files.isExecutable(bun))) {
    problems.push(
      `Bun が見つかりません: ${toOneLine(bun)}。${COMMAND_NAME} service install をやり直してください。`,
    );
  }
  const entryPath = join(installed.workingDirectory, entry ?? SERVER_ENTRY);
  if (!(await host.files.isFile(entryPath))) {
    problems.push(
      `サーバーの入口が見つかりません: ${toOneLine(entryPath)}。${COMMAND_NAME} service install をやり直してください。`,
    );
  }
  return problems;
}

// DB の鍵についての、気をつけることを集める。
// 止まっていて、最後の終了が「ほかのサーバーがデータを使っていた」なら、今の持ち主を添えて伝える。
// 動いていて、鍵の持ち主が、サービスの pid と違うときは、伝える。
// 鍵のファイルを読めないときは、どの状態でも伝える。サーバーが起動を断る理由になるため。
async function dataProblems(
  host: ServiceHost,
  database: string,
  state: ServiceState | undefined,
  exitedForData: boolean,
): Promise<string[]> {
  if (state?.loaded !== true) return [];
  const lock = await host.databaseLock(database);
  if (lock.kind === "unknown") {
    return [
      exitedForData
        ? `前の起動は、ほかのサーバーがデータベースを使っていたため終了しました。今も使われているかは確認できませんでした。鍵のファイルを読めません: ${toOneLine(lockPathOf(database))}`
        : `データベースの鍵のファイルを読めません: ${toOneLine(lockPathOf(database))}。サーバーが起動しないことがあります。`,
    ];
  }
  if (exitedForData) {
    if (lock.kind === "held") {
      return [
        `ほかのサーバーがデータベースを使っています（${holderText(lock.holder)}）。サービスはそれを見つけて終了しました。そのサーバーを止めると、launchd が起こし直します。`,
      ];
    }
    return [
      "前の起動は、ほかのサーバーがデータベースを使っていたため終了しました。今は使われていません。launchd が起こし直します。",
    ];
  }
  if (state.running !== true || state.pid === undefined) return [];
  if (lock.kind !== "held" || lock.holder === undefined) return [];
  if (lock.holder.pid === state.pid) return [];
  return [
    `データベースを使っているのは、このサービス（pid ${state.pid}）ではなく、別のサーバーです（${holderText(lock.holder)}）。`,
  ];
}

/**
 * サービスの状態を集める。
 *
 * launchd の出力の書式は、文書にない。読めない欄は null にして、失敗にしない。
 * 動いていないのに、ポートにファクトリーのサーバーが答えるときは、別のサーバーがいると伝える。
 * 最後の終了が、ほかのサーバーがデータを使っていた終了コードなら、今の持ち主と一緒に伝える。
 * 動いていても、DB の鍵の持ち主が、サービスの pid と違うときは、伝える。
 * 動いているのは、サービス自身のプロセスが動いているときだけである。
 */
export async function serviceStatus(host: ServiceHost): Promise<StatusReport> {
  const backend = backendOf(host);
  const definition = await readDefinition(host, backend);
  const problems: string[] = [];
  let state: ServiceState | undefined;
  try {
    state = await backend.inspect();
  } catch (error) {
    state = undefined;
    const message = error instanceof CliError ? error.message : String(error);
    problems.push(
      `launchd に問い合わせられませんでした: ${toOneLine(message)}`,
    );
  }
  // 読み込まれていて、動いているかが読めないときは、動いているかどうかを、null にする。
  const running =
    state === undefined ? null : state.loaded ? (state.running ?? null) : false;
  const loaded = state === undefined ? null : state.loaded;
  if (definition.kind === "unreadable") {
    problems.push(`定義のファイルを読めません。${UNREADABLE_HINT}`);
  }
  if (definition.kind === "missing" && state?.loaded === true) {
    problems.push(
      `launchd には読み込まれていますが、定義のファイルがありません。${COMMAND_NAME} service uninstall で外せます。`,
    );
  }
  // 最後の終了が「ほかのサーバーがデータを使っていた」なら、一般の失敗の注意の代わりに、それを伝える。
  const exitedForData =
    definition.kind === "ok" &&
    state?.loaded === true &&
    state.running === false &&
    state.lastExit === String(DATA_LOCKED_EXIT_CODE);
  if (state?.loaded === true && maybeFailing(state) && !exitedForData) {
    problems.push(
      `起動に失敗し続けているかもしれません。${COMMAND_NAME} service logs で理由を確認してください。`,
    );
  }
  let server: StatusReport["server"] = null;
  let update: UpdateStatus | null = null;
  const locations =
    definition.kind === "ok"
      ? locationsOf(
          definition.installed.environment,
          definition.installed.workingDirectory,
          host.home,
        )
      : null;
  if (definition.kind === "ok" && locations !== null) {
    problems.push(...(await missingParts(host, definition.installed)));
    const answer = await host.probeServer(definition.port);
    if (answer.kind === "factory" && running === true) {
      server = { tag: answer.tag ?? null, commit: answer.commit ?? null };
    }
    if (answer.kind === "unknown" && answer.reason === "unauthorized") {
      problems.push(
        `ポート ${definition.port} のサーバーが、アクセスキーを受け付けません。${KEY_MISMATCH_HINT}`,
      );
    }
    if (answer.kind === "factory" && running === false) {
      problems.push(
        `このサービスではない、別のサーバーが、ポート ${definition.port} で動いています。`,
      );
    }
    problems.push(
      ...(await dataProblems(host, definition.database, state, exitedForData)),
    );
    update = await readUpdateStatus(
      host,
      backend.updateJob,
      locations.dataDir,
      server,
    );
    problems.push(
      ...updateProblems(
        update,
        backend.updateJob.logPath,
        definition.installed.workingDirectory,
      ),
    );
  }
  const loadedState = state?.loaded === true ? state : undefined;
  return {
    installed: definition.kind !== "missing",
    loaded,
    running,
    pid: loadedState?.pid ?? null,
    runs: loadedState?.runs ?? null,
    lastExit: loadedState?.lastExit ?? null,
    checkout:
      definition.kind === "ok" ? definition.installed.workingDirectory : null,
    bun:
      definition.kind === "ok"
        ? (definition.installed.programArguments[0] ?? null)
        : null,
    locations,
    server,
    update,
    definition: backend.unitPath,
    log: backend.logPath,
    updateLog: backend.updateJob.logPath,
    problems,
  };
}

/** 読めなかった欄に書く語。 */
export const UNKNOWN = "不明";

export function lastExitText(lastExit: string | null): string {
  if (lastExit === null) return UNKNOWN;
  if (lastExit === "(never exited)") return "まだ終了していません";
  return /^[0-9]+$/.test(lastExit)
    ? `終了コード ${lastExit}`
    : toOneLine(lastExit);
}

function stateText(report: StatusReport): string {
  if (report.running === null) return UNKNOWN;
  if (report.running) {
    return report.pid === null
      ? "動いています"
      : `動いています（pid ${report.pid}）`;
  }
  return report.loaded === true
    ? "止まっています（読み込み済み）"
    : "止まっています";
}

export function serverText(report: StatusReport): string | undefined {
  if (report.server === null) return undefined;
  const { tag, commit } = report.server;
  const short = commit === null ? null : commit.slice(0, 7);
  if (tag === null) return short ?? UNKNOWN;
  return short === null ? tag : `${tag} (${short})`;
}

export function orUnknown(value: string | null): string {
  return value === null ? UNKNOWN : toOneLine(value);
}

// 定義のファイルの有無と、launchd の読み込みの有無を、1つの語にする。
function installedText(report: StatusReport): string {
  if (report.installed) return "入っています";
  return report.loaded === true
    ? "入っていません（ただし、launchd には読み込まれています）"
    : "入っていません";
}

/**
 * 状態を、人が読む行にする。
 *
 * ファイルから読んだ値は、端末の制御に使える文字を除いて出す。
 * 気をつけることは、表の後に、「注意」として並べる。
 *
 * @param report `serviceStatus` の結果。
 */
export function statusLines(report: StatusReport): string[] {
  const rows: [string, string | undefined][] = [
    ["サービス", installedText(report)],
  ];
  if (report.installed || report.loaded === true) {
    rows.push(["定義", toOneLine(report.definition)]);
    rows.push(["状態", stateText(report)]);
    if (report.running === false) {
      rows.push(["最後の終了", lastExitText(report.lastExit)]);
    }
  }
  if (report.installed) {
    rows.push(["チェックアウト", orUnknown(report.checkout)]);
    rows.push(["Bun", orUnknown(report.bun)]);
    rows.push(["データベース", orUnknown(report.locations?.database ?? null)]);
    rows.push([
      "データのフォルダ",
      orUnknown(report.locations?.dataDir ?? null),
    ]);
    rows.push([
      "Claude のログイン",
      orUnknown(report.locations?.login ?? null),
    ]);
    rows.push([
      "ポート",
      report.locations === null ? UNKNOWN : String(report.locations.port),
    ]);
    rows.push(["サーバーのバージョン", serverText(report)]);
    rows.push(["更新", updateRow(report.update)]);
  }
  rows.push(["ログ", toOneLine(report.log)]);
  const table = formatPairs(
    rows.flatMap(([label, value]) =>
      value === undefined ? [] : [[{ text: label }, { text: value }] as const],
    ),
  );
  return [...table, ...report.problems.map((line) => `注意: ${line}`)];
}

/** `logs` のオプション。 */
export type LogsOptions = {
  /** 終わりから、何行出すか。 */
  readonly lines: number;
  /** 出した後も、足された行を出し続けるか。 */
  readonly follow: boolean;
};

/**
 * サーバーのログの終わりを出す。`follow` なら、足された行を、止められるまで出し続ける。
 *
 * ログに、端末の制御に使える文字があっても、そのまま出さない。
 *
 * @throws {CliError} ログのファイルがないとき。
 */
export async function showLogs(
  deps: ServiceDeps,
  options: LogsOptions,
): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const tail = await host.files.tail(backend.logPath, options.lines);
  if (tail === undefined) {
    throw failure(
      `ログがまだありません: ${toOneLine(backend.logPath)}`,
      "サービスが一度も動いていないか、ログのファイルが消えています。",
    );
  }
  say.raw(stripControl(tail.text));
  if (options.follow) {
    await host.files.follow(backend.logPath, tail.end, tail.identity, (text) =>
      say.raw(stripControl(text)),
    );
  }
}
