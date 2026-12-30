import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { COMMIT_TRAILER } from "@/server/domain/commit-signature";
import { EXTENSION_TEMPLATE_FILES } from "@/server/domain/extension-repository";
import { FACTORY_IDENTITY } from "@/server/domain/factory-identity";
import {
  createGitExtensionTemplate,
  PUSH_RETRY_DELAY_MS,
  readExtensionTemplate,
} from "@/server/infrastructure/git/git-extension-template";

// テストの上限。git はすぐ終わるが、負荷の高い CI でも間に合う長さにする。
const TIMEOUT_MS = 10_000;

const FULL_NAME = "acme/blog-extension";

// テンプレートのコミットの作者にする、利用者の名前。
const AUTHOR = { name: "Reviewer", email: "r@example.com" };

// 同梱のテンプレートの置き場。本番の起動(`main.ts`)も、リポジトリ直下からこの相対で探す。
const BUNDLED_TEMPLATE = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "templates",
  "product-extension",
);

let folder: string;
let home: string;
let scratch: string;
let origin: string;
let source: string;
let savedTmpdir: string | undefined;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "git-extension-template-"));
  home = join(folder, "home");
  scratch = join(folder, "scratch");
  origin = join(folder, "origin.git");
  source = join(folder, "template");
  slept.length = 0;
  mkdirSync(home);
  mkdirSync(scratch);
  mkdirSync(source);
  writeFileSync(join(source, "README.md"), "# Extension\n\n日本語の説明\n");
  writeFileSync(join(source, "settings.json"), '{"permissions":{}}\n');
  gitOk(["init", "--quiet", "--bare", "--initial-branch=trunk", origin]);
  // フォルダの作り方を、一時フォルダの置き場所の中で確かめられるよう、置き場所を差し替える。
  savedTmpdir = process.env.TMPDIR;
  process.env.TMPDIR = scratch;
});

afterEach(() => {
  if (savedTmpdir === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = savedTmpdir;
  rmSync(folder, { recursive: true, force: true });
});

// テストの側で動かす git の環境。利用者の git の設定を読まず、書かない。
function testGitEnv(): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
}

