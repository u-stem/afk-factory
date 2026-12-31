import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { SandboxSpec } from "@/server/application/ports/run-sandbox";
import {
  createProcessRegistry,
  type ProcessRegistry,
} from "@/server/infrastructure/process/process-registry";
import { createSbxSandbox } from "@/server/infrastructure/sandbox/sbx-sandbox";

const SPEC: SandboxSpec = {
  name: "afk-1",
  mounts: [
    { path: "/runs/1/worktree", readOnly: false },
    { path: "/repos/1", readOnly: false },
    { path: "/runs/1/ext", readOnly: true },
  ],
  cpus: 6,
  memoryMib: 8192,
  template: null,
  hostPort: 23500,
};

const entryOf = (name: string) =>
  JSON.stringify({
    name,
    status: "running",
    cpus: 6,
    memory_mib: 8192,
    created_at: "2026-12-30T01:05:41Z",
    mounts: ["/runs/1/worktree:/runs/1/worktree"],
  });

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "sbx-sandbox-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 呼ばれた引数を1行ずつ控え、本物と同じく VM を持つ、偽の sbx。
// VM は `boxes` のフォルダのファイルで表す。`script` は、答える前に流す `sh` で、`$2` に操作の名前が入る。
function sandboxWith(
  script = "",
  options: { timeoutMs?: number; registry?: ProcessRegistry } = {},
) {
  const command = join(folder, "sbx");
  mkdirSync(join(folder, "boxes"), { recursive: true });
  writeFileSync(
    command,
    `#!/bin/sh
echo "$*" >> "${folder}/calls"
env > "${folder}/env"
boxes="${folder}/boxes"
if [ "$2" = ls ]; then answer=""; for box in $(ls "$boxes"); do answer="$answer,$(cat "$boxes/$box")"; done; list="[\${answer#,}]"; fi
${script}
case "$2" in
  create) echo '${entryOf("afk-1")}' > "$boxes/afk-1" ;;
  rm) rm "$boxes/$4" ;;
  ls) echo "$list" ;;
esac
`,
  );
  chmodSync(command, 0o755);
  return createSbxSandbox({
    command,
    env: { PATH: "/usr/bin:/bin", HOME: "/home/me", GH_TOKEN: "secret" },
    ...options,
  });
}

function placeBox(name: string): void {
  mkdirSync(join(folder, "boxes"), { recursive: true });
  writeFileSync(join(folder, "boxes", name), entryOf(name));
}

const boxes = () => readdirSync(join(folder, "boxes"));

function calls(): string[] {
  const file = join(folder, "calls");
  return existsSync(file)
    ? readFileSync(file, "utf8").trimEnd().split("\n")
    : [];
}

describe("create", () => {
  test("makes the sandbox, closes its network and keeps it running", async () => {
    await sandboxWith().create(SPEC);

    expect(calls()).toEqual([
      "--no-input ls --json",
      "--no-input create --name afk-1 --cpus 6 --memory 8192m --skills off --no-progress claude /runs/1/worktree /repos/1 /runs/1/ext:ro",
      "--no-input policy deny network --sandbox afk-1 localhost:80,localhost:443,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,169.254.0.0/16,100.64.0.0/10,fc00::/7,fe80::/10",
      "--no-input policy allow network --sandbox afk-1 **:443,**:80,localhost:23500",
      "--no-input run --detach --name afk-1",
      "--no-input exec --no-progress afk-1 /bin/sh -c while pgrep -x apt-get; do sleep 1; done",
    ]);
  });

  test("answers that it is done", async () => {
    expect(await sandboxWith().create(SPEC)).toEqual({ ok: true });
  });

  // 保存したひな形は、取りに行くと、ないと答えられるため。
  test("uses a saved template without pulling it", async () => {
    await sandboxWith().create({ ...SPEC, template: "afktory:1" });

    expect(calls()[1]).toContain("--pull never --template afktory:1 claude");
  });

  test("gives Docker a larger disk than the default", async () => {
    await sandboxWith(
      `[ "$2" = create ] && cp "${folder}/env" "${folder}/made"`,
    ).create(SPEC);

    expect(readFileSync(join(folder, "made"), "utf8")).toContain(
      "DOCKER_SANDBOXES_DOCKER_SIZE=40g",
    );
  });

  test("does not pass the tokens of the server on", async () => {
    await sandboxWith().create(SPEC);

    expect(readFileSync(join(folder, "env"), "utf8")).not.toContain("secret");
  });

  test("tells why sbx refused", async () => {
    const sandbox = sandboxWith(
      `[ "$2" = create ] && { echo "error: no space" >&2; exit 1; }`,
    );

    expect(await sandbox.create(SPEC)).toEqual({
      ok: false,
      reason: "refused",
      output: "error: no space\n",
    });
  });

  test("tells that sbx is not installed", async () => {
    const sandbox = createSbxSandbox({ command: join(folder, "no"), env: {} });

    expect(await sandbox.create(SPEC)).toMatchObject({
      ok: false,
      reason: "not_installed",
    });
  });

  // 今ある VM が分からないまま作ると、失敗したときに、消してよいかを決められないため。
  test("makes nothing when the list cannot be read", async () => {
    await sandboxWith(`[ "$2" = ls ] && list=broken`).create(SPEC);

    expect(calls()).toEqual(["--no-input ls --json"]);
  });

  test("refuses a name that is taken", async () => {
    placeBox("afk-1");

    expect(await sandboxWith().create(SPEC)).toMatchObject({
      ok: false,
      reason: "refused",
    });
  });

  // ほかの実行のファイルとコンテナを、消さないため。
  test("does not touch the sandbox that has the name", async () => {
    placeBox("afk-1");

    await sandboxWith().create(SPEC);

    expect(calls()).toEqual(["--no-input ls --json"]);
  });

  const HALF_MADE = `echo '${entryOf("afk-1")}' > "$boxes/afk-1"`;

  test.each([
    [
      "sbx fails after making it",
      `[ "$2" = create ] && { ${HALF_MADE}; exit 1; }`,
    ],
    [
      "sbx does not finish",
      `[ "$2" = create ] && { ${HALF_MADE}; exec sleep 30; }`,
    ],
    ["its network cannot be closed", `[ "$2" = policy ] && exit 1`],
    ["it does not start", `[ "$2" = run ] && exit 1`],
  ])("leaves no sandbox behind when %s", async (_, script) => {
    await sandboxWith(script, { timeoutMs: 1000 }).create(SPEC);

    expect(boxes()).toEqual([]);
  });

  // サーバーは、止まるときに、動いているコマンドをまとめて止める。
  test("leaves no sandbox behind when the server stops its commands", async () => {
    const registry = createProcessRegistry();
    const sandbox = sandboxWith(
      `[ "$2" = create ] && { ${HALF_MADE}; exec sleep 30; }`,
      { registry },
    );

    const creating = sandbox.create(SPEC);
    while (!existsSync(join(folder, "boxes", "afk-1"))) await Bun.sleep(5);
    registry.stopAll();
    await creating;

    expect(boxes()).toEqual([]);
  });

  test("answers with the first failure, not with the removal", async () => {
    const sandbox = sandboxWith(
      `[ "$2" = policy ] && { echo "bad rule"; exit 1; }; [ "$2" = rm ] && exit 1`,
    );

    expect(await sandbox.create(SPEC)).toEqual({
      ok: false,
      reason: "refused",
      output: "bad rule\n",
    });
  });
});

