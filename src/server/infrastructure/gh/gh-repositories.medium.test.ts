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

import type { GhFailure } from "@/server/domain/gh-failure";
import { createGhRepositories } from "@/server/infrastructure/gh/gh-repositories";

// テストの上限。テストの全体を流す負荷の下でも、すぐ終わる偽の gh が、ページをまたいで間に合う長さにする。
const TIMEOUT_MS = 5000;
// 期限で諦めることを確かめるテストの上限。遅い偽の gh は、これより十分長く眠る。
const DEADLINE_MS = 1000;
// 一覧と1件の問い合わせで、別の時間を使うことを確かめるための、短い時間。偽の gh の `sleep 0.5` より短くする。
const SHORT_TIMEOUT_MS = 200;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-repositories-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 一時フォルダに、本文を実行する偽の gh を置き、そのパスを返す。実物の gh とネットワークには出ない。
function fakeGh(body: string): string {
  const path = join(folder, "gh");
  placeFakeCommand(path, body);
  return path;
}

// 偽の gh が標準出力に出す JSON を、ファイルから出す本文。シェルの引用符を気にせずに JSON を書くため。
function printing(json: unknown, exitCode = 0, stderr = ""): string {
  const path = join(folder, `out-${Math.random()}`);
  writeFileSync(path, JSON.stringify(json));
  const lines = [`cat '${path}'`];
  if (stderr !== "") lines.push(`printf '%s\\n' '${stderr}' >&2`);
  lines.push(`exit ${exitCode}`);
  return lines.join("\n");
}

function node(fullName: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `R_${fullName}`,
    nameWithOwner: fullName,
    isPrivate: false,
    isArchived: false,
    viewerPermission: "WRITE",
    owner: { __typename: "Organization", login: "acme", viewerIsAMember: true },
    ...overrides,
  };
}

// 一覧の1ページの本文。`next` を渡せば、次のページがあり、そのカーソルを持つ。
function page(nodes: unknown[], next?: string) {
  return {
    data: {
      viewer: {
        login: "kumo-labs",
        repositories: {
          nodes,
          pageInfo:
            next === undefined
              ? { hasNextPage: false, endCursor: null }
              : { hasNextPage: true, endCursor: next },
        },
      },
    },
  };
}

// ページごとに答えを変える偽の gh の本文。`-f endCursor=c<n>` を受けたら n 番目(0 から)を、カーソルがなければ最初を出す。
function paging(answers: readonly string[]): string {
  const cases = answers
    .map((answer, index) =>
      index === 0 ? "" : `  *"endCursor=c${index}"*)\n${answer}\n  ;;`,
    )
    .filter((text) => text !== "")
    .reverse();
  return [
    `case "$*" in`,
    ...cases,
    `  *)\n${answers[0] ?? ""}\n  ;;`,
    "esac",
  ].join("\n");
}

const PAGE_CAP = 3;

function repositories(command: string, timeoutMs = TIMEOUT_MS) {
  return createGhRepositories({
    command,
    timeoutMs,
    listTimeoutMs: timeoutMs,
    listPageCap: PAGE_CAP,
  });
}

function argsOf(): string[] {
  return readFileSync(join(folder, "args"), "utf8").split("\0").slice(0, -1);
}

// folder はテストごとに変わるので、偽の gh が受けた引数を書く本文は、呼ぶたびに作る。
function recordArgs(): string {
  return `printf '%s\\0' "$@" > "${folder}/args"`;
}

