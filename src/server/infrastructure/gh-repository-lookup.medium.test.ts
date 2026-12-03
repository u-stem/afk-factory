import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { RepositoryLookupResult } from "@/server/domain/repository";
import { createGhRepositoryLookup } from "@/server/infrastructure/gh-repository-lookup";

// テストの上限。負荷が高くても、すぐ終わる偽の gh が間に合う長さにする。
// 遅い gh と、出力を持ったまま残る孫のプロセスは、これより十分長く眠る。
const TIMEOUT_MS = 1000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-lookup-"));
});

afterEach(() => {
  stopLeftover();
  rmSync(folder, { recursive: true, force: true });
});

// 偽の gh が `leftover` に書いた、背景のプロセスを止める。テストの実行の後に残さないため。
// 期限が効いていれば、もう止まっているので、ESRCH は無視する。
function stopLeftover(): void {
  const path = join(folder, "leftover");
  if (!existsSync(path)) return;
  try {
    process.kill(Number(readFileSync(path, "utf8")), "SIGKILL");
  } catch (error) {
    if (!isNoSuchProcess(error)) throw error;
  }
}

function isNoSuchProcess(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ESRCH";
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (isNoSuchProcess(error)) return false;
    throw error;
  }
}

// プロセスが、最長 `waitMs` ミリ秒のうちに消えるかを返す。
// 止めた直後のプロセスは、親に回収されるまで(ゾンビの間)シグナル 0 に応えるので、少しの間だけ待つ。
async function disappearsWithin(pid: number, waitMs: number): Promise<boolean> {
  const giveUpAt = Date.now() + waitMs;
  while (isRunning(pid)) {
    if (Date.now() >= giveUpAt) return false;
    await Bun.sleep(10);
  }
  return true;
}

// 一時フォルダに、本文を実行する偽の gh を置き、そのパスを返す。
// 実物の gh とネットワークには出ない。CI に gh の認証がないため。
function fakeGh(body: string): string {
  const path = join(folder, "gh");
  writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return path;
}

const NOT_FOUND_STDERR =
  "GraphQL: Could not resolve to a Repository with the name 'acme/nope'. (repository)";

// `repo view` には「ない」と答え、`gh auth status` では `authStatus` を実行する、偽の gh の本文を返す。
function whenNotFound(authStatus: string): string {
  return [
    'if [ "$1" = auth ]; then',
    authStatus,
    "fi",
    `echo "${NOT_FOUND_STDERR}" >&2`,
    "exit 1",
  ].join("\n");
}

// `repo view` に、見つかったと答える偽の gh の本文。フォークではないものとして答える。
function viewOf(fullName: string): string {
  return `printf '{"isFork":false,"nameWithOwner":"${fullName}","parent":null}\\n'`;
}

// 受け取った最後の引数(`owner/name`)を、そのまま正式な表記として答える偽の gh の本文。
const ECHO_VIEW = [
  "for last; do :; done",
  `printf '{"isFork":false,"nameWithOwner":"%s","parent":null}\\n' "$last"`,
].join("\n");

function found(fullName: string): RepositoryLookupResult {
  return { ok: true, fullName, isFork: false, parent: null };
}

function lookUpWith(
  command: string,
  timeoutMs = TIMEOUT_MS,
  references: readonly string[] = ["acme/blog-web"],
) {
  return createGhRepositoryLookup({ command, timeoutMs }).lookup(references);
}

