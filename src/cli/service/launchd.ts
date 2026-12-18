import { join } from "node:path";

import { failure } from "@/cli/errors";
import { excerpt, stripControl } from "@/cli/lib/text";
import type { InstalledService, ServiceBackend } from "@/cli/service/backend";
import {
  isNoDomain,
  isNotLoaded,
  type LaunchctlResult,
  parsePrint,
} from "@/cli/service/launchctl-print";
import { readInstalled, renderPlist, SERVICE_LABEL } from "@/cli/service/plist";

/**
 * `launchctl` を1回動かす関数。
 *
 * @param args `launchctl` の引数。
 * @param timeoutMs 待つ時間の上限(ミリ秒)。超えたら止めて、投げる。
 */
export type LaunchctlRun = (
  args: readonly string[],
  timeoutMs: number,
) => Promise<LaunchctlResult>;

// 問い合わせと登録は、すぐ終わる。
const QUICK_MS = 15_000;
// 止める操作(`bootout`)は、サーバーが終わるのを待つ。launchd は、SIGTERM の後、長くても60秒で SIGKILL を送る。
const STOPPING_MS = 90_000;

// 失敗の文に添える、`launchctl` の出力。端末の制御に使える文字は除く。
function outputOf(result: LaunchctlResult): string {
  const text = stripControl(`${result.stderr}${result.stdout}`).trim();
  return text === "" ? "(no output)" : excerpt(text, 200);
}

/**
 * macOS の launchd で、ユーザーごとのサービス(LaunchAgent)を動かす入口を作る。
 *
 * 操作は、`gui/<uid>` のドメインに、現代の動詞(`bootstrap`、`bootout`、`kickstart`、`enable`、`disable`、`print`)で行う。
 * 古い動詞(`load`、`unload`)は使わない。
 *
 * @param options `run` は `launchctl` を動かす関数。`uid` はこのユーザーの uid。
 *   `home` はホームフォルダの絶対パスで、plist とログの置き場の基準になる。
 */
export function createLaunchdBackend(options: {
  readonly run: LaunchctlRun;
  readonly uid: number;
  readonly home: string;
}): ServiceBackend {
  const domain = `gui/${options.uid}`;
  const target = `${domain}/${SERVICE_LABEL}`;
  const unitPath = join(
    options.home,
    "Library",
    "LaunchAgents",
    `${SERVICE_LABEL}.plist`,
  );
  const logPath = join(
    options.home,
    "Library",
    "Logs",
    "afk-factory",
    "server.log",
  );

  async function launchctl(
    args: readonly string[],
    timeoutMs = QUICK_MS,
  ): Promise<LaunchctlResult> {
    return options.run(args, timeoutMs);
  }

  // 失敗を、利用者に見せる形にする。ドメインがない失敗は、どの操作でも同じ文にする。
  function failed(args: readonly string[], result: LaunchctlResult) {
    if (isNoDomain(result)) {
      return failure(
        `ログインのセッション（${domain}）が見つかりません。`,
        "SSH などでは、サービスを操作できません。Mac にログインした状態の、ターミナルで実行してください。",
      );
    }
    return failure(
      `launchctl ${args.join(" ")} が失敗しました（終了コード ${result.code}）: ${outputOf(result)}`,
    );
  }

  // 成功だけを受ける。失敗は、動詞と終了コードと出力を添えて、投げる。
  async function expectOk(
    args: readonly string[],
    timeoutMs = QUICK_MS,
  ): Promise<void> {
    const result = await launchctl(args, timeoutMs);
    if (result.code === 0) return;
    throw failed(args, result);
  }

  const backend: ServiceBackend = {
    unitPath,
    logPath,
    render: (definition) =>
      renderPlist({ label: SERVICE_LABEL, logPath, ...definition }),
    describe(text): InstalledService | undefined {
      const installed = readInstalled(text);
      if (installed === undefined) return undefined;
      return {
        programArguments: installed.programArguments,
        workingDirectory: installed.workingDirectory,
        environment: installed.environment,
        logPath: installed.logPath,
      };
    },
    async inspect() {
      const result = await launchctl(["print", target]);
      if (isNotLoaded(result)) return { loaded: false };
      if (result.code !== 0) throw failed(["print", target], result);
      const facts = parsePrint(result.stdout);
      return {
        loaded: true,
        running: facts.running,
        pid: facts.pid,
        runs: facts.runs,
        lastExit: facts.lastExit,
      };
    },
    async start() {
      // `stop` が付けた「無効」の印が残っていると、`bootstrap` が断られる。先に外す。
      await expectOk(["enable", target]);
      await expectOk(["bootstrap", domain, unitPath]);
    },
    async stop() {
      await expectOk(["disable", target]);
      await backend.unload();
    },
    async unload() {
      const result = await launchctl(["bootout", target], STOPPING_MS);
      if (result.code === 0 || isNotLoaded(result)) return;
      // 読み込まれていないときの文と終了コードは、版で違う。問い合わせて、本当に消えているかで決める。
      if (!(await backend.inspect()).loaded) return;
      throw failed(["bootout", target], result);
    },
    async kick() {
      await expectOk(["kickstart", target]);
    },
  };
  return backend;
}
