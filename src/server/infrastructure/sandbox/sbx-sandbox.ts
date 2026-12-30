import { tmpdir } from "node:os";

import type {
  RunSandbox,
  SandboxMount,
  SandboxOutcome,
  SandboxSpec,
} from "@/server/application/ports/run-sandbox";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";
import { parseSandboxList } from "@/server/infrastructure/sandbox/sbx-list";

// 1つのコマンドを待つ時間の上限(ミリ秒)。どれも数秒で終わるが、初めて作るときだけは、1.5GB ほどのイメージを取る。
const TIMEOUT_MS = 60_000;
const CREATE_TIMEOUT_MS = 600_000;

// 結果に残す出力の長さ(文字数)。理由は終わりに出るので、末尾を残す。
const OUTPUT_LIMIT = 2000;

// VM の中の Docker のディスク。既定の 10GB は、Supabase の一式のイメージだけで、9割が埋まった。
// 使った分だけ Mac のディスクを使うので、大きめにする。
const DISK_ENV = { DOCKER_SANDBOXES_DOCKER_SIZE: "40g" };

// 家のネットワークと、同じ回線の機器。断る決まりは、許す決まりより強い。
const PRIVATE_NETWORKS = [
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "169.254.0.0/16",
].join(",");

// Web はすべて許す。ポートを付けずに `**` と書くと、この Mac のすべてのポートにも届く。
const allowedHosts = (hostPort: number) =>
  ["**:443", "**:80", `localhost:${hostPort}`].join(",");

const mountArg = ({ path, readOnly }: SandboxMount) =>
  readOnly ? `${path}:ro` : path;

// 共有の skill は、利用者がほかの用途で置いたものなので、見せない。
function createArgs(spec: SandboxSpec): string[] {
  return [
    "create",
    "--name",
    spec.name,
    "--cpus",
    String(spec.cpus),
    "--memory",
    `${spec.memoryMib}m`,
    "--skills",
    "off",
    "--no-progress",
    ...(spec.template === null
      ? []
      : ["--pull", "never", "--template", spec.template]),
    "claude",
    ...spec.mounts.map(mountArg),
  ];
}

type Answer =
  | { readonly ok: true; readonly stdout: string }
  | Extract<SandboxOutcome, { readonly ok: false }>;

const outcomeOf = (answer: Answer): SandboxOutcome =>
  answer.ok ? { ok: true } : answer;

/**
 * Docker Sandboxes(`sbx`)で、実行を閉じ込める VM を操作する。
 *
 * `sbx` を呼ぶのは、ここと、流すコマンドを包む `sandboxExecArgv` だけにする。1.0 の前の道具で、形が変わりうるためである。
 * 本物との食い違いは、`bun run contract:sandbox` が見つける。
 *
 * @public
 * @param options `command` は `sbx` のパスか名前。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを子に写す。
 *   `registry` があれば、動いている `sbx` を登録し、`stopAll` で止められるようにする。
 *   `timeoutMs` は、1つのコマンドを待つ時間の上限(ミリ秒)。テストが縮める。
 * @returns VM の ports。
 */
export function createSbxSandbox(options: {
  readonly command: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly registry?: ProcessRegistry | undefined;
  readonly timeoutMs?: number;
}): RunSandbox {
  // 作業フォルダは、一時フォルダにする。サーバーを起動したフォルダの設定(`sbx.yaml`)を読ませないため。
  async function call(
    args: readonly string[],
    limitMs = TIMEOUT_MS,
  ): Promise<Answer> {
    const timeoutMs = options.timeoutMs ?? limitMs;
    const result = await runCommandResult(
      [options.command, "--no-input", ...args],
      {
        cwd: tmpdir(),
        env: childEnv(options.env, DISK_ENV),
        timeoutMs,
        registry: options.registry,
      },
    );
    if (result === "not_started") {
      return { ok: false, reason: "not_installed", output: "" };
    }
    if (result === "stopped") {
      const output = `sbx ${args[0]} did not finish within ${timeoutMs} ms`;
      return { ok: false, reason: "timed_out", output };
    }
    if (result.exitCode === 0) return { ok: true, stdout: result.stdout };
    const output = `${result.stdout}${result.stderr}`.slice(-OUTPUT_LIMIT);
    return { ok: false, reason: "refused", output };
  }

  async function list() {
    const answer = await call(["ls", "--json"]);
    return answer.ok ? parseSandboxList(answer.stdout) : undefined;
  }

  // `--detach` で動かさないと、最後のコマンドが終わって30秒で、中のコンテナごと止まる。
  const start = async (name: string) =>
    outcomeOf(await call(["run", "--detach", "--name", name]));

  async function remove(name: string): Promise<SandboxOutcome> {
    const sandboxes = await list();
    if (sandboxes?.every((sandbox) => sandbox.name !== name) === true) {
      return { ok: true };
    }
    return outcomeOf(await call(["rm", "--force", name]));
  }

  return {
    async create(spec) {
      const made = await call(createArgs(spec), CREATE_TIMEOUT_MS);
      if (!made.ok) {
        // 断られたときは、同じ名前の別の VM かもしれないので、触れない。
        if (made.reason === "timed_out") await remove(spec.name);
        return made;
      }
      // 中で何かを動かす前に、通信を閉じる。
      const policy = (kind: "allow" | "deny", hosts: string) =>
        call(["policy", kind, "network", "--sandbox", spec.name, hosts]);
      const steps = [
        async () => outcomeOf(await policy("deny", PRIVATE_NETWORKS)),
        async () =>
          outcomeOf(await policy("allow", allowedHosts(spec.hostPort))),
        () => start(spec.name),
      ];
      for (const step of steps) {
        const outcome = await step();
        if (!outcome.ok) {
          await remove(spec.name);
          return outcome;
        }
      }
      return { ok: true };
    },
    start,
    stop: async (name) => outcomeOf(await call(["stop", name])),
    remove,
    list,
  };
}
