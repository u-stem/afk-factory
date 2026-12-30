import { describe, expect, test } from "bun:test";

import { cli } from "@/cli/fakes.test-support";
import { fakeUpdate, short } from "@/cli/service/update.test-support";

async function run(
  argv: readonly string[],
  options: Parameters<typeof fakeUpdate>[0] = {},
) {
  const fake = fakeUpdate(options);
  const result = await cli(["update", ...argv], {}, { service: fake.host });
  return { ...result, fake };
}

describe("afktory update", () => {
  test("shows the versions with --check", async () => {
    const result = await run(["--check"]);

    expect(result.stdout).toContain(`最新のリリース  v1.1.0 (${short(2)})`);
  });

  test("exits with 0 with --check when there is an update", async () => {
    const result = await run(["--check"]);

    expect(result.code).toBe(0);
  });

  test("updates without --check", async () => {
    const result = await run([]);

    expect(result.stdout).toContain(
      `更新しました: v1.0.0 (${short(1)}) → v1.1.0 (${short(2)})`,
    );
  });

  test("exits with 1 when the update fails", async () => {
    const result = await run([], { fetchFails: true });

    expect(result.code).toBe(1);
  });

  test("says why on the standard error when the update fails", async () => {
    const result = await run([], { fetchFails: true });

    expect(result.stderr).toContain(
      "origin から最新のバージョンを取得できませんでした。",
    );
  });

  test("lets --now through to the drain", async () => {
    const result = await run(["--now"], {
      server: {
        kind: "factory",
        running: true,
        inFlight: true,
        tag: "v1.0.0",
        commit: short(1),
      },
    });

    expect(result.code).toBe(0);
  });

  test("refuses a run in progress without --now", async () => {
    const result = await run([], {
      server: {
        kind: "factory",
        running: true,
        inFlight: true,
        tag: "v1.0.0",
        commit: short(1),
      },
    });

    expect(result.code).toBe(1);
  });

  test("refuses an argument", async () => {
    const result = await run(["now"]);

    expect(result.code).toBe(2);
  });

  test("shows help for the command", async () => {
    const result = await run(["--help"]);

    expect(result.stdout).toContain("afktory update");
  });

  test("prints the json report with --check --json", async () => {
    const result = await run(["--check", "--json", "--server-pid", "4242"]);

    expect(JSON.parse(result.stdout)).toMatchObject({
      format: 1,
      update: true,
    });
  });

  test("prints a report that says it is not the service for another pid", async () => {
    const result = await run(["--check", "--json", "--server-pid", "1"]);

    expect(JSON.parse(result.stdout)).toMatchObject({ service: null });
  });

  test("refuses --json without --check", async () => {
    const result = await run(["--json"]);

    expect(result.code).toBe(2);
  });

  test("refuses --server-pid without --json", async () => {
    const result = await run(["--check", "--server-pid", "4242"]);

    expect(result.code).toBe(2);
  });

  test.each(["0", "-1", "abc", "1.5", "12345678901"])(
    "refuses --server-pid %s",
    async (pid) => {
      const result = await run(["--check", "--json", "--server-pid", pid]);

      expect(result.code).toBe(2);
    },
  );

  test("refuses --server-pid without --json or --background", async () => {
    const result = await run(["--server-pid", "4242"]);

    expect(result.stderr).toContain(
      "--server-pid は、--json か --background と一緒に指定してください。",
    );
  });

  test("does not call the server API", async () => {
    const result = await run(["--check"]);

    expect(result.calls).toEqual([]);
  });
});

describe("afktory update --background", () => {
  test("registers the job and tells it", async () => {
    const result = await run(["--background"]);

    expect(result.stdout).toContain("更新を、裏で始めました。");
  });

  test("exits with 0 when the job was registered", async () => {
    const result = await run(["--background"]);

    expect(result.code).toBe(0);
  });

  test("does not update in this process", async () => {
    const result = await run(["--background"]);

    expect(result.fake.world.calls).toEqual([]);
  });

  test("starts the job when the pid is the server of the service", async () => {
    const result = await run(["--background", "--server-pid", "4242"]);

    expect(result.fake.launchd.job.bootstraps).toBe(1);
  });

  test("exits with 1 and starts nothing when the pid is not the server", async () => {
    const result = await run(["--background", "--server-pid", "1"]);

    expect([result.code, result.fake.launchd.job.bootstraps]).toEqual([1, 0]);
  });

  test("always records in the default place", async () => {
    const result = await run(["--background"]);

    expect(result.stdout).toContain(
      "  記録: /Users/example/.local/share/afk-factory/update.json",
    );
  });

  test("refuses --report, which status would not read", async () => {
    const result = await run(["--background", "--report", "/tmp/x/u.json"]);

    expect([result.code, result.stderr]).toEqual([
      2,
      expect.stringContaining("--report は、--background とは使えません。"),
    ]);
  });

  test.each(["--check", "--now"])("cannot go with %s", async (flag) => {
    const result = await run(["--background", flag]);

    expect(result.code).toBe(2);
  });

  test("exits with 1 when an update is already running", async () => {
    const result = await run(["--background"], {
      fakeOptions: { job: { loaded: true, state: "running" } },
    });

    expect(result.code).toBe(1);
  });
});

