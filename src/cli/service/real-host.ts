import { accessKeyReader, withAccessKey } from "@/cli/access-key";
import type { Transport } from "@/cli/client";
import { runAttached } from "@/cli/service/attached-process";
import type { ServiceBackend } from "@/cli/service/backend";
import { resolveBun } from "@/cli/service/bun-path";
import { isProcessAlive, probeDataLock } from "@/cli/service/data-lock";
import { readDocker } from "@/cli/service/docker-probe";
import { createFiles, pause } from "@/cli/service/files";
import type { ServiceFiles, ServiceHost } from "@/cli/service/host";
import { createLaunchctlRunner } from "@/cli/service/launchctl-process";
import { createLaunchdBackend } from "@/cli/service/launchd";
import { OPEN } from "@/cli/service/notifier-app";
import { readPhones } from "@/cli/service/phones-probe";
import { isPortHeld } from "@/cli/service/port-probe";
import { holdServer, releaseServer } from "@/cli/service/server-hold";
import { probeServer } from "@/cli/service/server-probe";
import { runTool } from "@/cli/service/tool-process";
import { OSASCRIPT } from "@/cli/service/update-notify";

/** `createServiceHost` に渡すもの。 */
export type HostOptions = {
  /** `process.platform`。`darwin` のときだけ、launchd の仕組みを持つ。 */
  readonly platform: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** この CLI が属するチェックアウトの絶対パス。 */
  readonly root: string;
  readonly home: string;
  /** このユーザーの uid。持たない環境では undefined。 */
  readonly uid: number | undefined;
  /** 鍵を添えずに送る関数。サーバーへの要求の鍵は、`createServiceHost` が添える。 */
  readonly transport: Transport;
  /** `launchctl` の絶対パス。テストが偽の実行ファイルに替える。 */
  readonly launchctlPath?: string;
  /** 通知を出す `osascript` の絶対パス。既定は `/usr/bin/osascript`。テストが偽の実行ファイルに替える。 */
  readonly osascriptPath?: string;
  /** 通知のアプリを起こす `open` の絶対パス。既定は `/usr/bin/open`。テストが偽の実行ファイルに替える。 */
  readonly openPath?: string;
};

// サービスのサーバーが鍵を置くのは、インストール済みの定義の環境の置き場である。シェルの `XDG_DATA_HOME` は、違いうる。
// 定義がないか読めなければ、シェルの環境を使う。
async function serviceEnvironment(
  files: ServiceFiles,
  backend: ServiceBackend | undefined,
  shell: Readonly<Record<string, string | undefined>>,
): Promise<Readonly<Record<string, string | undefined>>> {
  if (backend === undefined) return shell;
  try {
    const text = await files.readText(backend.unitPath);
    if (text === undefined) return shell;
    return backend.describe(text)?.environment ?? shell;
  } catch {
    return shell;
  }
}

/**
 * サービスのコマンドと `afktory setup` が使う、本物の環境を作る。
 *
 * macOS(`darwin`)でなければ、動かす仕組みを持たない。コマンドは、それを見て、対応していないと伝える。
 * サーバーへの要求には、インストール済みの定義の置き場の鍵を添える。
 */
export function createServiceHost(options: HostOptions): ServiceHost {
  const { uid } = options;
  // 通知の道具だけは、渡されたパスで動かす。呼ぶ側は、いつも既定のパスを渡す。
  const replacements = new Map([
    [OSASCRIPT, options.osascriptPath ?? OSASCRIPT],
    [OPEN, options.openPath ?? OPEN],
  ]);
  const files = createFiles();
  const backend =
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
      : undefined;
  const transport = withAccessKey(options.transport, async (port) => {
    const env = await serviceEnvironment(files, backend, options.env);
    return await accessKeyReader(env, options.home)(port);
  });
  return {
    env: options.env,
    root: options.root,
    home: options.home,
    uid,
    pid: process.pid,
    isProcessAlive: async (pid) => isProcessAlive(pid),
    backend,
    files,
    resolveBun: (root) => resolveBun(root, options.env),
    portHeld: (port) => isPortHeld(port),
    probeServer: (port) => probeServer(port, transport, { isHeld: isPortHeld }),
    holdServer: (port, seconds) => holdServer(port, seconds, transport),
    releaseServer: (port) => releaseServer(port, transport),
    readPhones: (port) => readPhones(port, transport),
    readDocker: (port) => readDocker(port, transport),
    databaseLock: async (databasePath) => probeDataLock(databasePath),
    runTool: (command, toolOptions) =>
      runTool(
        command.map((word, index) =>
          index === 0 ? (replacements.get(word) ?? word) : word,
        ),
        toolOptions,
      ),
    runAttached: (command) => runAttached(command, options.env),
    sleep: pause,
    now: () => Date.now(),
  };
}