describe("start and stop", () => {
  test("starts a sandbox so that it stays without a session", async () => {
    await sandboxWith().start("afk-1");

    expect(calls()[0]).toBe("--no-input run --detach --name afk-1");
  });

  // 起きた VM が自分で流す `apt-get` と重なると、リポジトリの準備の `apt-get` が失敗するため。
  test("waits until the sandbox has finished its own apt-get", async () => {
    await sandboxWith().start("afk-1");

    expect(calls().slice(1)).toEqual([
      "--no-input exec --no-progress afk-1 /bin/sh -c while pgrep -x apt-get; do sleep 1; done",
    ]);
  });

  test("counts as started even when the wait fails", async () => {
    const sandbox = sandboxWith(`[ "$2" = exec ] && exit 1`);

    expect(await sandbox.start("afk-1")).toEqual({ ok: true });
  });

  test("stops a sandbox", async () => {
    await sandboxWith().stop("afk-1");

    expect(calls()).toEqual(["--no-input stop afk-1"]);
  });

  test("does not wait forever", async () => {
    const outcome = await sandboxWith("exec sleep 30", {
      timeoutMs: 100,
    }).stop("afk-1");

    expect(outcome).toMatchObject({ ok: false, reason: "timed_out" });
  });

  test("tells that sbx is not installed", async () => {
    const sandbox = createSbxSandbox({
      command: join(folder, "none"),
      env: {},
    });

    expect(await sandbox.stop("afk-1")).toMatchObject({
      ok: false,
      reason: "not_installed",
    });
  });
});

describe("mount", () => {
  test.each([
    [false, "rw"],
    [true, "ro"],
  ])(
    "shows a folder at the same path (read only: %s)",
    async (readOnly, as) => {
      const outcome = await sandboxWith().mount("afk-1", {
        path: "/runs/2",
        readOnly,
      });

      expect([outcome, calls()]).toEqual([
        { ok: true },
        [`--no-input mount afk-1 /runs/2:/runs/2:${as}`],
      ]);
    },
  );
});

describe("remove", () => {
  test("removes a sandbox with everything in it", async () => {
    placeBox("afk-1");

    await sandboxWith().remove("afk-1");

    expect(calls().at(-1)).toBe("--no-input rm --force afk-1");
  });

  // 片付けは、途中で止まった後にもう一度流れるため。
  test("is done when the sandbox is already gone", async () => {
    placeBox("afk-2");

    expect(await sandboxWith().remove("afk-1")).toEqual({ ok: true });
  });

  test("still tries when the list cannot be read", async () => {
    placeBox("afk-1");

    await sandboxWith(`[ "$2" = ls ] && list=broken`).remove("afk-1");

    expect(boxes()).toEqual([]);
  });
});

describe("list", () => {
  test("reads the sandboxes of this Mac", async () => {
    placeBox("afk-1");
    placeBox("mine");

    expect((await sandboxWith().list())?.map(({ name }) => name)).toEqual([
      "afk-1",
      "mine",
    ]);
  });

  test("is undefined when sbx fails", async () => {
    expect(await sandboxWith("exit 1").list()).toBeUndefined();
  });

  test("is undefined when the answer has another shape", async () => {
    expect(
      await sandboxWith(`[ "$2" = ls ] && list=broken`).list(),
    ).toBeUndefined();
  });
});
