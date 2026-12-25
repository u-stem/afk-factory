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

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import type { CreateRepositoryAnswer } from "@/server/application/ports/extension-repository-creator";
import type { ExtensionRepositoryRefusal } from "@/server/domain/extension-repository";
import type { GhFailure } from "@/server/domain/gh-failure";
import { createGhRepositoryCreator } from "@/server/infrastructure/gh/gh-repository-creator";

// テストの上限。負荷の下でも、すぐ終わる偽の gh が間に合う長さにする。
const TIMEOUT_MS = 5000;
// 期限で諦めることを確かめるテストの上限。遅い偽の gh は、これより十分長く眠る。
const DEADLINE_MS = 500;
const MAX_STDOUT_BYTES = 1000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-repository-creator-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

type Answer = {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly exitCode?: number;
};

// 偽の gh を置き、そのパスを返す。実物の gh とネットワークには出ない。
// 受けた引数は `args` にヌル文字で区切って、作業フォルダは `cwd` に、渡された環境変数は `env` に書く。
function fakeGh(answer: Answer = {}): string {
  writeFileSync(join(folder, "out"), answer.stdout ?? "");
  writeFileSync(join(folder, "err"), answer.stderr ?? "");
  writeFileSync(join(folder, "exit"), String(answer.exitCode ?? 0));
  const path = join(folder, "gh");
  placeFakeCommand(
    path,
    [
      `dir='${folder}'`,
      'n=$(cat "$dir/count" 2>/dev/null || echo 0)',
      'echo $((n + 1)) > "$dir/count"',
      'printf \'%s\\0\' "$@" > "$dir/args"',
      'pwd -P > "$dir/cwd"',
      'env > "$dir/env"',
      'cat "$dir/out"',
      'cat "$dir/err" >&2',
      'exit "$(cat "$dir/exit")"',
    ].join("\n"),
  );
  return path;
}

function calls(): number {
  return existsSync(join(folder, "count"))
    ? Number(readFileSync(join(folder, "count"), "utf8"))
    : 0;
}

function args(): string[] {
  return readFileSync(join(folder, "args"), "utf8").split("\0").slice(0, -1);
}

function creator(
  command: string,
  overrides: {
    env?: Record<string, string>;
    timeoutMs?: number;
  } = {},
) {
  return createGhRepositoryCreator({
    command,
    env: overrides.env ?? { PATH: process.env.PATH ?? "" },
    timeoutMs: overrides.timeoutMs ?? TIMEOUT_MS,
    maxStdoutBytes: MAX_STDOUT_BYTES,
  });
}

async function create(
  answer: Answer,
  argument = "blog-extension",
  env?: Record<string, string>,
): Promise<CreateRepositoryAnswer> {
  return creator(
    fakeGh(answer),
    env === undefined ? {} : { env },
  ).createPrivate(argument);
}

function refused(
  code: ExtensionRepositoryRefusal | GhFailure,
): CreateRepositoryAnswer {
  return { ok: false, outcome: "refused", code };
}

