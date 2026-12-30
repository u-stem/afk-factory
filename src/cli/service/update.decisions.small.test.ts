import { describe, expect, test } from "bun:test";

import { refusalOf } from "@/cli/service/rejection.test-support";
import { TARGET } from "@/cli/service/service.test-support";
import { runUpdate, sha, short } from "@/cli/service/update.test-support";

// 更新の先の選び方と、確かめるだけの出力、止める前の断りの確かめ。

const BOOTOUT = `bootout ${TARGET}`;

const SHELL_ENV = {
  PATH: "/Users/example/bin:/usr/bin:/bin",
  HOME: "/Users/example",
  USER: "example",
};

describe("choosing the release to update to", () => {
  test("fetches main and the tags over https with the login of gh", async () => {
    const run = runUpdate({}, { check: true });
    await run.result;

    expect(
      run.world.calls.find((call) => call.includes(" fetch --tags ")),
    ).toBe(
      "/Users/example/bin/git -C /Users/example/afk-factory -c credential.helper= -c credential.helper=!/Users/example/bin/gh auth git-credential -c url.https://github.com/example-owner/example-repo.git.insteadOf=https://github.com/example-owner/example-repo.git -c core.askPass= -c gc.auto=0 -c maintenance.auto=false -c core.filesRefLockTimeout=5000 fetch --tags https://github.com/example-owner/example-repo.git +refs/heads/main:refs/remotes/origin/main",
    );
  });

  test("shows the command to run by hand when the fetch fails", async () => {
    const run = runUpdate({ fetchFails: true });

    expect((await refusalOf(run.result)).hint).toContain(
      "  git -C /Users/example/afk-factory -c credential.helper= -c 'credential.helper=!/Users/example/bin/gh auth git-credential' -c url.https://github.com/example-owner/example-repo.git.insteadOf=https://github.com/example-owner/example-repo.git -c core.askPass= -c gc.auto=0 -c maintenance.auto=false -c core.filesRefLockTimeout=5000 fetch --tags https://github.com/example-owner/example-repo.git +refs/heads/main:refs/remotes/origin/main",
    );
  });

  test("tells to check the login of gh when the fetch fails", async () => {
    const run = runUpdate({ fetchFails: true });

    expect((await refusalOf(run.result)).hint).toContain(
      "ネットワークと gh のログインを確認してください。",
    );
  });

  test("says that the checkout and the service are unchanged when the fetch fails", async () => {
    const run = runUpdate({ fetchFails: true });

    expect((await refusalOf(run.result)).hint).toContain(
      "チェックアウトとサービスは、変えていません。",
    );
  });

  test("skips a check that another app reported", async () => {
    const run = runUpdate({ checkApp: "some-other-app" }, { check: true });
    await run.result;

    expect(run.notes).toEqual([
      "v1.1.0 は飛ばしました: check の結果がありません",
    ]);
  });

  test("skips a check that no app reported", async () => {
    const run = runUpdate({ checkApp: null }, { check: true });
    await run.result;

    expect(run.notes).toEqual([
      "v1.1.0 は飛ばしました: check の結果がありません",
    ]);
  });

  test("refuses when the fetch fails", async () => {
    const run = runUpdate({ fetchFails: true });

    expect((await refusalOf(run.result)).message).toBe(
      "origin から最新のバージョンを取得できませんでした。",
    );
  });

  test("changes nothing when the fetch fails", async () => {
    const run = runUpdate({ fetchFails: true });
    await refusalOf(run.result);

    expect(run.launchd.calls.some((call) => call.startsWith("bootout"))).toBe(
      false,
    );
  });

  test("picks the highest release tag", async () => {
    const run = runUpdate(
      {
        tags: { "v1.0.0": 1, "v1.1.0": 2, "v1.2.0": 3 },
        checks: { 2: "success", 3: "success" },
      },
      { check: true },
    );
    await run.result;

    expect(run.out.join("\n")).toContain(`v1.2.0 (${short(3)})`);
  });

  test("compares the tags by number, not by text", async () => {
    const run = runUpdate(
      {
        tags: { "v1.0.0": 1, "v1.9.0": 2, "v1.10.0": 3 },
        checks: { 2: "success", 3: "success" },
      },
      { check: true },
    );
    await run.result;

    expect(run.out.join("\n")).toContain(`v1.10.0 (${short(3)})`);
  });

  test("skips a tag whose check did not succeed", async () => {
    const run = runUpdate(
      {
        tags: { "v1.0.0": 1, "v1.1.0": 2, "v1.2.0": 3 },
        checks: { 2: "success", 3: "failure" },
      },
      { check: true },
    );
    await run.result;

    expect(run.out.join("\n")).toContain(`v1.1.0 (${short(2)})`);
  });

  test("says why it skipped the tag", async () => {
    const run = runUpdate(
      {
        tags: { "v1.0.0": 1, "v1.1.0": 2, "v1.2.0": 3 },
        checks: { 2: "success", 3: "failure" },
      },
      { check: true },
    );
    await run.result;

    expect(run.notes).toEqual([
      "v1.2.0 は飛ばしました: check が成功していません（failure）",
    ]);
  });

  test("skips a tag whose check has not finished", async () => {
    const run = runUpdate(
      {
        tags: { "v1.0.0": 1, "v1.1.0": 2, "v1.2.0": 3 },
        checks: { 2: "success", 3: null },
      },
      { check: true },
    );
    await run.result;

    expect(run.notes).toEqual([
      "v1.2.0 は飛ばしました: check が終わっていません",
    ]);
  });

  test("skips a tag that has no result of the check", async () => {
    const run = runUpdate(
      {
        tags: { "v1.0.0": 1, "v1.1.0": 2, "v1.2.0": 3 },
        checks: { 2: "success" },
      },
      { check: true },
    );
    await run.result;

    expect(run.notes).toEqual([
      "v1.2.0 は飛ばしました: check の結果がありません",
    ]);
  });

  test("skips a tag whose commit it cannot read", async () => {
    const run = runUpdate(
      {
        tags: { "v1.0.0": 1, "v1.1.0": 2, "v1.2.0": 3 },
        unreadableTags: ["v1.2.0"],
      },
      { check: true },
    );
    await run.result;

    expect(run.notes).toEqual([
      "v1.2.0 は飛ばしました: 指すコミットを読めません",
    ]);
  });

  test("skips a tag that origin main does not contain", async () => {
    const run = runUpdate(
      {
        tags: { "v1.0.0": 1, "v1.1.0": 2, "v9.0.0": 50 },
        checks: { 2: "success" },
      },
      { check: true },
    );
    await run.result;

    expect(run.notes).toEqual([
      "v9.0.0 は飛ばしました: origin の main に含まれていません",
    ]);
  });

  test("does not ask GitHub about a tag that origin main does not contain", async () => {
    const run = runUpdate(
      { tags: { "v1.0.0": 1, "v1.1.0": 2, "v9.0.0": 50 } },
      { check: true },
    );
    await run.result;

    expect(
      run.world.calls.filter((call) =>
        call.startsWith("/Users/example/bin/gh "),
      ),
    ).toHaveLength(1);
  });

  test("ignores a tag that is not a release tag", async () => {
    const run = runUpdate(
      { tags: { "v1.0.0": 1, "v1.1.0": 2, nightly: 3, v2: 3 } },
      { check: true },
    );
    await run.result;

    expect(run.out.join("\n")).toContain(`v1.1.0 (${short(2)})`);
  });

  test("asks GitHub for the check runs of the commit", async () => {
    const run = runUpdate({}, { check: true });
    await run.result;

    expect(
      run.world.calls.find((call) => call.startsWith("/Users/example/bin/gh ")),
    ).toBe(
      `/Users/example/bin/gh api --hostname github.com repos/example-owner/example-repo/commits/${"02".repeat(20)}/check-runs?filter=latest&per_page=100 --jq [.check_runs[] | {name: .name, conclusion: .conclusion, app: .app.slug}]`,
    );
  });

  test.each([
    ["an ssh address", "git@github.com:example-owner/example-repo.git"],
    ["an ssh url", "ssh://git@github.com/example-owner/example-repo.git"],
    ["an https url", "https://github.com/example-owner/example-repo.git"],
    [
      "an https url without .git",
      "https://github.com/example-owner/example-repo",
    ],
  ])("reads the repository from %s", async (_name, origin) => {
    const run = runUpdate({ origin }, { check: true });
    await run.result;

    expect(
      run.world.calls.find((call) => call.startsWith("/Users/example/bin/gh ")),
    ).toContain("repos/example-owner/example-repo/commits/");
  });

  test("refuses an origin that is not on github.com", async () => {
    const run = runUpdate({ origin: "git@example.com:a/b.git" });

    expect((await refusalOf(run.result)).message).toBe(
      "origin が、github.com のリポジトリではありません。",
    );
  });

  test("refuses, and does not skip, when gh fails", async () => {
    const run = runUpdate({ gh: "fails" });

    expect((await refusalOf(run.result)).message).toBe(
      "リリースの CI の結果を GitHub から確認できませんでした。",
    );
  });

  test("points at gh auth status when gh fails", async () => {
    const run = runUpdate({ gh: "fails" });

    expect((await refusalOf(run.result)).hint).toContain("gh auth status");
  });

  test("refuses when the answer of gh is not json", async () => {
    const run = runUpdate({ gh: "garbled" });

    expect((await refusalOf(run.result)).message).toBe(
      "リリースの CI の結果を GitHub から確認できませんでした。",
    );
  });

  test("refuses when the answer of gh has another shape", async () => {
    const run = runUpdate({ gh: "unlisted" });

    expect((await refusalOf(run.result)).message).toBe(
      "リリースの CI の結果を GitHub から確認できませんでした。",
    );
  });

  test("refuses when there is no release tag", async () => {
    const run = runUpdate({ tags: {} });

    expect((await refusalOf(run.result)).message).toBe(
      "リリースのタグが見つかりません。",
    );
  });

  test.each(["git", "gh"])(
    "refuses when %s is not on the PATH",
    async (tool) => {
      const run = runUpdate({ missingTools: [tool] });

      expect((await refusalOf(run.result)).message).toBe(
        `${tool} が PATH に見つかりません。`,
      );
    },
  );

  test("passes the shell user and a PATH to git, and turns the prompt off", async () => {
    const run = runUpdate({}, { check: true });
    await run.result;

    expect(run.world.toolCalls[0]?.env).toEqual({
      ...SHELL_ENV,
      GIT_TERMINAL_PROMPT: "0",
      GIT_OPTIONAL_LOCKS: "0",
      GIT_ASKPASS: "",
      SSH_ASKPASS: "",
      LC_ALL: "C",
    });
  });

  test("passes the whole environment of the shell to gh, with its own settings", async () => {
    const run = runUpdate(
      { fakeOptions: { env: { ...SHELL_ENV, GH_TOKEN: "token" } } },
      { check: true },
    );
    await run.result;

    expect(
      run.world.toolCalls.find((call) => call.command[0]?.endsWith("/gh"))?.env,
    ).toEqual({
      ...SHELL_ENV,
      GH_TOKEN: "token",
      GH_PROMPT_DISABLED: "1",
      NO_COLOR: "1",
    });
  });

  test.each(["GIT_ASKPASS", "SSH_ASKPASS"])(
    "does not let %s of the shell open a prompt",
    async (name) => {
      const run = runUpdate(
        { fakeOptions: { env: { ...SHELL_ENV, [name]: "/shell/askpass" } } },
        { check: true },
      );
      await run.result;

      expect(run.world.toolCalls[0]?.env[name]).toBe("");
    },
  );

  test("keeps GIT_DIR of the shell away from git", async () => {
    const run = runUpdate(
      { fakeOptions: { env: { ...SHELL_ENV, GIT_DIR: "/elsewhere" } } },
      { check: true },
    );
    await run.result;

    expect(run.world.toolCalls[0]?.env["GIT_DIR"]).toBeUndefined();
  });

  test("lets the settings of update win over the shell", async () => {
    const run = runUpdate(
      { fakeOptions: { env: { ...SHELL_ENV, GIT_TERMINAL_PROMPT: "1" } } },
      { check: true },
    );
    await run.result;

    expect(run.world.toolCalls[0]?.env["GIT_TERMINAL_PROMPT"]).toBe("0");
  });

  test("refuses when there is no PATH at all", async () => {
    const run = runUpdate({ fakeOptions: { env: { HOME: "/Users/example" } } });

    expect((await refusalOf(run.result)).message).toBe(
      "git が PATH に見つかりません。",
    );
  });

  test("refuses when the service is not installed", async () => {
    const run = runUpdate({ notInstalled: true });

    expect((await refusalOf(run.result)).message).toBe(
      "サービスは、入っていません。",
    );
  });

  test("refuses on a system without the service", async () => {
    const run = runUpdate({ fakeOptions: { supported: false } });

    expect((await refusalOf(run.result)).message).toBe(
      "サービスのコマンドは、今のところ macOS だけに対応しています。",
    );
  });

  test("refuses as root", async () => {
    const run = runUpdate({ fakeOptions: { uid: 0 } });

    expect((await refusalOf(run.result)).message).toBe(
      "root では、サービスのコマンドを使えません。",
    );
  });
});

