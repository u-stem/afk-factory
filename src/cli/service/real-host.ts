import type { Transport } from "@/cli/client";
import { resolveBun } from "@/cli/service/bun-path";
import { isProcessAlive, probeDataLock } from "@/cli/service/data-lock";
import { createFiles, pause } from "@/cli/service/files";
import type { ServiceHost } from "@/cli/service/host";
import { createLaunchctlRunner } from "@/cli/service/launchctl-process";
import { createLaunchdBackend } from "@/cli/service/launchd";
import { OPEN } from "@/cli/service/notifier-app";
import { isPortHeld } from "@/cli/service/port-probe";
import { holdServer, releaseServer } from "@/cli/service/server-hold";
import { probeServer } from "@/cli/service/server-probe";
import { runTool } from "@/cli/service/tool-process";
import { OSASCRIPT } from "@/cli/service/update-notify";

/** `createServiceHost` に渡すもの。 */
type HostOptions = {
  /** `process.platform`。`darwin` のときだけ、launchd の仕組みを持つ。 */
  readonly platform: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** この `afkctl` が属するチェックアウトの絶対パス。 */
  readonly root: string;
  readonly home: string;
  /** このユーザーの uid。持たない環境では undefined。 */
  readonly uid: number | undefined;
  readonly transport: Transport;
  /** `launchctl` の絶対パス。テストが偽の実行ファイルに替える。 */
  readonly launchctlPath?: string;
  /** 通知を出す `osascript` の絶対パス。既定は `/usr/bin/osascript`。テストが偽の実行ファイルに替える。 */
  readonly osascriptPath?: string;
  /** 通知のアプリを起こす `open` の絶対パス。既定は `/usr/bin/open`。テストが偽の実行ファイルに替える。 */
  readonly openPath?: string;
};

/**
 * サービスのコマンドと `afkctl setup` が使う、本物の環境を作る。
 *
 * macOS(`darwin`)でなければ、動かす仕組みを持たない。コマンドは、それを見て、対応していないと伝える。
 */
export function createServiceHost(options: HostOptions): ServiceHost {
  const { uid } = options;
  // 通知の道具だけは、渡されたパスで動かす。呼ぶ側は、いつも既定のパスを渡す。
  const replacements = new Map([
    [OSASCRIPT, options.osascriptPath ?? OSASCRIPT],
    [OPEN, options.openPath ?? OPEN],
  ]);
  return {
    env: options.env,
    root: options.root,
    home: options.home,
    uid,
    pid: process.pid,
    isProcessAlive: async (pid) => isProcessAlive(pid),
    backend:
      options.platform === "darwin" && uid !== undefined
        ? createLaunchdBackend({
            run: createLaunchctlRunner(
              options.launchctlPath === undefined
                ? {}
                : { path: options.launchctlPath },
            ),
            uid,
            home: options.home,
          })
        : undefined,
    files: createFiles(),
    resolveBun: (root) => resolveBun(root, options.env),
    portHeld: (port) => isPortHeld(port),
    probeServer: (port) =>
      probeServer(port, options.transport, { isHeld: isPortHeld }),
    holdServer: (port, seconds) => holdServer(port, seconds, options.transport),
    releaseServer: (port) => releaseServer(port, options.transport),
    databaseLock: async (databasePath) => probeDataLock(databasePath),
    runTool: (command, toolOptions) =>
      runTool(
        command.map((word, index) =>
          index === 0 ? (replacements.get(word) ?? word) : word,
        ),
        toolOptions,
      ),
    sleep: pause,
    now: () => Date.now(),
  };
}