describe("createGhRepositoryCreator", () => {
  test("creates a private repository, with the name after the end of the options", async () => {
    await create({ stdout: "https://github.com/kumo-labs/blog-extension\n" });

    expect(args()).toEqual([
      "repo",
      "create",
      "--private",
      "--",
      "blog-extension",
    ]);
  });

  test("passes an owner/name argument as it is", async () => {
    await create(
      { stdout: "https://github.com/acme/blog-extension\n" },
      "acme/blog-extension",
    );

    expect(args().at(-1)).toBe("acme/blog-extension");
  });

  test("reads the canonical name from the URL gh prints", async () => {
    expect(
      await create({ stdout: "https://github.com/Kumo-Labs/Blog-Extension\n" }),
    ).toEqual({ ok: true, fullName: "Kumo-Labs/Blog-Extension" });
  });

  test("reads the URL from the first line that holds one", async () => {
    expect(
      await create({
        stdout: "notice\nhttps://github.com/acme/blog-extension\nmore\n",
      }),
    ).toEqual({ ok: true, fullName: "acme/blog-extension" });
  });

  test("runs gh in a folder of its own, outside any repository", async () => {
    await create({ stdout: "https://github.com/acme/blog-extension\n" });

    expect(readFileSync(join(folder, "cwd"), "utf8").trim()).toBe(
      realpathSync(tmpdir()),
    );
  });

  test("pins the host and turns the prompts off for gh", async () => {
    await create({ stdout: "https://github.com/acme/blog-extension\n" });

    const env = readFileSync(join(folder, "env"), "utf8").split("\n");
    expect(env).toEqual(
      expect.arrayContaining([
        "GH_HOST=github.com",
        "GH_PROMPT_DISABLED=1",
        "LC_ALL=C",
      ]),
    );
  });

  test("passes the login of the user to gh, as the other gh calls do", async () => {
    await create(
      { stdout: "https://github.com/acme/blog-extension\n" },
      "blog-extension",
      { PATH: process.env.PATH ?? "", GH_TOKEN: "token-for-test" },
    );

    expect(readFileSync(join(folder, "env"), "utf8")).toContain(
      "GH_TOKEN=token-for-test",
    );
  });

  test("does not let GH_FORCE_TTY change the output gh prints", async () => {
    await create(
      { stdout: "https://github.com/acme/blog-extension\n" },
      "blog-extension",
      { PATH: process.env.PATH ?? "", GH_FORCE_TTY: "1" },
    );

    expect(readFileSync(join(folder, "env"), "utf8")).not.toContain(
      "GH_FORCE_TTY",
    );
  });

  test.each([
    ["an option", "--public"],
    ["a name with a leading hyphen", "-blog"],
    ["a path", "../blog"],
    ["two slashes", "a/b/c"],
    ["whitespace", "my blog"],
    ["an empty name", ""],
    ["shell characters", "a;touch x"],
  ])("does not run gh for %s", async (_case, argument) => {
    const answer = await creator(fakeGh()).createPrivate(argument);

    expect([answer, calls()]).toEqual([refused("rejected"), 0]);
  });

  test.each([
    [
      "the name is taken on the account",
      {
        exitCode: 1,
        stderr:
          "GraphQL: Name already exists on this account (createRepository)",
      },
      "name_taken",
    ],
    [
      "the name is taken, as a REST error",
      {
        exitCode: 1,
        stderr:
          "gh: Repository creation failed: name already exists on this account (HTTP 422)",
      },
      "name_taken",
    ],
    [
      "the organization is not found",
      {
        exitCode: 1,
        stderr: "HTTP 404: Not Found (https://api.github.com/orgs/acme)",
      },
      "owner_denied",
    ],
    [
      "the owner cannot be resolved",
      {
        exitCode: 1,
        stderr:
          "GraphQL: Could not resolve to an Organization with the login of 'acme'. (repository.owner)",
      },
      "owner_denied",
    ],
    [
      "the user may not create repositories in the organization",
      {
        exitCode: 1,
        stderr:
          "GraphQL: kumo-labs does not have permission to create repositories in acme (createRepository)",
      },
      "owner_denied",
    ],
    [
      "the organization asks for SAML",
      {
        exitCode: 1,
        stderr:
          "GraphQL: Resource protected by organization SAML enforcement. (createRepository)",
      },
      "owner_denied",
    ],
    [
      "GitHub refuses with another HTTP 4xx",
      { exitCode: 1, stderr: "gh: Validation Failed (HTTP 422)" },
      "rejected",
    ],
    [
      "gh asks for authentication",
      {
        exitCode: 4,
        stderr: "To get started with GitHub CLI, please run: gh auth login",
      },
      "gh_unauthenticated",
    ],
    [
      "GitHub answers 401",
      { exitCode: 1, stderr: "gh: Bad credentials (HTTP 401)" },
      "gh_unauthenticated",
    ],
    [
      "the rate limit is reached",
      { exitCode: 1, stderr: "gh: API rate limit exceeded (HTTP 403)" },
      "gh_rate_limited",
    ],
    [
      "the request never reached GitHub",
      {
        exitCode: 1,
        stderr:
          "error connecting to api.github.com\ncheck your internet connection",
      },
      "gh_network",
    ],
  ] as const)("refuses when %s", async (_case, answer, code) => {
    expect(await create(answer)).toEqual(refused(code));
  });

  test("says the token was rejected when the login comes from the environment", async () => {
    expect(
      await create(
        { exitCode: 1, stderr: "gh: Bad credentials (HTTP 401)" },
        "blog-extension",
        { PATH: process.env.PATH ?? "", GH_TOKEN: "token-for-test" },
      ),
    ).toEqual(refused("gh_token_rejected"));
  });

  test("refuses when gh cannot be started", async () => {
    expect(
      await creator(join(folder, "missing-gh")).createPrivate("blog"),
    ).toEqual(refused("gh_missing"));
  });

  test.each([
    ["an unknown failure", { exitCode: 1, stderr: "something unexpected" }],
    [
      "a generic GraphQL error, which GitHub can answer after doing the work",
      {
        exitCode: 1,
        stderr:
          "GraphQL: Something went wrong while executing your query. (createRepository)",
      },
    ],
    [
      "a GraphQL timeout",
      {
        exitCode: 1,
        stderr: "GraphQL: Timeout on validation of query (createRepository)",
      },
    ],
    [
      "a GraphQL error that names no known cause",
      {
        exitCode: 1,
        stderr:
          "GraphQL: Visibility can't be private for this owner (createRepository)",
      },
    ],
    ["a server error", { exitCode: 1, stderr: "gh: Bad Gateway (HTTP 502)" }],
    ["an unknown exit code", { exitCode: 7 }],
    ["success without a URL", { stdout: "done\n" }],
    [
      "a URL of a page that is not a repository",
      { stdout: "https://github.com/acme/blog/issues/1\n" },
    ],
    [
      "a URL that names a folder, not a repository",
      { stdout: "https://github.com/acme/..\n" },
    ],
    [
      "a URL of another host",
      { stdout: "https://example.com/acme/blog-extension\n" },
    ],
    ["output that is too large", { stdout: "x".repeat(MAX_STDOUT_BYTES + 1) }],
  ])("cannot say whether it was created after %s", async (_case, answer) => {
    expect(await create(answer)).toEqual({ ok: false, outcome: "unknown" });
  });

  test("cannot say whether it was created after a timeout", async () => {
    const path = join(folder, "gh");
    // 眠りが終わっても、空の出力で同じ結果になる。止めなければ、テストの上限を超えて落ちるよう、長く眠る。
    placeFakeCommand(path, "sleep 60");

    expect(
      await creator(path, { timeoutMs: DEADLINE_MS }).createPrivate("blog"),
    ).toEqual({ ok: false, outcome: "unknown" });
  });

  describe("telling why the end of a creation is not known", () => {
    async function told(command: string, timeoutMs = TIMEOUT_MS) {
      const failures: string[] = [];
      await createGhRepositoryCreator({
        command,
        env: { PATH: process.env.PATH ?? "" },
        timeoutMs,
        maxStdoutBytes: MAX_STDOUT_BYTES,
        onUnwritten: (failure) => failures.push(failure),
      }).createPrivate("blog");
      return failures;
    }

    test.each([
      [
        "a server error",
        { exitCode: 1, stderr: "gh: Bad Gateway (HTTP 502)" },
        ["gh_network"],
      ],
      ["success without a URL", { stdout: "done\n" }, ["gh_unexpected"]],
      // 答えが種類を持つものは、包む側が数える。
      ["nothing for a login that is needed", { exitCode: 4 }, []],
    ])("tells %s", async (_case, answer, failures) => {
      expect(await told(fakeGh(answer))).toEqual(failures);
    });

    test("tells a timeout", async () => {
      const path = join(folder, "gh");
      placeFakeCommand(path, "sleep 60");

      expect(await told(path, DEADLINE_MS)).toEqual(["gh_timeout"]);
    });
  });
});