function gitOk(args: readonly string[], cwd = folder): string {
  const result = Bun.spawnSync(["git", ...args], {
    cwd,
    env: testGitEnv(),
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

function inOrigin(args: readonly string[]): string {
  return gitOk([`--git-dir=${origin}`, ...args]);
}

// サーバーの環境。HOME を一時フォルダにして、利用者の git と gh の設定を読ませない。
function serverEnv(): Record<string, string> {
  return { PATH: process.env.PATH ?? "", HOME: home };
}

// 本物の git の前に置く、偽の git。呼ばれた引数と環境を `git-env` に記録し、`body` を実行してから、本物の git に渡す。
function wrappedGitEnv(body = ""): Record<string, string> {
  const bin = join(folder, "bin");
  mkdirSync(bin, { recursive: true });
  placeFakeCommand(
    join(bin, "git"),
    [
      `{ printf 'ARGS %s\\n' "$*"; env; } >> "${folder}/git-env"`,
      body,
      `exec "${Bun.which("git")}" "$@"`,
    ].join("\n"),
  );
  return { ...serverEnv(), PATH: `${bin}:${process.env.PATH ?? ""}` };
}

function recorded(): string {
  return readFileSync(join(folder, "git-env"), "utf8");
}

const NAMES = ["README.md", "settings.json"];

// テンプレートを読んで、送る道具を返す。送り直すまでの待ちは、待たずに記録する(`slept`)。
const slept: number[] = [];

function template(
  env: Record<string, string> = serverEnv(),
  signature = COMMIT_TRAILER,
) {
  const prepared = createGitExtensionTemplate({
    directory: source,
    names: NAMES,
    env,
    timeoutMs: TIMEOUT_MS,
    pushUrl: () => origin,
    sleep: async (ms) => {
      slept.push(ms);
    },
  }).prepare(AUTHOR, signature);
  if (!prepared.ok) throw new Error(prepared.detail);
  return prepared;
}

describe("createGitExtensionTemplate", () => {
  test("pushes the template files as the first commit of main", async () => {
    await template().push(FULL_NAME);

    expect(inOrigin(["ls-tree", "-r", "--name-only", "main"])).toBe(
      "README.md\nsettings.json\n",
    );
  });

  test("pushes the bytes of the files as they are", async () => {
    await template().push(FULL_NAME);

    expect(inOrigin(["show", "main:README.md"])).toBe(
      "# Extension\n\n日本語の説明\n",
    );
  });

  test("pushes exactly one commit", async () => {
    await template().push(FULL_NAME);

    expect(inOrigin(["rev-list", "--count", "main"]).trim()).toBe("1");
  });

  test("pushes no other branch", async () => {
    await template().push(FULL_NAME);

    expect(inOrigin(["for-each-ref", "--format=%(refname)"])).toBe(
      "refs/heads/main\n",
    );
  });

  test("answers ok when the push succeeds", async () => {
    expect(await template().push(FULL_NAME)).toEqual({ ok: true });
  });

  test("commits as the user, as the author and the committer", async () => {
    await template().push(FULL_NAME);

    const { name, email } = AUTHOR;
    expect(inOrigin(["log", "-1", "--format=%an|%ae|%cn|%ce", "main"])).toBe(
      `${name}|${email}|${name}|${email}\n`,
    );
  });

  test("does not commit as the factory", async () => {
    await template().push(FULL_NAME);

    expect(inOrigin(["log", "-1", "--format=%an|%cn", "main"])).not.toContain(
      FACTORY_IDENTITY.name,
    );
  });

  test("titles the commit as the guide does", async () => {
    await template().push(FULL_NAME);

    expect(inOrigin(["log", "-1", "--format=%s", "main"])).toBe(
      "chore: add the extension layout\n",
    );
  });

  test("names the factory as the co-author after a blank line", async () => {
    await template().push(FULL_NAME);

    expect(inOrigin(["log", "-1", "--format=%B", "main"])).toBe(
      "chore: add the extension layout\n\nCo-Authored-By: afktory <375400908+afktory@users.noreply.github.com>\n\n",
    );
  });

  test("writes a signature of several lines as it is", async () => {
    const signature = "Made by the factory\n\n# Reviewed\n  by: A";

    await template(serverEnv(), signature).push(FULL_NAME);

    expect(inOrigin(["log", "-1", "--format=%B", "main"])).toBe(
      `chore: add the extension layout\n\n${signature}\n\n`,
    );
  });

  test("writes the co-author line as a trailer that git reads", async () => {
    await template().push(FULL_NAME);

    expect(
      inOrigin([
        "log",
        "-1",
        "--format=%(trailers:key=Co-Authored-By,valueonly)",
        "main",
      ]).trim(),
    ).toBe("afktory <375400908+afktory@users.noreply.github.com>");
  });

  describe("with a git configuration of the user", () => {
    beforeEach(() => {
      const hooks = join(folder, "user-hooks");
      mkdirSync(hooks);
      writeFileSync(
        join(hooks, "pre-commit"),
        `#!/bin/sh\ntouch "${folder}/hook-ran"\n`,
        { mode: 0o755 },
      );
      writeFileSync(
        join(home, ".gitconfig"),
        [
          "[user]",
          "  name = Someone Else",
          "  email = someone@example.com",
          "[commit]",
          "  gpgsign = true",
          "[gpg]",
          "  program = /nonexistent/gpg",
          "[init]",
          "  defaultBranch = trunk",
          "[core]",
          `  hooksPath = ${hooks}`,
          "  autocrlf = true",
        ].join("\n"),
      );
    });

    test("does not read the identity from the git configuration, but uses the one it was given", async () => {
      await template().push(FULL_NAME);

      expect(inOrigin(["log", "-1", "--format=%an|%ae", "main"])).toBe(
        `${AUTHOR.name}|${AUTHOR.email}\n`,
      );
    });

    test("pushes main even when the user names the default branch otherwise", async () => {
      await template().push(FULL_NAME);

      expect(inOrigin(["for-each-ref", "--format=%(refname)"])).toBe(
        "refs/heads/main\n",
      );
    });

    test("does not sign the commit", async () => {
      expect(await template().push(FULL_NAME)).toEqual({ ok: true });
    });

    test("does not run the hooks of the user", async () => {
      await template().push(FULL_NAME);

      expect(existsSync(join(folder, "hook-ran"))).toBe(false);
    });

    test("does not convert line endings", async () => {
      writeFileSync(join(source, "README.md"), "a\nb\n");

      await template().push(FULL_NAME);

      expect(inOrigin(["show", "main:README.md"])).toBe("a\nb\n");
    });
  });

  describe("the git commands", () => {
    test("push to the GitHub URL of the repository by default", async () => {
      const env = wrappedGitEnv(
        'for arg; do [ "$arg" = push ] && exit 1; done',
      );

      const prepared = createGitExtensionTemplate({
        directory: source,
        names: NAMES,
        env,
        timeoutMs: TIMEOUT_MS,
        sleep: async () => undefined,
      }).prepare(AUTHOR, COMMIT_TRAILER);
      if (!prepared.ok) throw new Error(prepared.detail);
      await prepared.push(FULL_NAME);

      expect(recorded()).toContain(
        "-- https://github.com/acme/blog-extension.git refs/heads/main:refs/heads/main",
      );
    });

    test("lend the login of gh to the push only", async () => {
      await template(wrappedGitEnv()).push(FULL_NAME);

      const pushes = recorded()
        .split("ARGS ")
        .filter((entry) => entry.includes(" push "));
      expect(
        pushes.map((entry) => entry.includes("credential.helper=!gh")),
      ).toEqual([true]);
    });

    test("never run a hook", async () => {
      await template(wrappedGitEnv()).push(FULL_NAME);

      const calls = recorded().split("ARGS ").slice(1);
      expect(
        calls.every((entry) => entry.includes("core.hooksPath=/dev/null")),
      ).toBe(true);
    });

    test("push with --no-verify and without following submodules", async () => {
      await template(wrappedGitEnv()).push(FULL_NAME);

      expect(recorded()).toContain(
        "push --quiet --no-verify --no-recurse-submodules --",
      );
    });

    test("do not read the git configuration of the user for the commit", async () => {
      await template(wrappedGitEnv()).push(FULL_NAME);

      expect(recorded()).toContain("GIT_CONFIG_GLOBAL=/dev/null");
    });
  });

  describe("when git fails", () => {
    test("answers the reason when the push is refused", async () => {
      const env = wrappedGitEnv(
        'for arg; do [ "$arg" = push ] && { echo "denied by test" >&2; exit 1; }; done',
      );

      const answer = await template(env).push(FULL_NAME);

      expect(answer).toEqual({
        ok: false,
        detail: "git push failed: denied by test",
      });
    });

    test("answers the reason when the commit fails", async () => {
      const env = wrappedGitEnv(
        'for arg; do [ "$arg" = commit ] && { echo "no commit" >&2; exit 1; }; done',
      );

      const answer = await template(env).push(FULL_NAME);

      expect(answer).toEqual({
        ok: false,
        detail: "git commit failed: no commit",
      });
    });

    test("answers the reason when staging fails", async () => {
      const env = wrappedGitEnv(
        'for arg; do [ "$arg" = add ] && { echo "no add" >&2; exit 1; }; done',
      );

      const answer = await template(env).push(FULL_NAME);

      expect(answer).toEqual({ ok: false, detail: "git add failed: no add" });
    });

    test("does not push when the commit fails", async () => {
      const env = wrappedGitEnv(
        'for arg; do [ "$arg" = commit ] && exit 1; done',
      );

      await template(env).push(FULL_NAME);

      expect(recorded()).not.toContain(" push ");
    });

    test("answers a reason when the temporary folder cannot be made", async () => {
      process.env.TMPDIR = join(folder, "no-such-folder");

      const answer = await template().push(FULL_NAME);

      expect(answer.ok).toBe(false);
    });

    test("answers a reason when git cannot be started", async () => {
      const answer = await template({
        PATH: join(folder, "nowhere"),
        HOME: home,
      }).push(FULL_NAME);

      expect(answer).toEqual({
        ok: false,
        detail: "git init could not run or did not finish",
      });
    });
  });

  describe("a send right after the repository was created", () => {
    // 先頭の `times` 回だけ、GitHub の遅れの文で断り、あとは通す。回数は `push-count` に数える。
    function lagging(times: number): Record<string, string> {
      return wrappedGitEnv(
        [
          'for arg; do if [ "$arg" = push ]; then',
          `  n=$(cat "${folder}/push-count" 2>/dev/null || echo 0)`,
          `  echo $((n + 1)) > "${folder}/push-count"`,
          `  if [ "$n" -lt ${times} ]; then`,
          '    echo "remote: Repository not found." >&2; exit 1',
          "  fi",
          "fi; done",
        ].join("\n"),
      );
    }

    test("is sent again once, after the fixed delay, when GitHub does not know the repository yet", async () => {
      const answer = await template(lagging(1)).push(FULL_NAME);

      expect([answer, slept]).toEqual([{ ok: true }, [PUSH_RETRY_DELAY_MS]]);
    });

    test("gives the template up when the repository is still not found", async () => {
      const answer = await template(lagging(2)).push(FULL_NAME);

      expect([answer.ok, slept]).toEqual([false, [PUSH_RETRY_DELAY_MS]]);
    });

    test("is sent no more than twice", async () => {
      await template(lagging(5)).push(FULL_NAME);

      expect(readFileSync(join(folder, "push-count"), "utf8").trim()).toBe("2");
    });

    test("is not sent again after a failure that is not a lag", async () => {
      const env = wrappedGitEnv(
        'for arg; do [ "$arg" = push ] && { echo "denied by test" >&2; exit 1; }; done',
      );

      await template(env).push(FULL_NAME);

      expect(slept).toEqual([]);
    });

    test("waits for three seconds", () => {
      expect(PUSH_RETRY_DELAY_MS).toBe(3000);
    });
  });

  describe("the temporary folder", () => {
    test("is removed after a success", async () => {
      await template().push(FULL_NAME);

      expect(readdirSync(scratch)).toEqual([]);
    });

    test("is removed after a failure", async () => {
      const env = wrappedGitEnv(
        'for arg; do [ "$arg" = push ] && exit 1; done',
      );

      await template(env).push(FULL_NAME);

      expect(readdirSync(scratch)).toEqual([]);
    });

    test("is removed when the commit fails", async () => {
      const env = wrappedGitEnv(
        'for arg; do [ "$arg" = commit ] && exit 1; done',
      );

      await template(env).push(FULL_NAME);

      expect(readdirSync(scratch)).toEqual([]);
    });

    test("is built under the temporary folder of the system, readable only by the user", async () => {
      const env = wrappedGitEnv(
        // 作業中のフォルダの権限を記録してから、push を失敗させ、後始末までを通す。
        'for arg; do [ "$arg" = push ] && { ls -ld "$PWD" | cut -c1-10 > "' +
          folder +
          '/mode"; exit 1; }; done',
      );

      await template(env).push(FULL_NAME);

      expect(readFileSync(join(folder, "mode"), "utf8").trim()).toBe(
        "drwx------",
      );
    });
  });

  test.each([
    ["a space", "a b/blog"],
    ["a path", "../blog"],
    ["a URL", "https://github.com/acme/blog"],
    ["a bare name", "blog"],
  ])("does not run git for %s", async (_case, fullName) => {
    const env = wrappedGitEnv();

    const answer = await template(env).push(fullName);

    expect([answer.ok, existsSync(join(folder, "git-env"))]).toEqual([
      false,
      false,
    ]);
  });
});

describe("readExtensionTemplate", () => {
  test("reads exactly the files of the bundled template", () => {
    const read = readExtensionTemplate(
      BUNDLED_TEMPLATE,
      EXTENSION_TEMPLATE_FILES,
    );

    expect(read.map((file) => file.path)).toEqual([
      "README.md",
      "settings.json",
    ]);
  });

  test("keeps the bytes of a file", () => {
    const [readme] = readExtensionTemplate(source, NAMES);

    expect(new TextDecoder().decode(readme?.content)).toBe(
      "# Extension\n\n日本語の説明\n",
    );
  });

  test("reads the files in the order of the names", () => {
    expect(
      readExtensionTemplate(source, ["settings.json", "README.md"]).map(
        (file) => file.path,
      ),
    ).toEqual(["settings.json", "README.md"]);
  });

  test("throws when the folder does not exist", () => {
    expect(() => readExtensionTemplate(join(folder, "missing"), NAMES)).toThrow(
      /extension template/,
    );
  });

  test("throws when a file is missing", () => {
    rmSync(join(source, "settings.json"));

    expect(() => readExtensionTemplate(source, NAMES)).toThrow(
      /lacks the regular file settings.json/,
    );
  });

  test.each([
    [".DS_Store", "a file of the OS"],
    ["README.md~", "a backup of an editor"],
    ["notes.txt", "a stray file"],
  ])("throws on the entry %s (%s), which must not be sent", (name) => {
    writeFileSync(join(source, name), "x");

    expect(() => readExtensionTemplate(source, NAMES)).toThrow(
      /entries that are not part of it/,
    );
  });

  test("throws on a folder next to the files", () => {
    mkdirSync(join(source, "hooks"));

    expect(() => readExtensionTemplate(source, NAMES)).toThrow(/hooks/);
  });

  test("throws when a named file is a symbolic link", () => {
    rmSync(join(source, "settings.json"));
    symlinkSync("/etc/passwd", join(source, "settings.json"));

    expect(() => readExtensionTemplate(source, NAMES)).toThrow(
      /lacks the regular file settings.json/,
    );
  });
});

describe("the push of the template", () => {
  // 切った push は、GitHub の側では通っていることがある。全体の時間の上限だけで諦める。
  test("has no stall limit", async () => {
    await template(wrappedGitEnv()).push(FULL_NAME);

    expect(
      recorded()
        .split("\n")
        .filter((line) => line.startsWith("ARGS ") && line.includes(" push ")),
    ).toEqual([expect.not.stringContaining("http.lowSpeed")]);
  });
});

describe("prepare", () => {
  test("says why the template cannot be read, without throwing", () => {
    writeFileSync(join(source, ".DS_Store"), "x");

    const prepared = createGitExtensionTemplate({
      directory: source,
      names: NAMES,
      env: serverEnv(),
      timeoutMs: TIMEOUT_MS,
      sleep: async () => undefined,
    }).prepare(AUTHOR, COMMIT_TRAILER);

    expect(prepared.ok).toBe(false);
  });

  test.each([
    ["a name that has a line break", { name: "A\nB", email: AUTHOR.email }],
    ["an empty name", { name: "", email: AUTHOR.email }],
    [
      "an email address that is not one",
      { name: AUTHOR.name, email: "nobody" },
    ],
  ])("refuses an author that has %s", (_case, author) => {
    const prepared = createGitExtensionTemplate({
      directory: source,
      names: NAMES,
      env: serverEnv(),
      timeoutMs: TIMEOUT_MS,
      sleep: async () => undefined,
    }).prepare(author, COMMIT_TRAILER);

    expect(prepared).toEqual({
      ok: false,
      detail: "invalid author of the template commit",
    });
  });

  test("reads the folder again at every call", () => {
    const creator = createGitExtensionTemplate({
      directory: source,
      names: NAMES,
      env: serverEnv(),
      timeoutMs: TIMEOUT_MS,
      sleep: async () => undefined,
    });
    const before = creator.prepare(AUTHOR, COMMIT_TRAILER).ok;
    writeFileSync(join(source, ".DS_Store"), "x");

    expect([before, creator.prepare(AUTHOR, COMMIT_TRAILER).ok]).toEqual([
      true,
      false,
    ]);
  });
});