describe("afktory update --report", () => {
  test("writes the record of the update to the file", async () => {
    const result = await run(["--report", "/tmp/x/u.json"]);

    expect(result.fake.memory.texts.get("/tmp/x/u.json")).toContain(
      '"outcome":"updated"',
    );
  });

  test("refuses a path that is not absolute", async () => {
    const result = await run(["--report", "u.json"]);

    expect(result.stderr).toContain("--report は絶対パスで指定してください");
  });

  test("cannot go with --check", async () => {
    const result = await run(["--check", "--report", "/tmp/x/u.json"]);

    expect(result.code).toBe(2);
  });
});

// 標準出力と標準エラーが端末のときの出力。色は切って、印と字下げを見る。
async function runInTerminal(
  argv: readonly string[],
  options: Parameters<typeof fakeUpdate>[0] = {},
  env: Readonly<Record<string, string>> = {},
) {
  const fake = fakeUpdate(options);
  const result = await cli(
    ["update", ...argv],
    {},
    {
      service: fake.host,
      outIsTty: true,
      errIsTty: true,
      columns: 80,
      env: { NO_COLOR: "1", ...env },
    },
  );
  return { ...result, fake };
}

describe("afktory update in a terminal", () => {
  test("shows the versions as a title and the stages as quiet lines", async () => {
    const result = await runInTerminal([]);

    expect(result.stdout).toBe(
      [
        "  v1.0.0 → v1.1.0",
        "",
        "  ✓ 作業の区切りで止めました",
        "  ✓ ツールと依存をインストールしました",
        "  ✓ 新しいバージョンで起動しました",
        "",
        "  v1.1.0 に更新しました。  0.0秒",
        "",
      ].join("\n"),
    );
  });

  test("keeps the failed stage and shows the way back", async () => {
    const result = await runInTerminal([], { miseFailsOn: [1] });

    expect(result.stdout).toBe(
      [
        "  v1.0.0 → v1.1.0",
        "",
        "  ✓ 作業の区切りで止めました",
        "  ✗ ツールと依存をインストールできませんでした",
        "  ✓ 元のバージョンに戻しました",
        "  ✓ 元のバージョンで起動しました",
        "",
      ].join("\n"),
    );
  });

  test("still tells why it failed on the error output", async () => {
    const result = await runInTerminal([], { miseFailsOn: [1] });

    expect(result.stderr).toContain(
      "✗ 更新に失敗しました: mise install が失敗しました。",
    );
  });

  test("tells that it is up to date with a check mark", async () => {
    const result = await runInTerminal([], { head: 2 });

    expect(result.stdout).toBe("  ✓ 最新です: v1.1.0 (0202020)\n");
  });

  test("shows the table of --check with dim labels and asks for a hand when there is an update", async () => {
    const result = await runInTerminal(["--check"]);

    expect(result.stdout).toBe(
      [
        "  チェックアウト  v1.0.0 (0101010)",
        "  サーバー        v1.0.0 (0101010)",
        "  最新のリリース  v1.1.0 (0202020)",
        "",
        "  ! 更新があります。afktory update で、更新できます。",
        "",
      ].join("\n"),
    );
  });

  test("writes a line when a stage starts and when it ends without motion", async () => {
    const result = await runInTerminal([], {}, { AFK_FACTORY_NO_MOTION: "1" });

    expect(result.stdout).toContain(
      "  › ツールと依存をインストールしています\n  ✓ ツールと依存をインストールしました\n",
    );
  });

  test("keeps the old sentences in a pipe", async () => {
    const result = await run([]);

    expect(result.stdout).toBe(
      [
        "origin から、最新のリリースを取得します…",
        `更新します: v1.0.0 (${short(1)}) → v1.1.0 (${short(2)})`,
        `チェックアウトを進めます: v1.1.0 (${short(2)})`,
        "ツールと依存をインストールします（mise install、bun install）…",
        "サーバーが答えるのを待っています（最長120秒）…",
        `更新しました: v1.0.0 (${short(1)}) → v1.1.0 (${short(2)})`,
        "",
      ].join("\n"),
    );
  });

  test("does not indent the json report", async () => {
    const result = await runInTerminal(["--check", "--json"]);

    expect(result.stdout.startsWith("{")).toBe(true);
  });

  test("does not indent the lines of --background", async () => {
    const result = await runInTerminal(["--background"]);

    expect(result.stdout.startsWith("更新を、裏で始めました。")).toBe(true);
  });
});
