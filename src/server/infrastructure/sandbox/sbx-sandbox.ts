import type {
  RunSandbox,
  SandboxMount,
  SandboxOutcome,
  SandboxSpec,
} from "@/server/application/ports/run-sandbox";
import {
  createSbxCall,
  type SbxAnswer,
  type SbxOptions,
} from "@/server/infrastructure/sandbox/sbx-call";
import { parseSandboxList } from "@/server/infrastructure/sandbox/sbx-list";

// 作るのを待つ時間の上限(ミリ秒)。初めて作るときだけは、1.5GB ほどのイメージを取る。
const CREATE_TIMEOUT_MS = 600_000;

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
const allowedHosts = (hostPort: number | null) =>
  [
    "**:443",
    "**:80",
    ...(hostPort === null ? [] : [`localhost:${hostPort}`]),
  ].join(",");

// VM は、起きるたびに、自分で `apt-get update` を流す(作った直後は6秒ほど)。その間は、ほかの `apt-get` が失敗する。
const WAIT_FOR_OWN_APT = "while pgrep -x apt-get; do sleep 1; done";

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

const outcomeOf = (answer: SbxAnswer | SandboxOutcome): SandboxOutcome =>
  answer.ok ? { ok: true } : answer;

/**
 * Docker Sandboxes(`sbx`)で、実行を閉じ込める VM を操作する。
 *
 * `sbx` を呼ぶのは、このフォルダの中だけにする。1.0 の前の道具で、形が変わりうるためである。
 * 本物との食い違いは、`bun run contract:sandbox` が見つける。
 *
 * @public
 * @param options `sbx` を呼ぶのに要るもの。
 * @returns VM の ports。
 */
export function createSbxSandbox(options: SbxOptions): RunSandbox {
  const call = createSbxCall(options);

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
  // リポジトリの準備が `apt-get` を使えるよう、VM の `apt-get` が終わるのを待つ。
  // 待てなくても、起きてはいるので、成功を返す。使わないリポジトリには、関わりがないためである。
  async function start(name: string): Promise<SandboxOutcome> {
    const started = outcomeOf(await call(["run", "--detach", "--name", name]));
    if (started.ok) {
      const wait = ["/bin/sh", "-c", WAIT_FOR_OWN_APT];
      await call(["exec", "--no-progress", name, ...wait]);
    }
    return started;
  }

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
          await call(["rm", "--force", spec.name], { untracked: true });
          return outcome;
        }
      }
      return { ok: true };
    },
    start,
    stop: async (name) => outcomeOf(await call(["stop", name])),
    mount: async (name, { path, readOnly }) =>
      outcomeOf(
        await call([
          "mount",
          name,
          `${path}:${path}:${readOnly ? "ro" : "rw"}`,
        ]),
      ),
    remove,
    list,
  };
}