describe("afktory update --check", () => {
  test("shows the checkout, the server and the newest release", async () => {
    const run = runUpdate({}, { check: true });
    await run.result;

    expect(run.out).toEqual([
      "origin から、最新のリリースを取得します…",
      `チェックアウト  v1.0.0 (${short(1)})`,
      `サーバー        v1.0.0 (${short(1)})`,
      `最新のリリース  v1.1.0 (${short(2)})`,
      "更新があります。afktory update で、更新できます。",
    ]);
  });

  test("says that the server is not running", async () => {
    const run = runUpdate({ server: { kind: "none" } }, { check: true });
    await run.result;

    expect(run.out).toContain("サーバー        動いていません");
  });

  test("says that it cannot read the answer of the server", async () => {
    const run = runUpdate(
      { server: { kind: "unknown", reason: "timeout" } },
      { check: true },
    );
    await run.result;

    expect(run.out).toContain("サーバー        答えを読めません");
  });

  test("says that an old server does not tell its version", async () => {
    const run = runUpdate(
      {
        server: {
          kind: "factory",
          running: false,
          inFlight: false,
          tag: undefined,
          commit: undefined,
        },
      },
      { check: true },
    );
    await run.result;

    expect(run.out).toContain("サーバー        バージョンを返しません");
  });

  test("shows only the tag when the server does not tell its commit", async () => {
    const run = runUpdate(
      {
        server: {
          kind: "factory",
          running: false,
          inFlight: false,
          tag: "v1.0.0",
          commit: undefined,
        },
      },
      { check: true },
    );
    await run.result;

    expect(run.out).toContain("サーバー        v1.0.0");
  });

  test("shows no newest release when there is none", async () => {
    const run = runUpdate({ tags: {} }, { check: true });
    await refusalOf(run.result);

    expect(run.out).toContain("最新のリリース  なし");
  });

  test("shows the short commit of a checkout without a tag", async () => {
    const run = runUpdate({ head: 99 }, { check: true });
    await run.result;

    expect(run.out).toContain(`チェックアウト  ${short(99)}`);
  });

  test("never stops the service", async () => {
    const run = runUpdate({}, { check: true });
    await run.result;

    expect(run.launchd.calls.some((call) => call.startsWith("bootout"))).toBe(
      false,
    );
  });

  test("never asks the server to hold new work", async () => {
    const run = runUpdate({}, { check: true });
    await run.result;

    expect(run.holdRequests).toEqual([]);
  });

  test("never moves the checkout", async () => {
    const run = runUpdate({}, { check: true });
    await run.result;

    expect(run.world.state.head).toBe(sha(1));
  });

  test("says that it is up to date when the checkout is at the newest release", async () => {
    const run = runUpdate({ head: 2 }, { check: true });
    await run.result;

    expect(run.out.at(-1)).toBe(`最新です: v1.1.0 (${short(2)})`);
  });

  test("says that the checkout is ahead of the newest release", async () => {
    const run = runUpdate({ head: 3, history: [1, 2, 3, 4] }, { check: true });
    await run.result;

    expect(run.out.at(-1)).toBe(
      "チェックアウトは、最新のリリース v1.1.0 より先に進んでいます。",
    );
  });
});

