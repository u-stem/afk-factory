import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir, uptime } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createGhLoginLender } from "@/server/infrastructure/gh/gh-login-lender";

const TIMEOUT_MS = 10_000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-login-lender-"));
  mkdirSync(lent());
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const lent = () => join(folder, "lent");

function lender(body = "echo made-up") {
  return createGhLoginLender({
    command: placeFakeCommand(join(folder, "gh"), body),
    env: { PATH: "/usr/bin:/bin", GH_HOST: "ghe.example.test" },
    timeoutMs: TIMEOUT_MS,
    dir: lent(),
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

    expect(readdirSync(lent())).toEqual([]);
  });

  test("takes the login back after an error", async () => {
    await lender()(() => Promise.reject(new Error("broken"))).catch(() => {});

    expect(readdirSync(lent())).toEqual([]);
  });

  // 合図を受けたサーバーは、貸し終わりを待たずに終わる。
  test("takes the login back when the server exits in the meantime", () => {
    const command = placeFakeCommand(join(folder, "gh"), "echo made-up");
    const { stdout } = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        `import { readdirSync } from "node:fs";
        import { createGhLoginLender } from "@/server/infrastructure/gh/gh-login-lender";
        const [command, dir] = process.argv.slice(1);
        await createGhLoginLender({ command, env: process.env, timeoutMs: ${TIMEOUT_MS}, dir })(async () => {
          console.log(readdirSync(dir).length);
          process.exit();
        });`,
        command,
        lent(),
      ],
      { cwd: join(import.meta.dir, "../../../.."), stderr: "inherit" },
    );

    expect([stdout.toString(), readdirSync(lent())]).toEqual(["1\n", []]);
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
    const lend = lender();
    rmSync(lent(), { recursive: true });

    expect(await lend(async (dir) => dir)).toBeUndefined();
  });

  // 開発のサーバーは、置き場を分け合う。
  test("clears only what a server that is gone left behind", () => {
    const gone = Bun.spawnSync(["/usr/bin/true"]).pid;
    const inUse = `${process.pid}-${Date.now()}-b`;
    for (const name of [`${gone}-${Date.now()}-a`, inUse, "other"]) {
      mkdirSync(join(lent(), name));
    }

    lender();

    expect(readdirSync(lent()).toSorted()).toEqual([inUse, "other"].toSorted());
  });

  // Mac を起動し直すと、前と同じ pid が、別のプロセスに付くことがある。
  test("clears what was lent before this Mac started, even when the pid is in use again", () => {
    const beforeStart = Date.now() - uptime() * 1000 - 60_000;
    mkdirSync(join(lent(), `${process.pid}-${Math.floor(beforeStart)}-a`));

    lender();

    expect(readdirSync(lent())).toEqual([]);
  });
});
