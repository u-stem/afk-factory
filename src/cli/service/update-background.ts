import { join } from "node:path";

import { failure } from "@/cli/errors";
import { toOneLine } from "@/cli/lib/text";
import type { ServiceBackend, UpdateJob } from "@/cli/service/backend";
import { carriedEnvironment, locationsOf } from "@/cli/service/definition";
import type { ServiceHost } from "@/cli/service/host";
import { makeLogDir } from "@/cli/service/log-dir";
import {
  backendOf,
  readDefinition,
  requireDefinition,
  type ServiceDeps,
} from "@/cli/service/service";
import {
  clearFinishedJob,
  inspectJobQuietly,
  jobBusyFailure,
  withJobLock,
} from "@/cli/service/update-job";
import { defaultReportPath } from "@/cli/service/update-record";

/** 更新の job を、スリープさせずに動かす道具。PATH からではなく、絶対パスで動かす。 */
export const CAFFEINATE = "/usr/bin/caffeinate";

// 登録が、すでにある更新と重なったときの、断りの1行目。
const ALREADY_RUNNING = "更新は、すでに動いています。";

/** `startBackgroundUpdate` のオプション。 */
export type BackgroundOptions = {
  /**
   * この pid のプロセスが、サービスのサーバーであるときだけ始める。
   * 違うか、サービスの pid を読めなければ、何も書かずに断る。
   */
  readonly serverPid: number | undefined;
  /** 経過を書く記録のファイルの絶対パス。省くと、サービスのデータのフォルダの `update.json`。 */
  readonly report: string | undefined;
};

// 絶対パスで動かす道具が、実行できるか。できなければ、何も書かずに断る。
async function requireExecutable(
  host: ServiceHost,
  path: string,
  hint: string,
): Promise<void> {
  if (await host.files.isExecutable(path)) return;
  throw failure(`${toOneLine(path)} を実行できません。`, hint);
}

// `serverPid` が、サービスのサーバーか。違うときは、何も変えずに断る。
async function requireServer(
  backend: ServiceBackend,
  serverPid: number,
): Promise<void> {
  const state = await backend.inspect();
  if (state.loaded && state.pid === serverPid) return;
  throw failure(
    `pid ${serverPid} は、サービスのサーバーではありません。`,
    [
      "手で動かしたサーバー（bun dev、bun start）からは、サービスを更新しません。",
      "何も変えていません。",
    ].join("\n"),
  );
}

// 古い記録と、古いログを片づけて、job を登録する。登録できなければ、書いた定義も、消す。
async function register(
  host: ServiceHost,
  job: UpdateJob,
  text: string,
  report: string,
): Promise<void> {
  await host.files.writeText(job.unitPath, text, 0o600);
  try {
    // 前のログは、始める前に移す。job は、同じファイルに、追記せず、新しく書く。
    if ((await host.files.size(job.logPath)) !== undefined) {
      await host.files.rename(job.logPath, `${job.logPath}.1`);
    }
    // 前の記録は、消してから始める。job が最初に書くまで、前の更新の終わりが、今の更新のものに見えないため。
    await host.files.remove(report);
    await job.start();
  } catch (error) {
    await host.files.remove(job.unitPath).catch(() => undefined);
    // 登録が断られたのが、重なった別の登録のためなら、その更新を止めずに、そう伝える。
    const state = await inspectJobQuietly(job);
    if (state.kind === "running" || state.kind === "unknown") {
      throw jobBusyFailure(state, ALREADY_RUNNING, job.logPath);
    }
    throw error;
  }
}

/**
 * 更新を、サーバーとは別の launchd の job として登録して、すぐ返る。
 *
 * 更新そのものは、job が行う。job は、`afkctl update --report <記録>` を、`caffeinate -i` の下で動かす。
 * 別のラベルの job は、サービスを外しても、止まらない。
 * 呼んだ `afkctl` が、更新で止めるサーバーの子であっても、登録が済むまでが、この関数の仕事である。
 * 登録した後は、何も書かず、何も消さない。
 *
 * 何かを書く前に、確かめる。
 * - サービスが入っていること
 * - `serverPid` があれば、それがサービスのサーバーであること
 * - `caffeinate` と、サービスのチェックアウトの `afkctl` を、実行できること
 *
 * 登録は、鍵(`withJobLock`)を持って行う。
 * 動いている更新があれば、断る。終わった更新の登録が残っていれば、外してから登録する。
 * 動いている job を外すことは、決してしない。登録の確かめと登録の間に、重なった登録があっても同じである。
 *
 * job の環境は、サービスの定義が運ぶ PATH、LANG、場所の変数だけである。トークンは、定義にないので、書かない。
 * 定義のファイルは、LaunchAgents ではなく、ログのフォルダに、0600 で書く。次のログインで、勝手に更新が走らないためである。
 *
 * @param deps 環境と、出力の先。
 * @param options サーバーの pid の確かめと、記録のファイル。
 * @throws {CliError} 確かめに通らないとき、更新が動いているとき、登録に失敗したとき。
 */
export async function startBackgroundUpdate(
  deps: ServiceDeps,
  options: BackgroundOptions,
): Promise<void> {
  const { host, say } = deps;
  const backend = backendOf(host);
  const definition = requireDefinition(await readDefinition(host, backend));
  if (options.serverPid !== undefined) {
    await requireServer(backend, options.serverPid);
  }
  const root = definition.installed.workingDirectory;
  const afkctl = join(root, "bin", "afkctl");
  await requireExecutable(
    host,
    CAFFEINATE,
    "更新の job は、スリープさせないために、これを使います。",
  );
  await requireExecutable(
    host,
    afkctl,
    "サービスのチェックアウトが、壊れているか、動かされています。afkctl service install で、書き直してください。",
  );
  const report =
    options.report ??
    defaultReportPath(
      locationsOf(definition.installed.environment, root, host.home).dataDir,
    );
  const { updateJob: job } = backend;
  let text: string;
  try {
    text = job.render({
      programArguments: [
        CAFFEINATE,
        "-i",
        afkctl,
        "update",
        "--report",
        report,
      ],
      workingDirectory: root,
      environment: carriedEnvironment(definition.installed.environment),
    });
  } catch {
    throw failure(
      "更新の job の定義に書けない文字が、パスに含まれています。",
      "チェックアウトか、記録のパスに、制御文字がないかを確かめてください。",
    );
  }
  await makeLogDir(host, backend);
  await withJobLock(host, backend, async () => {
    await clearFinishedJob(host, backend, ALREADY_RUNNING);
    await register(host, job, text, report);
  });
  say.line("更新を、裏で始めました。");
  say.line(`  ログ: ${toOneLine(job.logPath)}`);
  say.line(`  記録: ${toOneLine(report)}`);
  say.line("経過は afkctl service status で見られます。");
}