describe("afktory update when there is nothing to update to", () => {
  test("says that it is up to date", async () => {
    const run = runUpdate({ head: 2 });
    await run.result;

    expect(run.out.at(-1)).toBe(`最新です: v1.1.0 (${short(2)})`);
  });

  test("does not stop the service", async () => {
    const run = runUpdate({ head: 2 });
    await run.result;

    expect(run.launchd.calls.some((call) => call.startsWith("bootout"))).toBe(
      false,
    );
  });

  test("suggests a restart when the server still runs an older version", async () => {
    const run = runUpdate({
      head: 2,
      server: {
        kind: "factory",
        running: false,
        inFlight: false,
        tag: "v1.0.0",
        commit: short(1),
      },
    });
    await run.result;

    expect(run.out.slice(-2)).toEqual([
      "サーバーは、まだ古いバージョン（v1.0.0 (0101010)）で動いています。",
      "afktory service restart で、起こし直してください。",
    ]);
  });

  test("does not suggest a restart when the server reports the same commit", async () => {
    const run = runUpdate({ head: 2 });
    await run.result;

    expect(run.out.join("\n")).not.toContain("起こし直してください");
  });
});

describe("what stops an update before anything changes", () => {
  test.each([
    [
      "the work tree is dirty",
      { dirty: true },
      "チェックアウトに、コミットしていない変更があります。",
    ],
    [
      "the checkout has commits that the release lacks",
      { head: 99 },
      "チェックアウトに、更新先に含まれないコミットがあります。",
    ],
    [
      "mise is missing",
      { withoutMise: true },
      "mise が PATH に見つかりません。",
    ],
    [
      "the folder of the backups cannot be read",
      { listFails: "before" as const },
      "DB の退避のフォルダを読めませんでした。",
    ],
  ])("refuses when %s", async (_name, options, message) => {
    const run = runUpdate(options);

    expect((await refusalOf(run.result)).message).toBe(message);
  });

  test.each([
    ["the work tree is dirty", { dirty: true }],
    ["the checkout has commits that the release lacks", { head: 99 }],
    ["mise is missing", { withoutMise: true }],
    [
      "the folder of the backups cannot be read",
      { listFails: "before" as const },
    ],
  ])("does not stop the service when %s", async (_name, options) => {
    const run = runUpdate(options);
    await refusalOf(run.result);

    expect(run.launchd.calls.filter((call) => call === BOOTOUT)).toEqual([]);
  });

  test("refuses while another server uses the database", async () => {
    const run = runUpdate({
      databaseLock: {
        kind: "held",
        holder: {
          pid: 777,
          startedAt: "2026-12-18T01:02:03.000Z",
          port: 23501,
          checkout: "/Users/example/other-checkout",
          tag: null,
          commit: null,
        },
      },
    });

    expect((await refusalOf(run.result)).message).toBe(
      "ほかのサーバーがデータベースを使っています。",
    );
  });

  test("refuses while another process holds the port of a stopped service", async () => {
    const run = runUpdate({ stopped: true, fakeOptions: { portHeld: true } });

    expect((await refusalOf(run.result)).message).toBe(
      "ポート 23500 を、ほかのプロセスが使っています。",
    );
  });
});
