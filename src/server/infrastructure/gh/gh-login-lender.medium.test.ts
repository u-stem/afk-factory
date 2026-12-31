import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createGhLoginLender } from "@/server/infrastructure/gh/gh-login-lender";

const TIMEOUT_MS = 10_000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-login-lender-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const lent = () => join(folder, "lent");

function lender(body = "echo made-up", dir = lent()) {
  return createGhLoginLender({
    command: placeFakeCommand(join(folder, "gh"), body),
    env: { PATH: "/usr/bin:/bin", GH_HOST: "ghe.example.test" },
    timeoutMs: TIMEOUT_MS,
    dir,
  });
}

// 貸している間のフォルダを、`look` で見る。貸せなければ "none"。
function seen<T>(look: (dir: string) => T, body?: string) {
  return lender(body)(async (dir) => (dir === undefined ? "none" : look(dir)));
}

describe("createGhLoginLender", () => {
  test("lends the login for GitHub as the settings of gh", async () => {
    expect(
      await seen((dir) => readFileSync(join(dir, "hosts.yml"), "utf8")),
    ).toBe('github.com:\n    oauth_token: "made-up"\n');
  });

  test("asks gh for the login of GitHub, not of another host", async () => {
    await seen(() => "", `echo "$@ $GH_HOST" > "${folder}/args"; echo made-up`);

    expect(readFileSync(join(folder, "args"), "utf8")).toBe(
      "auth token --hostname github.com github.com\n",
    );
  });

  // 版を書かないと、gh は、古い形の設定と見て、書き直そうとする。
  test("tells gh that the settings are not of the old form", async () => {
    expect(
      await seen((dir) => readFileSync(join(dir, "config.yml"), "utf8")),
    ).toBe('version: "1"\n');
  });

  test("lets only the owner read it", async () => {
    expect(
      await seen((dir) =>
        [dir, join(dir, "hosts.yml")].map((path) =>
          (statSync(path).mode & 0o777).toString(8),
        ),
      ),
    ).toEqual(["700", "600"]);
  });

  test("takes the login back at the end", async () => {
    await seen(() => "");

    expect(existsSync(lent())).toBe(false);
  });

  test("takes the login back after an error", async () => {
    await lender()(() => Promise.reject(new Error("broken"))).catch(() => {});

    expect(existsSync(lent())).toBe(false);
  });

  test.each([
    ["gh is not logged in", "echo no >&2; exit 1"],
    ["gh prints nothing", "exit 0"],
  ])("lends nothing when %s", async (_when, body) => {
    expect(await seen(() => "lent", body)).toBe("none");
  });

  test("lends nothing when gh is missing", async () => {
    const lend = createGhLoginLender({
      command: join(folder, "missing"),
      env: {},
      timeoutMs: TIMEOUT_MS,
      dir: lent(),
    });

    expect(await lend(async (dir) => dir)).toBeUndefined();
  });

  test("lends nothing when the settings cannot be written", async () => {
    const lend = lender("echo made-up", join(folder, "missing", "lent"));

    expect(await lend(async (dir) => dir)).toBeUndefined();
  });

  // サーバーが、貸している間に落ちたときの残り。
  test("clears what an earlier server left behind", () => {
    mkdirSync(lent());
    writeFileSync(join(lent(), "hosts.yml"), "old");

    lender();

    expect(existsSync(lent())).toBe(false);
  });
});