describe("createGhRepositories", () => {
  test("reads every page of the viewer's repositories", async () => {
    const gh = fakeGh(
      paging([
        printing(page([node("acme/web")], "c1")),
        printing(page([node("acme/api"), null])),
      ]),
    );

    const answer = await repositories(gh).listViewerRepositories();

    expect(answer).toEqual({
      ok: true,
      value: {
        viewerLogin: "kumo-labs",
        repositories: [
          {
            githubId: "R_acme/web",
            fullName: "acme/web",
            isPrivate: false,
            isArchived: false,
            permission: "WRITE",
            owner: {
              kind: "organization",
              login: "acme",
              viewerIsMember: true,
            },
          },
          {
            githubId: "R_acme/api",
            fullName: "acme/api",
            isPrivate: false,
            isArchived: false,
            permission: "WRITE",
            owner: {
              kind: "organization",
              login: "acme",
              viewerIsMember: true,
            },
          },
        ],
        truncated: false,
      },
    });
  });

  test("passes the cursor of the previous page as a raw string variable", async () => {
    const gh = fakeGh(
      [
        recordArgs(),
        paging([printing(page([], "c1")), printing(page([]))]),
      ].join("\n"),
    );

    await repositories(gh).listViewerRepositories();

    expect(argsOf().slice(-2)).toEqual(["-f", "endCursor=c1"]);
  });

  test("asks gh for one page at a time", async () => {
    const gh = fakeGh([recordArgs(), printing(page([]))].join("\n"));

    await repositories(gh).listViewerRepositories();

    expect(argsOf()).not.toContain("--paginate");
  });

  test("reads on past a page where an organization blocks the token", async () => {
    const gh = fakeGh(
      paging([
        printing(page([node("acme/web")], "c1")),
        printing(
          {
            ...page([null, node("acme/api")], "c2"),
            errors: [
              {
                type: "FORBIDDEN",
                message: "Resource protected by organization SAML enforcement.",
              },
            ],
          },
          1,
        ),
        printing(page([node("acme/docs")])),
      ]),
    );

    const answer = await repositories(gh).listViewerRepositories();

    expect(
      answer.ok &&
        answer.value.repositories.map((repository) => repository.fullName),
    ).toEqual(["acme/web", "acme/api", "acme/docs"]);
  });

  test("fails the whole list on another error on a later page", async () => {
    const gh = fakeGh(
      paging([
        printing(page([node("acme/web")], "c1")),
        printing(
          {
            errors: [
              { type: "RATE_LIMITED", message: "API rate limit exceeded" },
            ],
          },
          1,
        ),
      ]),
    );

    expect(await repositories(gh).listViewerRepositories()).toEqual({
      ok: false,
      failure: "gh_rate_limited",
    });
  });

  test("shares one time limit across the pages", async () => {
    // 1ページに0.4秒かかる。1回ごとに1秒を渡せば読み切れるが、3ページ目で合わせて1秒を超える。
    const gh = fakeGh(
      [
        "sleep 0.4",
        paging([
          printing(page([], "c1")),
          printing(page([], "c2")),
          printing(page([])),
        ]),
      ].join("\n"),
    );

    expect(
      await repositories(gh, DEADLINE_MS).listViewerRepositories(),
    ).toEqual({
      ok: false,
      failure: "gh_timeout",
    });
  });

  test("stops reading at the page cap", async () => {
    // どのページも次のページを指すので、上限がなければ終わらない。
    const gh = fakeGh(printing(page([node("acme/web")], "c1")));

    const answer = await repositories(gh).listViewerRepositories();

    expect(answer.ok && answer.value.repositories.length).toBe(PAGE_CAP);
  });

  test("reads one page when the page cap is below one", async () => {
    const gh = fakeGh(printing(page([node("acme/web")], "c1")));

    const answer = await createGhRepositories({
      command: gh,
      timeoutMs: TIMEOUT_MS,
      listTimeoutMs: TIMEOUT_MS,
      listPageCap: 0,
    }).listViewerRepositories();

    expect(answer).toEqual({
      ok: true,
      value: {
        viewerLogin: "kumo-labs",
        repositories: [expect.objectContaining({ fullName: "acme/web" })],
        truncated: true,
      },
    });
  });

  test("does not start gh once the list has no time left", async () => {
    const gh = fakeGh([recordArgs(), printing(page([]))].join("\n"));

    await createGhRepositories({
      command: gh,
      timeoutMs: TIMEOUT_MS,
      listTimeoutMs: 0,
      listPageCap: PAGE_CAP,
    }).listViewerRepositories();

    expect(existsSync(join(folder, "args"))).toBe(false);
  });

  test("times out the list once it has no time left", async () => {
    const gh = fakeGh(printing(page([])));

    const answer = await createGhRepositories({
      command: gh,
      timeoutMs: TIMEOUT_MS,
      listTimeoutMs: 0,
      listPageCap: PAGE_CAP,
    }).listViewerRepositories();

    expect(answer).toEqual({ ok: false, failure: "gh_timeout" });
  });

  test("tells that the list was cut off at the page cap", async () => {
    const gh = fakeGh(printing(page([node("acme/web")], "c1")));

    const answer = await repositories(gh).listViewerRepositories();

    expect(answer.ok && answer.value.truncated).toBe(true);
  });

  test("asks for owned and organization repositories on both affiliations", async () => {
    const gh = fakeGh([recordArgs(), printing(page([]))].join("\n"));

    await repositories(gh).listViewerRepositories();

    expect(argsOf().at(-1)).toContain(
      "affiliations: [OWNER, ORGANIZATION_MEMBER], ownerAffiliations: [OWNER, ORGANIZATION_MEMBER]",
    );
  });

  test("reports a blocked answer that carries no data", async () => {
    const gh = fakeGh(
      printing(
        {
          errors: [
            {
              type: "FORBIDDEN",
              message: "Resource protected by organization SAML enforcement.",
            },
          ],
        },
        1,
      ),
    );

    expect(await repositories(gh).listViewerRepositories()).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("gives the list its own time limit", async () => {
    const gh = fakeGh(["sleep 0.5", printing(page([]))].join("\n"));

    const answer = await createGhRepositories({
      command: gh,
      timeoutMs: SHORT_TIMEOUT_MS,
      listTimeoutMs: TIMEOUT_MS,
      listPageCap: PAGE_CAP,
    }).listViewerRepositories();

    expect(answer.ok).toBe(true);
  });

  test("keeps the short time limit for a lookup", async () => {
    const gh = fakeGh("exec sleep 5");

    const answer = await createGhRepositories({
      command: gh,
      timeoutMs: SHORT_TIMEOUT_MS,
      listTimeoutMs: TIMEOUT_MS,
      listPageCap: PAGE_CAP,
    }).findById("R_x");

    expect(answer).toEqual({ ok: false, failure: "gh_timeout" });
  });

  test("reads a user owner", async () => {
    const gh = fakeGh(
      printing(
        page([
          node("kumo-labs/site", {
            owner: { __typename: "User", login: "kumo-labs" },
          }),
        ]),
      ),
    );

    const answer = await repositories(gh).listViewerRepositories();

    expect(answer.ok && answer.value.repositories[0]?.owner).toEqual({
      kind: "user",
      login: "kumo-labs",
    });
  });

  test("passes the id as a raw string variable", async () => {
    const gh = fakeGh(
      [
        recordArgs(),
        printing({ data: { viewer: { login: "me" }, node: node("acme/web") } }),
      ].join("\n"),
    );

    await repositories(gh).findById("R_kgDOabc");

    expect(argsOf().at(-1)).toBe("id=R_kgDOabc");
  });

  test("finds a repository by its id", async () => {
    const gh = fakeGh(
      printing({ data: { viewer: { login: "me" }, node: node("acme/web") } }),
    );

    const answer = await repositories(gh).findById("R_acme/web");

    expect(answer.ok && answer.value.repository?.fullName).toBe("acme/web");
  });

  test.each<[string, unknown, number]>([
    [
      "deleted id",
      {
        data: { viewer: { login: "me" }, node: null },
        errors: [{ type: "NOT_FOUND", message: "Could not resolve to a node" }],
      },
      1,
    ],
    [
      "id of another kind of object",
      { data: { viewer: { login: "me" }, node: {} } },
      0,
    ],
    [
      "organization that blocks the token",
      {
        data: { viewer: { login: "me" }, node: null },
        errors: [
          {
            type: "FORBIDDEN",
            message: "Resource protected by organization SAML enforcement.",
          },
        ],
      },
      1,
    ],
  ])("answers no repository (%s)", async (_case, json, exitCode) => {
    const gh = fakeGh(printing(json, exitCode));

    expect(await repositories(gh).findById("R_x")).toEqual({
      ok: true,
      value: { viewerLogin: "me", repository: null },
    });
  });

  test("reports a name that git would refuse as an unreadable answer", async () => {
    const gh = fakeGh(
      printing({ data: { viewer: { login: "me" }, node: node("acme/..") } }),
    );

    expect(await repositories(gh).findById("R_x")).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("passes the owner and the name as raw string variables", async () => {
    const gh = fakeGh(
      [
        recordArgs(),
        printing({
          data: { viewer: { login: "me" }, repository: node("acme/web") },
        }),
      ].join("\n"),
    );

    await repositories(gh).findByName("acme/web");

    expect(argsOf().slice(-4)).toEqual(["-f", "owner=acme", "-f", "name=web"]);
  });

  test("answers no repository for a missing name", async () => {
    const gh = fakeGh(
      printing(
        {
          data: { viewer: { login: "me" }, repository: null },
          errors: [
            {
              type: "NOT_FOUND",
              message:
                "Could not resolve to a Repository with the name 'acme/nope'.",
            },
          ],
        },
        1,
      ),
    );

    expect(await repositories(gh).findByName("acme/nope")).toEqual({
      ok: true,
      value: { viewerLogin: "me", repository: null },
    });
  });

  test("pins the variables for gh over the user's value", async () => {
    const gh = fakeGh(
      [`printf '%s' "$GH_HOST" > "${folder}/env"`, printing(page([]))].join(
        "\n",
      ),
    );
    const original = process.env.GH_HOST;
    process.env.GH_HOST = "ghe.example.com";
    try {
      await repositories(gh).listViewerRepositories();
    } finally {
      if (original === undefined)
        Reflect.deleteProperty(process.env, "GH_HOST");
      else process.env.GH_HOST = original;
    }

    expect(readFileSync(join(folder, "env"), "utf8")).toBe("github.com");
  });

  test("runs gh in the temporary folder, outside any repository", async () => {
    const gh = fakeGh(
      [`pwd -P > "${folder}/cwd"`, printing(page([]))].join("\n"),
    );

    await repositories(gh).listViewerRepositories();

    expect(readFileSync(join(folder, "cwd"), "utf8")).toBe(
      `${realpathSync(tmpdir())}\n`,
    );
  });

  test.each<[string, string, GhFailure]>([
    ["no login", "exit 4", "gh_unauthenticated"],
    [
      "graphql rate limit",
      `printf '%s' '{"errors":[{"type":"RATE_LIMITED"}]}'\nexit 1`,
      "gh_rate_limited",
    ],
    [
      "network",
      "echo 'error connecting to api.github.com' >&2\nexit 1",
      "gh_network",
    ],
    ["broken answer", "echo '{\"data\":{}}'", "gh_unexpected"],
  ])("reports the failure of the list (%s)", async (_case, body, failure) => {
    const gh = fakeGh(body);

    expect(await repositories(gh).listViewerRepositories()).toEqual({
      ok: false,
      failure,
    });
  });

  test("reports a list that takes too long", async () => {
    const gh = fakeGh("exec sleep 5");

    expect(
      await repositories(gh, DEADLINE_MS).listViewerRepositories(),
    ).toEqual({ ok: false, failure: "gh_timeout" });
  });

  test("reports a missing gh", async () => {
    expect(
      await repositories(join(folder, "missing-gh")).findById("R_x"),
    ).toEqual({ ok: false, failure: "gh_missing" });
  });

  test("reports an unreadable answer for an id", async () => {
    const gh = fakeGh("echo '{}'");

    expect(await repositories(gh).findById("R_x")).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("reports an unreadable answer for a name", async () => {
    const gh = fakeGh("echo '{}'");

    expect(await repositories(gh).findByName("acme/web")).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });
});
