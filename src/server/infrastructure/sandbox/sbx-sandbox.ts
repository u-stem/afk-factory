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

// この Mac と、家のネットワークと、Tailscale でつながる機器。断る決まりは、許す決まりより強い。
// 範囲で断った先は、そこを指す名前を使っても届かない。
// `127.0.0.0/8` は断れない。断ると、名指しで許した `localhost:<ポート>` まで届かなくなる。範囲にポートは付けられない。
// そのため、`127.0.0.1` を指す外の名前を使うと、この Mac の 80 と 443 には届く。どれも sbx 0.57.0 で確かめた。
const CLOSED_HOSTS = [
  "localhost:80",
  "localhost:443",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "169.254.0.0/16",
  "100.64.0.0/10",
  "fc00::/7",
  "fe80::/10",
].join(",");

// Web はすべて許す。ポートを付けずに `**` と書くと、上で断る先のほかに、Web でない通信も通る。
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

const outcomeOf = (answer: Answer | SandboxOutcome): SandboxOutcome =>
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
  // `outlivesServer` が真なら、`registry` に登録しない。サーバーが止まるときも、終わりまで動く。
  async function call(
    args: readonly string[],
    how: { readonly limitMs?: number; readonly outlivesServer?: boolean } = {},
  ): Promise<Answer> {
    const timeoutMs = options.timeoutMs ?? how.limitMs ?? TIMEOUT_MS;
    const result = await runCommandResult(
      [options.command, "--no-input", ...args],
      {
        cwd: tmpdir(),
        env: childEnv(options.env, DISK_ENV),
        timeoutMs,
        registry: how.outlivesServer === true ? undefined : options.registry,
      },
    );
    if (result === "not_started") {
      return { ok: false, reason: "not_installed", output: "" };
    }
    if (result === "stopped") {
      const output = `sbx ${args[0]} was stopped, or did not finish within ${timeoutMs} ms`;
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

  // 作ってよいか。同じ名前の VM がなく、一覧を読めたときだけ、作ってよい。
  async function checkFree(name: string): Promise<SandboxOutcome> {
    const answer = await call(["ls", "--json"]);
    if (!answer.ok) return answer;
    const sandboxes = parseSandboxList(answer.stdout);
    if (sandboxes === undefined) {
      const output = "the list of sandboxes could not be read";
      return { ok: false, reason: "refused", output };
    }
    if (sandboxes.some((sandbox) => sandbox.name === name)) {
      const output = `the sandbox ${name} already exists`;
      return { ok: false, reason: "refused", output };
    }
    return { ok: true };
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
      const free = await checkFree(spec.name);
      if (!free.ok) return free;
      const policy = (kind: "allow" | "deny", hosts: string) =>
        call(["policy", kind, "network", "--sandbox", spec.name, hosts]);
      // 中で何かを動かす前に、通信を閉じる。
      const steps = [
        () => call(createArgs(spec), { limitMs: CREATE_TIMEOUT_MS }),
        () => policy("deny", CLOSED_HOSTS),
        () => policy("allow", allowedHosts(spec.hostPort)),
        () => start(spec.name),
      ];
      for (const step of steps) {
        const outcome = outcomeOf(await step());
        if (!outcome.ok) {
          // なかった名前なので、残っているのは、作りかけのものだけである。
          // まだできていなければ、断られるだけである。
          await call(["rm", "--force", spec.name], { outlivesServer: true });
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