// 利用者の環境に別の値があっても、gh に決まった値が渡ることを確かめるため、テストの間だけ書き換えて戻す。
async function withUserEnv(
  name: string,
  value: string,
  run: () => Promise<unknown>,
): Promise<void> {
  const original = process.env[name];
  process.env[name] = value;
  try {
    await run();
  } finally {
    if (original === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = original;
  }
}

describe("createGhRepositoryLookup", () => {
  test("returns the canonical name that gh prints", async () => {
    const gh = fakeGh(viewOf("Acme/Blog-Web"));

    expect(await lookUpWith(gh)).toEqual([found("Acme/Blog-Web")]);
  });

  test("passes the name after the options and a double dash", async () => {
    const gh = fakeGh(
      [`printf '%s\\n' "$@" > "${folder}/args"`, viewOf("acme/blog-web")].join(
        "\n",
      ),
    );

    await lookUpWith(gh);

    expect(readFileSync(join(folder, "args"), "utf8")).toBe(
      "repo\nview\n--json\nnameWithOwner,isFork,parent\n--\nacme/blog-web\n",
    );
  });

  test.each([
    ["GH_HOST", "ghe.example.com", "github.com"],
    ["GH_PROMPT_DISABLED", "0", "1"],
    ["LC_ALL", "ja_JP.UTF-8", "C"],
    ["NO_COLOR", "", "1"],
    ["CLICOLOR_FORCE", "1", "0"],
    ["GH_TELEMETRY", "true", "false"],
  ])(
    "pins the variable for gh over the user's value (%s)",
    async (name, userValue, pinned) => {
      const gh = fakeGh(
        [
          `printf '%s' "$${name}" > "${folder}/env"`,
          viewOf("acme/blog-web"),
        ].join("\n"),
      );

      await withUserEnv(name, userValue, () => lookUpWith(gh));

      expect(readFileSync(join(folder, "env"), "utf8")).toBe(pinned);
    },
  );

  test("does not pass the user's GH_FORCE_TTY to gh", async () => {
    const gh = fakeGh(
      [
        `printf '%s' "\${GH_FORCE_TTY-unset}" > "${folder}/env"`,
        viewOf("acme/blog-web"),
      ].join("\n"),
    );

    await withUserEnv("GH_FORCE_TTY", "1", () => lookUpWith(gh));

    expect(readFileSync(join(folder, "env"), "utf8")).toBe("unset");
  });

  test("runs gh in the temporary folder, outside any repository", async () => {
    const gh = fakeGh(
      [`pwd -P > "${folder}/cwd"`, viewOf("acme/blog-web")].join("\n"),
    );

    await lookUpWith(gh);

    expect(readFileSync(join(folder, "cwd"), "utf8")).toBe(
      `${realpathSync(tmpdir())}\n`,
    );
  });

  test("does not ask gh for the login state when it finds the repository", async () => {
    const gh = fakeGh(
      [
        `printf '%s\\n' "$1" >> "${folder}/calls"`,
        viewOf("acme/blog-web"),
      ].join("\n"),
    );

    await lookUpWith(gh);

    expect(readFileSync(join(folder, "calls"), "utf8")).toBe("repo\n");
  });

  test("asks for the login state of the active github.com account", async () => {
    const gh = fakeGh(whenNotFound(`printf '%s\\n' "$@" > "${folder}/args"`));

    await lookUpWith(gh);

    expect(readFileSync(join(folder, "args"), "utf8")).toBe(
      "auth\nstatus\n--hostname\ngithub.com\n--active\n",
    );
  });

  test("reports a logged-out gh when it cannot resolve the repository", async () => {
    const gh = fakeGh(
      whenNotFound(
        "echo 'You are not logged into any GitHub hosts. To log in, run: gh auth login' >&2\nexit 1",
      ),
    );

    expect(await lookUpWith(gh)).toEqual([
      { ok: false, reason: "gh_unauthenticated" },
    ]);
  });

  test("reports a repository that a logged-in gh cannot resolve", async () => {
    const gh = fakeGh(whenNotFound("exit 0"));

    expect(await lookUpWith(gh)).toEqual([{ ok: false, reason: "not_found" }]);
  });

  test("reports a token from the environment that GitHub rejects", async () => {
    const gh = fakeGh(
      "echo 'HTTP 401: Bad credentials (https://api.github.com/graphql)' >&2\nexit 1",
    );
    let result: unknown;

    await withUserEnv("GH_TOKEN", "rejected", async () => {
      result = await lookUpWith(gh);
    });

    expect(result).toEqual([{ ok: false, reason: "gh_token_rejected" }]);
  });

  test("keeps the repository as not found when the login check does not finish", async () => {
    // exec にして、止めた gh の代わりに孫のプロセスが残らないようにする。
    const gh = fakeGh(whenNotFound("exec sleep 5"));

    expect(await lookUpWith(gh)).toEqual([{ ok: false, reason: "not_found" }]);
  });

  test("fits the login check into the deadline of the whole lookup", async () => {
    // 上限は 3 秒。`repo view` は 1 秒、ログインの確認は 2.5 秒かかる。
    // 上限が呼び出しごとにかかると、確認が間に合い、未ログインと答える。
    // 問い合わせ全体にかかれば、確認の途中で上限が来て、「ない」のまま返る。
    // `repo view` が上限に届くまで 2 秒の余裕を残し、負荷の高い CI でも、確認まで進めるようにする。
    const gh = fakeGh(
      [
        'if [ "$1" = auth ]; then sleep 2.5; exit 1; fi',
        "sleep 1",
        `echo "${NOT_FOUND_STDERR}" >&2`,
        "exit 1",
      ].join("\n"),
    );

    expect(await lookUpWith(gh, 3000)).toEqual([
      { ok: false, reason: "not_found" },
    ]);
    // bun test の既定の 5 秒に近いので、テストの上限を延ばす。
  }, 10_000);

  test("reports gh as unavailable when the lookup has no time", async () => {
    // lookup の、残り時間がないときの分岐(`left === undefined`)を通す唯一のテスト。
    // gh を起動しないことは、ここでは確かめられない(起動しても、すぐ止まる)。`remainingMs` の small のテストが確かめる。
    const gh = fakeGh(viewOf("acme/blog-web"));

    expect(await lookUpWith(gh, 0)).toEqual([
      { ok: false, reason: "gh_unavailable" },
    ]);
  });

  test("reports gh as unavailable when it does not finish in time", async () => {
    // exec にして、止めた gh の代わりに孫のプロセスが残らないようにする。
    const gh = fakeGh("exec sleep 5");

    expect(await lookUpWith(gh)).toEqual([
      { ok: false, reason: "gh_unavailable" },
    ]);
  });

  test("gives up when a leftover child keeps the output open", async () => {
    // gh はすぐに正しい出力で終わるが、背景の sleep が標準出力を 2 秒持ち続ける。
    // 上限が gh の終わりにしかかからなければ、2 秒後に成功が返り、このテストは落ちる。
    const gh = fakeGh(
      [
        "sleep 2 &",
        `echo $! > "${folder}/leftover"`,
        viewOf("acme/blog-web"),
      ].join("\n"),
    );

    expect(await lookUpWith(gh)).toEqual([
      { ok: false, reason: "gh_unavailable" },
    ]);
  });

  test("stops the leftover children of gh when it gives up", async () => {
    // 背景の sleep は、標準出力を持ったまま 2 秒眠る。
    // 期限で gh のプロセスグループごと止まれば、2 秒を待たずに消える。
    const gh = fakeGh(
      [
        "sleep 2 &",
        `echo $! > "${folder}/leftover"`,
        viewOf("acme/blog-web"),
      ].join("\n"),
    );

    await lookUpWith(gh);
    const leftover = Number(readFileSync(join(folder, "leftover"), "utf8"));

    expect(await disappearsWithin(leftover, 500)).toBe(true);
  });

  test("gives up when a child that left the process group keeps the output open", async () => {
    // 子が自分で別のセッションに移ると、期限の時点で gh のプロセスグループには誰も残らない。
    // macOS と Linux の両方にある perl で、setsid を呼ぶ。
    const gh = fakeGh(
      [
        "perl -MPOSIX -e 'POSIX::setsid(); sleep 2' &",
        `echo $! > "${folder}/leftover"`,
        viewOf("acme/blog-web"),
      ].join("\n"),
    );

    expect(await lookUpWith(gh)).toEqual([
      { ok: false, reason: "gh_unavailable" },
    ]);
  });

  test("reports a missing gh as unavailable", async () => {
    expect(await lookUpWith(join(folder, "missing-gh"))).toEqual([
      { ok: false, reason: "gh_unavailable" },
    ]);
  });

  test("returns the answers in the order of the references", async () => {
    const gh = fakeGh(ECHO_VIEW);

    expect(
      await lookUpWith(gh, TIMEOUT_MS, ["acme/blog-web", "me/blog-web"]),
    ).toEqual([found("acme/blog-web"), found("me/blog-web")]);
  });

  test("asks about every reference at the same time", async () => {
    // 1回 0.6 秒かかる gh を3回呼ぶ。上限は 1.5 秒。
    // 順に呼べば 1.8 秒かかり、3つ目が上限を越えて gh_unavailable になる。同時に呼べば、どれも見つかる。
    const gh = fakeGh(["sleep 0.6", ECHO_VIEW].join("\n"));

    expect(await lookUpWith(gh, 1500, ["a/x", "b/x", "c/x"])).toEqual([
      found("a/x"),
      found("b/x"),
      found("c/x"),
    ]);
  });

  test("asks for the login state once for many missing repositories", async () => {
    const gh = fakeGh(
      [`printf '%s\\n' "$1" >> "${folder}/calls"`, whenNotFound("exit 0")].join(
        "\n",
      ),
    );

    await lookUpWith(gh, TIMEOUT_MS, ["a/x", "b/x", "c/x"]);

    expect(
      readFileSync(join(folder, "calls"), "utf8")
        .split("\n")
        .filter((call) => call === "auth"),
    ).toEqual(["auth"]);
  });

  test("reports every missing repository as logged out when gh is not logged in", async () => {
    const gh = fakeGh(whenNotFound("exit 1"));

    expect(await lookUpWith(gh, TIMEOUT_MS, ["a/x", "b/x"])).toEqual([
      { ok: false, reason: "gh_unauthenticated" },
      { ok: false, reason: "gh_unauthenticated" },
    ]);
  });
});
