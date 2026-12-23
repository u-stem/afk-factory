import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import type { GhFailure } from "@/server/domain/gh-failure";
import type { GithubActor } from "@/server/domain/github-comment";
import { createGhIssues } from "@/server/infrastructure/gh/gh-issues";

// テストの上限。負荷の下でも、すぐ終わる偽の gh が、何回も呼ばれて間に合う長さにする。
const TIMEOUT_MS = 5000;
const PAGE_CAP = 3;
const MAX_STDOUT_BYTES = 1_000_000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-issues-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

type Answer = {
  readonly json?: unknown;
  readonly stdout?: string;
  readonly exitCode?: number;
  readonly stderr?: string;
};

// 呼ばれた順に、答えを1つずつ出す偽の gh を置き、そのパスを返す。実物の gh とネットワークには出ない。
// 受けた引数は、呼び出しごとに `args-<番号>` へ、ヌル文字で区切って書く。
function fakeGh(answers: readonly Answer[]): string {
  answers.forEach((answer, index) => {
    writeFileSync(
      join(folder, `out-${index + 1}`),
      answer.stdout ?? JSON.stringify(answer.json ?? {}),
    );
    writeFileSync(join(folder, `err-${index + 1}`), answer.stderr ?? "");
    writeFileSync(
      join(folder, `exit-${index + 1}`),
      String(answer.exitCode ?? 0),
    );
  });
  const path = join(folder, "gh");
  placeFakeCommand(
    path,
    [
      `dir='${folder}'`,
      'n=$(cat "$dir/count" 2>/dev/null || echo 0)',
      "n=$((n + 1))",
      'echo "$n" > "$dir/count"',
      'printf \'%s\\0\' "$@" > "$dir/args-$n"',
      'cat "$dir/out-$n"',
      'cat "$dir/err-$n" >&2',
      'exit "$(cat "$dir/exit-$n")"',
    ].join("\n"),
  );
  return path;
}

function calls(): number {
  return existsSync(join(folder, "count"))
    ? Number(readFileSync(join(folder, "count"), "utf8"))
    : 0;
}

function argsOf(call: number): string[] {
  return readFileSync(join(folder, `args-${call}`), "utf8")
    .split("\0")
    .slice(0, -1);
}

function issues(
  command: string,
  overrides: {
    timeoutMs?: number;
    pageCap?: number;
    maxStdoutBytes?: number;
    log?: (message: string) => void;
  } = {},
) {
  return createGhIssues({
    command,
    timeoutMs: overrides.timeoutMs ?? TIMEOUT_MS,
    pageCap: overrides.pageCap ?? PAGE_CAP,
    maxStdoutBytes: overrides.maxStdoutBytes ?? MAX_STDOUT_BYTES,
    log: overrides.log ?? (() => undefined),
  });
}

const USER = { __typename: "User", id: "U_me" };

function issueNode(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    number: 7,
    url: `https://github.com/acme/blog/issues/7`,
    title: "Add search",
    body: "Search the posts.",
    bodyHTML: "<p>Search the posts.</p>",
    author: USER,
    lastEditedAt: null,
    editor: null,
    labels: { nodes: [{ name: "afk-agent" }] },
    timelineItems: {
      pageInfo: { hasPreviousPage: false },
      nodes: [
        {
          __typename: "LabeledEvent",
          createdAt: "2026-12-09T10:00:00Z",
          label: { name: "afk-agent", updatedAt: "2026-12-01T00:00:00Z" },
          actor: USER,
        },
      ],
    },
    userContentEdits: { totalCount: 0, nodes: [] },
    ...overrides,
  };
}

function page(
  nodes: unknown[],
  options: {
    next?: string;
    repository?: Record<string, unknown> | null;
    viewer?: string;
  } = {},
) {
  return {
    data: {
      viewer: { id: options.viewer ?? "U_me" },
      repository:
        options.repository === null
          ? null
          : {
              id: "R_1",
              nameWithOwner: "acme/blog",
              label: { id: "L_1" },
              issues: {
                pageInfo:
                  options.next === undefined
                    ? { hasNextPage: false, endCursor: null }
                    : { hasNextPage: true, endCursor: options.next },
                nodes,
              },
              ...options.repository,
            },
    },
  };
}

async function read(answers: readonly Answer[], label = "afk-agent") {
  return issues(fakeGh(answers)).readLabeledIssues("acme/blog", label);
}

// 出力の上限を超える答え。
const OVERSIZED: Answer = { stdout: "x".repeat(MAX_STDOUT_BYTES + 1) };

// 問い合わせの文から、1ページの件数と、描いた本文を頼んだかを読む。
function shapeOf(call: number) {
  const query = argsOf(call).find((arg) => arg.startsWith("query=")) ?? "";
  return {
    size: Number(/issues\([^)]*first: (\d+)/.exec(query)?.[1]),
    rendered: query.includes(" bodyHTML "),
  };
}

describe("readLabeledIssues with an answer that is too large", () => {
  test("reads the same page again with fewer Issues", async () => {
    const answer = await read([OVERSIZED, { json: page([issueNode("I_1")]) }]);

    expect({ ok: answer.ok, shapes: [shapeOf(1), shapeOf(2)] }).toEqual({
      ok: true,
      shapes: [
        { size: 30, rendered: true },
        { size: 10, rendered: true },
      ],
    });
  });

  test("leaves out the rendered body when one Issue is still too large", async () => {
    const { bodyHTML: _bodyHtml, ...node } = issueNode("I_1");

    const answer = await read([
      OVERSIZED,
      OVERSIZED,
      OVERSIZED,
      OVERSIZED,
      { json: page([node]) },
    ]);

    expect({ last: shapeOf(5), answer }).toEqual({
      last: { size: 1, rendered: false },
      answer: {
        ok: true,
        value: expect.objectContaining({
          issues: [expect.objectContaining({ bodyHtml: null })],
        }),
      },
    });
  });

  test("reads the second page again from the same place", async () => {
    await read([
      { json: page([], { next: "CUR_1" }) },
      OVERSIZED,
      { json: page([]) },
    ]);

    expect({ size: shapeOf(3).size, after: argsOf(3).at(-1) }).toEqual({
      size: 10,
      after: "after=CUR_1",
    });
  });

  test("does not log the same oversized page again in the next round", async () => {
    const logs: string[] = [];
    const small = { json: page([]) };
    const reader = issues(
      fakeGh([OVERSIZED, small, OVERSIZED, small, small, OVERSIZED, small]),
      { log: (message) => logs.push(message) },
    );

    // 3回目の回は、上限に収まる。4回目で、また超える。
    for (let round = 0; round < 4; round += 1) {
      await reader.readLabeledIssues("acme/blog", "afk-agent");
    }

    expect(logs).toEqual(
      Array(2).fill(
        `Stopped gh: the output was larger than ${MAX_STDOUT_BYTES} bytes`,
      ),
    );
  });

  test("reads the next page at the full size again", async () => {
    await read([
      OVERSIZED,
      { json: page([], { next: "CUR_1" }) },
      { json: page([]) },
    ]);

    expect({ size: shapeOf(3).size, after: argsOf(3).at(-1) }).toEqual({
      size: 30,
      after: "after=CUR_1",
    });
  });
});

describe("readLabeledIssues", () => {
  test("gives no author for an Issue of a deleted account", async () => {
    const answer = await read([
      { json: page([issueNode("I_1", { author: null })]) },
    ]);

    expect(answer).toEqual({
      ok: true,
      value: expect.objectContaining({
        issues: [expect.objectContaining({ author: null })],
      }),
    });
  });

  test("returns the viewer and the repository that gh answered", async () => {
    const answer = await read([{ json: page([]) }]);

    expect(answer).toEqual({
      ok: true,
      value: {
        viewerId: "U_me",
        repository: { id: "R_1", fullName: "acme/blog" },
        labelExists: true,
        issues: [],
        truncated: false,
      },
    });
  });

  test("returns an Issue with the events and the edits that it was read with", async () => {
    const node = issueNode("I_1", {
      timelineItems: {
        pageInfo: { hasPreviousPage: false },
        nodes: [
          {
            __typename: "LabeledEvent",
            createdAt: "2026-12-09T10:00:00Z",
            label: { name: "afk-agent", updatedAt: "2026-12-01T00:00:00Z" },
            actor: USER,
          },
          {
            __typename: "RenamedTitleEvent",
            createdAt: "2026-12-09T11:00:00Z",
            actor: { __typename: "User", id: "U_other" },
          },
        ],
      },
      userContentEdits: {
        totalCount: 3,
        nodes: [
          {
            createdAt: "2026-12-09T12:00:00Z",
            editedAt: "2026-12-09T12:00:00Z",
            editor: USER,
          },
        ],
      },
    });

    const answer = await read([{ json: page([node]) }]);

    expect(answer).toEqual({
      ok: true,
      value: expect.objectContaining({
        issues: [
          {
            readable: true,
            id: "I_1",
            number: 7,
            url: "https://github.com/acme/blog/issues/7",
            title: "Add search",
            body: "Search the posts.",
            bodyHtml: "<p>Search the posts.</p>",
            author: { kind: "user", id: "U_me" },
            labels: ["afk-agent"],
            events: [
              {
                kind: "labeled",
                label: "afk-agent",
                at: new Date("2026-12-09T10:00:00Z"),
                actor: { kind: "user", id: "U_me" },
                labelUpdatedAt: new Date("2026-12-01T00:00:00Z"),
              },
              {
                kind: "retitled",
                at: new Date("2026-12-09T11:00:00Z"),
                actor: { kind: "user", id: "U_other" },
              },
            ],
            eventsTruncated: false,
            edits: [
              {
                at: new Date("2026-12-09T12:00:00Z"),
                editor: { kind: "user", id: "U_me" },
              },
            ],
            editsTotal: 3,
            lastEdit: null,
          },
        ],
      }),
    });
  });

  test("passes the repository and the label as variables, never in the query", async () => {
    await read([{ json: page([]) }]);

    const args = argsOf(1);
    const query = args.find((arg) => arg.startsWith("query=")) ?? "";
    expect({
      leadingArgs: args.slice(0, 3),
      owner: args.includes("owner=acme"),
      name: args.includes("name=blog"),
      label: args.includes("label=afk-agent"),
      queryHasLabel: query.includes("afk-agent"),
      queryHasOwner: query.includes("acme"),
      noRawFields: !args.includes("-F"),
    }).toEqual({
      leadingArgs: ["api", "graphql", "-f"],
      owner: true,
      name: true,
      label: true,
      queryHasLabel: false,
      queryHasOwner: false,
      noRawFields: true,
    });
  });

  test("asks for the open Issues with the label, the newest update first", async () => {
    await read([{ json: page([]) }]);

    const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
    expect(query).toContain(
      "issues(labels: [$label], states: OPEN, first: 30, after: $after, orderBy: {field: UPDATED_AT, direction: DESC})",
    );
  });

  test("reports that the label does not exist", async () => {
    const answer = await read([
      { json: page([], { repository: { label: null } }) },
    ]);

    expect(answer).toEqual({
      ok: true,
      value: expect.objectContaining({ labelExists: false }),
    });
  });

  test("returns null for a repository that cannot be read", async () => {
    const answer = await read([
      {
        json: {
          ...page([], { repository: null }),
          errors: [{ type: "NOT_FOUND" }],
        },
        exitCode: 1,
      },
    ]);

    expect(answer).toEqual({ ok: true, value: null });
  });

  test("reads the next page with the cursor", async () => {
    await read([
      { json: page([issueNode("I_1")], { next: "CUR_1" }) },
      { json: page([issueNode("I_2")]) },
    ]);

    expect(argsOf(2)).toContain("after=CUR_1");
  });

  test("joins the pages", async () => {
    const answer = await read([
      { json: page([issueNode("I_1")], { next: "CUR_1" }) },
      { json: page([issueNode("I_2")]) },
    ]);

    expect(answer.ok && answer.value?.issues.map((issue) => issue.id)).toEqual([
      "I_1",
      "I_2",
    ]);
  });

  test("keeps an Issue once when two pages hold it", async () => {
    const answer = await read([
      { json: page([issueNode("I_1")], { next: "CUR_1" }) },
      { json: page([issueNode("I_1")]) },
    ]);

    expect(answer.ok && answer.value?.issues).toHaveLength(1);
  });

  test("stops at the page cap and says that it did not read everything", async () => {
    const answers = [1, 2, 3, 4].map((n) => ({
      json: page([issueNode(`I_${n}`)], { next: `CUR_${n}` }),
    }));

    const answer = await read(answers);

    expect(answer).toEqual({
      ok: true,
      value: expect.objectContaining({ truncated: true }),
    });
    expect(calls()).toBe(PAGE_CAP);
  });

  test("fails when the viewer differs between pages", async () => {
    const answer = await read([
      { json: page([], { next: "CUR_1" }) },
      { json: page([], { viewer: "U_other" }) },
    ]);

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test("fails when the repository differs between pages", async () => {
    const answer = await read([
      { json: page([], { next: "CUR_1" }) },
      { json: page([], { repository: { id: "R_2" } }) },
    ]);

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test.each<[string, unknown, GithubActor | null]>([
    ["a bot", { __typename: "Bot", id: "B_1" }, { kind: "other" }],
    [
      "an organization",
      { __typename: "Organization", id: "O_1" },
      { kind: "other" },
    ],
    ["a user without an id", { __typename: "User" }, { kind: "other" }],
    ["nobody", null, null],
  ])(
    "reads %s as the actor of a label event",
    async (_case, actor, expected) => {
      const node = issueNode("I_1", {
        timelineItems: {
          pageInfo: { hasPreviousPage: false },
          nodes: [
            {
              __typename: "LabeledEvent",
              createdAt: "2026-12-09T10:00:00Z",
              label: { name: "afk-agent", updatedAt: "2026-12-01T00:00:00Z" },
              actor,
            },
          ],
        },
      });

      const answer = await read([{ json: page([node]) }]);

      const [issue] = answer.ok ? (answer.value?.issues ?? []) : [];
      expect(issue?.readable && issue.events[0]?.actor).toEqual(expected);
    },
  );

  test("reads the label of a deleted label as a name that no label has", async () => {
    const node = issueNode("I_1", {
      timelineItems: {
        pageInfo: { hasPreviousPage: false },
        nodes: [
          {
            __typename: "LabeledEvent",
            createdAt: "2026-12-09T10:00:00Z",
            label: null,
            actor: USER,
          },
        ],
      },
    });

    const answer = await read([{ json: page([node]) }]);

    const [issue] = answer.ok ? (answer.value?.issues ?? []) : [];
    expect(issue?.readable && issue.events[0]).toMatchObject({ label: "" });
  });

  test("takes the time of a deleted label event as the time that its label changed", async () => {
    const node = issueNode("I_1", {
      timelineItems: {
        pageInfo: { hasPreviousPage: false },
        nodes: [
          {
            __typename: "LabeledEvent",
            createdAt: "2026-12-09T10:00:00Z",
            label: null,
            actor: USER,
          },
        ],
      },
    });

    const answer = await read([{ json: page([node]) }]);

    const [issue] = answer.ok ? (answer.value?.issues ?? []) : [];
    expect(issue?.readable && issue.events[0]).toEqual(
      expect.objectContaining({
        labelUpdatedAt: new Date("2026-12-09T10:00:00Z"),
      }),
    );
  });

  test("takes the time of the event when the label has no time that it changed", async () => {
    const node = issueNode("I_1", {
      timelineItems: {
        pageInfo: { hasPreviousPage: false },
        nodes: [
          {
            __typename: "LabeledEvent",
            createdAt: "2026-12-09T10:00:00Z",
            label: { name: "afk-agent", updatedAt: null },
            actor: USER,
          },
        ],
      },
    });

    const answer = await read([{ json: page([node]) }]);

    const [issue] = answer.ok ? (answer.value?.issues ?? []) : [];
    expect(issue?.readable && issue.events[0]).toEqual(
      expect.objectContaining({
        label: "afk-agent",
        labelUpdatedAt: new Date("2026-12-09T10:00:00Z"),
      }),
    );
  });

  test("reads the time that the label of an event changed", async () => {
    const node = issueNode("I_1", {
      timelineItems: {
        pageInfo: { hasPreviousPage: false },
        nodes: [
          {
            __typename: "LabeledEvent",
            createdAt: "2026-12-09T10:00:00Z",
            label: { name: "afk-agent", updatedAt: "2026-12-09T11:00:00Z" },
            actor: USER,
          },
        ],
      },
    });

    const answer = await read([{ json: page([node]) }]);

    const [issue] = answer.ok ? (answer.value?.issues ?? []) : [];
    expect(issue?.readable && issue.events[0]).toEqual(
      expect.objectContaining({
        labelUpdatedAt: new Date("2026-12-09T11:00:00Z"),
      }),
    );
  });

  test("says that older events were not read when GitHub has a previous page", async () => {
    const node = issueNode("I_1", {
      timelineItems: {
        pageInfo: { hasPreviousPage: true },
        nodes: [
          {
            __typename: "LabeledEvent",
            createdAt: "2026-12-09T10:00:00Z",
            label: { name: "afk-agent", updatedAt: "2026-12-01T00:00:00Z" },
            actor: USER,
          },
        ],
      },
    });

    const answer = await read([{ json: page([node]) }]);

    const [issue] = answer.ok ? (answer.value?.issues ?? []) : [];
    expect(issue?.readable && issue.eventsTruncated).toBe(true);
  });

  test("asks whether the events have a previous page", async () => {
    await read([{ json: page([]) }]);

    const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
    expect(query).toContain("pageInfo { hasPreviousPage }");
  });

  test("returns an Issue with no page information for its events as unreadable", async () => {
    const node = issueNode("I_1", {
      timelineItems: { nodes: [] },
    });

    const answer = await read([{ json: page([node]) }]);

    expect(answer.ok && answer.value?.issues[0]?.readable).toBe(false);
  });

  test("reads the last edit of the Issue and who made it", async () => {
    const node = issueNode("I_1", {
      lastEditedAt: "2026-12-09T09:55:00Z",
      editor: { __typename: "User", id: "U_other" },
    });

    const answer = await read([{ json: page([node]) }]);

    const [issue] = answer.ok ? (answer.value?.issues ?? []) : [];
    expect(issue?.readable && issue.lastEdit).toEqual({
      at: new Date("2026-12-09T09:55:00Z"),
      editor: { kind: "user", id: "U_other" },
    });
  });

  test("reads a last edit whose editor is not known", async () => {
    const node = issueNode("I_1", {
      lastEditedAt: "2026-12-09T09:55:00Z",
      editor: null,
    });

    const answer = await read([{ json: page([node]) }]);

    const [issue] = answer.ok ? (answer.value?.issues ?? []) : [];
    expect(issue?.readable && issue.lastEdit).toEqual({
      at: new Date("2026-12-09T09:55:00Z"),
      editor: null,
    });
  });

  test("asks for the last edit, its editor and the time that the label changed", async () => {
    await read([{ json: page([]) }]);

    const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
    expect({
      lastEditedAt: query.includes("lastEditedAt editor {"),
      labelUpdatedAt: query.includes("label { name updatedAt }"),
    }).toEqual({ lastEditedAt: true, labelUpdatedAt: true });
  });

  test("takes the later of the time of an edit and the time that it was recorded", async () => {
    const node = issueNode("I_1", {
      userContentEdits: {
        totalCount: 2,
        nodes: [
          {
            createdAt: "2026-12-09T12:00:00Z",
            editedAt: "2026-12-09T12:30:00Z",
            editor: USER,
          },
          {
            createdAt: "2026-12-09T09:00:00Z",
            editedAt: "2026-12-09T08:00:00Z",
            editor: null,
          },
        ],
      },
    });

    const answer = await read([{ json: page([node]) }]);

    const [issue] = answer.ok ? (answer.value?.issues ?? []) : [];
    expect(issue?.readable && issue.edits).toEqual([
      {
        at: new Date("2026-12-09T12:30:00Z"),
        editor: { kind: "user", id: "U_me" },
      },
      { at: new Date("2026-12-09T09:00:00Z"), editor: null },
    ]);
  });

  test("returns an Issue whose details cannot be read as unreadable", async () => {
    const node = issueNode("I_1", { timelineItems: "broken" });

    const answer = await read([{ json: page([node]) }]);

    expect(answer.ok && answer.value?.issues).toEqual([
      {
        readable: false,
        id: "I_1",
        number: 7,
        url: "https://github.com/acme/blog/issues/7",
      },
    ]);
  });

  test("returns an Issue with an event of an unknown kind as unreadable", async () => {
    const node = issueNode("I_1", {
      timelineItems: {
        pageInfo: { hasPreviousPage: false },
        nodes: [
          { __typename: "ClosedEvent", createdAt: "2026-12-09T10:00:00Z" },
        ],
      },
    });

    const answer = await read([{ json: page([node]) }]);

    expect(answer.ok && answer.value?.issues[0]?.readable).toBe(false);
  });

  test("skips an Issue with a URL that is not on GitHub", async () => {
    const node = issueNode("I_1", {
      url: "https://example.com/acme/blog/issues/7",
    });

    const answer = await read([{ json: page([node]) }]);

    expect(answer.ok && answer.value?.issues).toEqual([]);
  });

  test.each([
    ["another repository", "https://github.com/acme/shop/issues/7"],
    ["another owner", "https://github.com/evil/blog/issues/7"],
    ["another number", "https://github.com/acme/blog/issues/8"],
    ["a pull request", "https://github.com/acme/blog/pull/7"],
    ["a trailing path", "https://github.com/acme/blog/issues/7/extra"],
    ["a query string", "https://github.com/acme/blog/issues/7?x=1"],
    ["a plain http scheme", "http://github.com/acme/blog/issues/7"],
    ["a look-alike host", "https://github.com.evil.example/acme/blog/issues/7"],
  ])("skips an Issue with a URL of %s", async (_case, url) => {
    const node = issueNode("I_1", { url });

    const answer = await read([{ json: page([node]) }]);

    expect(answer.ok && answer.value?.issues).toEqual([]);
  });

  test("accepts a URL that differs from the answered name only in case", async () => {
    const node = issueNode("I_1", {
      url: "https://github.com/Acme/Blog/issues/7",
    });

    const answer = await read([{ json: page([node]) }]);

    expect(answer.ok && answer.value?.issues).toHaveLength(1);
  });

  test("skips an Issue that cannot even be told apart, and logs how many", async () => {
    const logs: string[] = [];
    const gh = fakeGh([{ json: page([null, { id: "x" }, issueNode("I_1")]) }]);

    const answer = await issues(gh, {
      log: (message) => logs.push(message),
    }).readLabeledIssues("acme/blog", "afk-agent");

    expect({
      ids: answer.ok && answer.value?.issues.map((issue) => issue.id),
      logs,
    }).toEqual({
      ids: ["I_1"],
      logs: ["Skipped 2 Issue(s) of acme/blog: their shape could not be read"],
    });
  });

  test("fails for an answer in a shape that it does not know", async () => {
    const answer = await read([{ json: { data: { viewer: null } } }]);

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test("fails when the output is larger than the limit at every page size, and logs it", async () => {
    const logs: string[] = [];
    const large = { json: page([issueNode("I_1")]) };
    const gh = fakeGh([large, large, large, large, large]);

    const answer = await issues(gh, {
      maxStdoutBytes: 100,
      log: (message) => logs.push(message),
    }).readLabeledIssues("acme/blog", "afk-agent");

    expect({ answer, logs }).toEqual({
      answer: { ok: false, failure: "gh_unexpected" },
      logs: ["Stopped gh: the output was larger than 100 bytes"],
    });
  });

  test("fails when gh cannot be started", async () => {
    const answer = await issues(join(folder, "missing")).readLabeledIssues(
      "acme/blog",
      "afk-agent",
    );

    expect(answer).toEqual({ ok: false, failure: "gh_missing" });
  });

  test("fails when gh asks for a login", async () => {
    const answer = await read([{ exitCode: 4, stderr: "gh auth login" }]);

    expect(answer).toEqual({ ok: false, failure: "gh_unauthenticated" });
  });

  test("fails when the rate limit is reached", async () => {
    const answer = await read([
      { exitCode: 1, stderr: "API rate limit exceeded" },
    ]);

    expect(answer).toEqual({ ok: false, failure: "gh_rate_limited" });
  });

  test.each([
    ["a full name that is not a full name", "acme", "afk-agent"],
    ["a full name that leaves the folder", "acme/..", "afk-agent"],
    ["a label that starts with a hyphen", "acme/blog", "-agent"],
    ["a label with a line break", "acme/blog", "afk\nagent"],
    ["an empty label", "acme/blog", ""],
    ["a label that is too long", "acme/blog", "a".repeat(51)],
  ])("does not call gh with %s", async (_case, fullName, label) => {
    const gh = fakeGh([{ json: page([]) }]);

    const answer = await issues(gh).readLabeledIssues(fullName, label);

    expect({ answer, calls: calls() }).toEqual({
      answer: { ok: false, failure: "gh_unexpected" },
      calls: 0,
    });
  });
});

describe("createLabel", () => {
  test("creates the label with a fixed color and description, and the name after --", async () => {
    await issues(fakeGh([{}])).createLabel("acme/blog", "afk-agent");

    expect(argsOf(1)).toEqual([
      "label",
      "create",
      "--repo",
      "acme/blog",
      "--color",
      "0075CA",
      "--description",
      "ファクトリーがこのラベルを付けた Issue を作業項目として足します",
      "--",
      "afk-agent",
    ]);
  });

  test("returns created", async () => {
    const answer = await issues(fakeGh([{}])).createLabel(
      "acme/blog",
      "afk-agent",
    );

    expect(answer).toEqual({ ok: true, outcome: "created" });
  });

  test.each([
    [
      "the message of gh",
      'label with name "afk-agent" already exists; use `--force` to update its color and description',
    ],
    ["the code of GitHub", "HTTP 422: Validation Failed\nCode: already_exists"],
  ])("treats %s as a label that exists", async (_case, stderr) => {
    const answer = await issues(fakeGh([{ exitCode: 1, stderr }])).createLabel(
      "acme/blog",
      "afk-agent",
    );

    expect(answer).toEqual({ ok: true, outcome: "exists" });
  });

  test.each([
    ["no permission", "HTTP 403: Resource not accessible by integration"],
    ["a repository that is not found", "HTTP 404: Not Found"],
    ["a name that is not accepted", "HTTP 422: Validation Failed"],
  ])("returns refused for %s", async (_case, stderr) => {
    const answer = await issues(fakeGh([{ exitCode: 1, stderr }])).createLabel(
      "acme/blog",
      "afk-agent",
    );

    expect(answer).toEqual({ ok: false, failure: "refused" });
  });

  test.each<[string, Answer, GhFailure]>([
    ["a login that is needed", { exitCode: 4 }, "gh_unauthenticated"],
    [
      "a rejected token",
      { exitCode: 1, stderr: "HTTP 401: Bad credentials" },
      "gh_unauthenticated",
    ],
    [
      "the rate limit",
      { exitCode: 1, stderr: "API rate limit exceeded" },
      "gh_rate_limited",
    ],
    [
      "a network failure",
      { exitCode: 1, stderr: "error connecting to api.github.com" },
      "gh_network",
    ],
    [
      "a failure of another kind",
      { exitCode: 1, stderr: "boom" },
      "gh_unexpected",
    ],
    ["an exit code of another kind", { exitCode: 2 }, "gh_unexpected"],
  ])("returns the failure for %s", async (_case, answer, failure) => {
    const result = await issues(fakeGh([answer])).createLabel(
      "acme/blog",
      "afk-agent",
    );

    expect(result).toEqual({ ok: false, failure });
  });

  test("returns gh_token_rejected when the token of the environment is rejected", async () => {
    const before = process.env["GH_TOKEN"];
    process.env["GH_TOKEN"] = "token";
    try {
      const answer = await issues(
        fakeGh([{ exitCode: 1, stderr: "HTTP 401: Bad credentials" }]),
      ).createLabel("acme/blog", "afk-agent");

      expect(answer).toEqual({ ok: false, failure: "gh_token_rejected" });
    } finally {
      if (before === undefined) delete process.env["GH_TOKEN"];
      else process.env["GH_TOKEN"] = before;
    }
  });

  test("returns gh_missing when gh cannot be started", async () => {
    const answer = await issues(join(folder, "missing")).createLabel(
      "acme/blog",
      "afk-agent",
    );

    expect(answer).toEqual({ ok: false, failure: "gh_missing" });
  });

  test("does not call gh for a name that gh could read as an option", async () => {
    const gh = fakeGh([{}]);

    const answer = await issues(gh).createLabel("acme/blog", "--force");

    expect({ answer, calls: calls() }).toEqual({
      answer: { ok: false, failure: "refused" },
      calls: 0,
    });
  });

  test("returns gh_timeout when gh does not answer in time", async () => {
    const path = join(folder, "slow-gh");
    placeFakeCommand(path, "sleep 5");

    const answer = await issues(path, { timeoutMs: 200 }).createLabel(
      "acme/blog",
      "afk-agent",
    );

    expect(answer).toEqual({ ok: false, failure: "gh_timeout" });
  });

  test("returns gh_unexpected for output larger than the limit", async () => {
    const gh = fakeGh([{ stdout: "x".repeat(500) }]);

    const answer = await issues(gh, { maxStdoutBytes: 100 }).createLabel(
      "acme/blog",
      "afk-agent",
    );

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });
});

describe("commentOnIssue", () => {
  const COMMENT_OK = JSON.stringify({
    data: {
      addComment: {
        commentEdge: {
          node: {
            id: "IC_posted",
            databaseId: 56,
            url: "https://github.com/acme/blog/issues/7#issuecomment-56",
          },
        },
      },
    },
  });

  // 標準入力も控える偽の gh。コメントは、標準入力の JSON で渡すため。
  function fakeWriter(stdout: string, exitCode = 0): string {
    writeFileSync(join(folder, "out"), stdout);
    const path = join(folder, "gh");
    placeFakeCommand(
      path,
      [
        `dir='${folder}'`,
        'echo x >> "$dir/count"',
        'printf \'%s\\0\' "$@" > "$dir/args"',
        'cat > "$dir/stdin"',
        'cat "$dir/out"',
        `exit ${exitCode}`,
      ].join("\n"),
    );
    return path;
  }

  function sentRequest(): unknown {
    return JSON.parse(readFileSync(join(folder, "stdin"), "utf8"));
  }

  test("writes the body with the id of the Issue as the subject", async () => {
    const command = fakeWriter(COMMENT_OK);

    await issues(command).commentOnIssue({ issueId: "I_kwDO7", body: "Hi" });

    expect(sentRequest()).toMatchObject({
      variables: { subject: "I_kwDO7", body: "Hi" },
    });
  });

  test("asks gh to read the request from the standard input", async () => {
    const command = fakeWriter(COMMENT_OK);

    await issues(command).commentOnIssue({ issueId: "I_kwDO7", body: "Hi" });

    expect(
      readFileSync(join(folder, "args"), "utf8").split("\0").slice(0, -1),
    ).toEqual(["api", "graphql", "--input", "-"]);
  });

  test("returns the written comment", async () => {
    const command = fakeWriter(COMMENT_OK);

    const answer = await issues(command).commentOnIssue({
      issueId: "I_kwDO7",
      body: "Hi",
    });

    expect(answer).toEqual({
      ok: true,
      comment: {
        nodeId: "IC_posted",
        url: "https://github.com/acme/blog/issues/7#issuecomment-56",
      },
    });
  });

  test("does not call gh for an id that is not a node id", async () => {
    const command = fakeWriter(COMMENT_OK);

    await issues(command).commentOnIssue({ issueId: "a b", body: "Hi" });

    expect(existsSync(join(folder, "count"))).toBe(false);
  });

  test("returns that it was rejected when GitHub refuses the comment", async () => {
    const command = fakeWriter(
      JSON.stringify({ errors: [{ type: "FORBIDDEN" }] }),
      1,
    );

    const answer = await issues(command).commentOnIssue({
      issueId: "I_kwDO7",
      body: "Hi",
    });

    expect(answer).toEqual({ ok: false, outcome: "rejected" });
  });
});

describe("closeIssue", () => {
  const CLOSE_OK = JSON.stringify({
    data: { closeIssue: { issue: { id: "I_kwDO7", state: "CLOSED" } } },
  });

  // 標準入力も控える偽の gh。変更は、標準入力の JSON で渡すため。
  function fakeCloser(stdout: string, exitCode = 0, stderr = ""): string {
    writeFileSync(join(folder, "out"), stdout);
    writeFileSync(join(folder, "err"), stderr);
    const path = join(folder, "gh");
    placeFakeCommand(
      path,
      [
        `dir='${folder}'`,
        'echo x >> "$dir/count"',
        'printf \'%s\\0\' "$@" > "$dir/args"',
        'cat > "$dir/stdin"',
        'cat "$dir/out"',
        'cat "$dir/err" >&2',
        `exit ${exitCode}`,
      ].join("\n"),
    );
    return path;
  }

  function sentRequest(): { query: string; variables: unknown } {
    return JSON.parse(readFileSync(join(folder, "stdin"), "utf8"));
  }

  test("closes the Issue with the reason completed", async () => {
    const command = fakeCloser(CLOSE_OK);

    await issues(command).closeIssue("I_kwDO7");

    expect(sentRequest().query).toContain(
      "closeIssue(input: {issueId: $issue, stateReason: COMPLETED})",
    );
  });

  test("passes the id of the Issue as a variable, not in the text of the mutation", async () => {
    const command = fakeCloser(CLOSE_OK);

    await issues(command).closeIssue("I_kwDO7");

    expect(sentRequest()).toMatchObject({ variables: { issue: "I_kwDO7" } });
  });

  test("asks gh to read the request from the standard input", async () => {
    const command = fakeCloser(CLOSE_OK);

    await issues(command).closeIssue("I_kwDO7");

    expect(
      readFileSync(join(folder, "args"), "utf8").split("\0").slice(0, -1),
    ).toEqual(["api", "graphql", "--input", "-"]);
  });

  test("does not take an answer whose state is not CLOSED for a close, and cannot tell", async () => {
    const command = fakeCloser(
      JSON.stringify({
        data: { closeIssue: { issue: { id: "I_kwDO7", state: "OPEN" } } },
      }),
    );

    expect(await issues(command).closeIssue("I_kwDO7")).toEqual({
      ok: false,
      outcome: "unknown",
    });
  });

  test("returns success when the Issue was closed", async () => {
    const command = fakeCloser(CLOSE_OK);

    expect(await issues(command).closeIssue("I_kwDO7")).toEqual({ ok: true });
  });

  test("does not call gh for an id that is not a node id", async () => {
    const command = fakeCloser(CLOSE_OK);

    await issues(command).closeIssue("a b");

    expect(existsSync(join(folder, "count"))).toBe(false);
  });

  test.each([
    [
      "GitHub refuses",
      JSON.stringify({ errors: [{ type: "FORBIDDEN" }] }),
      1,
      "",
      "rejected",
    ],
    [
      "the rate limit is hit",
      JSON.stringify({ errors: [{ type: "RATE_LIMITED" }] }),
      1,
      "",
      "rate_limited",
    ],
    [
      "GitHub fails with an unknown kind of error",
      JSON.stringify({ errors: [{ type: "INTERNAL" }] }),
      1,
      "",
      "unknown",
    ],
    ["the answer cannot be read", "not json", 0, "", "unknown"],
    ["the exit code is of an unknown kind", "", 2, "", "unknown"],
    ["gh asks for a login", "", 4, "", "rejected"],
    [
      "a 4xx comes on the standard error",
      "",
      1,
      "gh: x (HTTP 403)",
      "rejected",
    ],
  ] as const)(
    "returns %s as %s",
    async (_case, stdout, exitCode, stderr, outcome) => {
      const command = fakeCloser(stdout, exitCode, stderr);

      expect(await issues(command).closeIssue("I_kwDO7")).toEqual({
        ok: false,
        outcome,
      });
    },
  );
});

describe("readIssueStates", () => {
  function states(nodes: unknown[]) {
    return { json: { data: { nodes } } };
  }

  test("reads whether each Issue is open or closed", async () => {
    const command = fakeGh([
      states([
        { __typename: "Issue", id: "I_1", state: "OPEN" },
        { __typename: "Issue", id: "I_2", state: "CLOSED" },
      ]),
    ]);

    const answer = await issues(command).readIssueStates(["I_1", "I_2"]);

    expect(answer).toEqual({
      ok: true,
      value: new Map([
        ["I_1", "open"],
        ["I_2", "closed"],
      ]),
    });
  });

  test("passes the IDs as variables with -f, not in the text of the query", async () => {
    const command = fakeGh([states([])]);

    await issues(command).readIssueStates(["I_1", "I_2"]);

    expect(argsOf(1).filter((arg) => arg.startsWith("ids[]="))).toEqual([
      "ids[]=I_1",
      "ids[]=I_2",
    ]);
  });

  test("does not put an ID in the query", async () => {
    const command = fakeGh([states([])]);

    await issues(command).readIssueStates(["I_1"]);

    expect(
      argsOf(1)
        .find((arg) => arg.startsWith("query="))
        ?.includes("I_1"),
    ).toBe(false);
  });

  test("asks for the state of Issues only", async () => {
    const command = fakeGh([states([])]);

    await issues(command).readIssueStates(["I_1"]);

    expect(argsOf(1)).toContain(
      "query=query($ids: [ID!]!) { nodes(ids: $ids) { __typename ... on Issue { id state } } }",
    );
  });

  test("reads in batches of 50 IDs", async () => {
    const command = fakeGh([states([]), states([]), states([])]);
    const ids = Array.from({ length: 120 }, (_, index) => `I_${index}`);

    await issues(command).readIssueStates(ids);

    expect(calls()).toBe(3);
  });

  test("puts the answers of all batches together", async () => {
    const ids = Array.from({ length: 51 }, (_, index) => `I_${index}`);
    const command = fakeGh([
      states(
        ids
          .slice(0, 50)
          .map((id) => ({ __typename: "Issue", id, state: "OPEN" })),
      ),
      states([{ __typename: "Issue", id: "I_50", state: "CLOSED" }]),
    ]);

    const answer = await issues(command).readIssueStates(ids);

    expect(answer.ok && answer.value.size).toBe(51);
  });

  test("does not call gh when there is no ID", async () => {
    const command = fakeGh([]);

    await issues(command).readIssueStates([]);

    expect(calls()).toBe(0);
  });

  test("leaves out a node that is not an Issue", async () => {
    const command = fakeGh([
      states([
        { __typename: "PullRequest", id: "PR_1" },
        { __typename: "Issue", id: "I_2", state: "CLOSED" },
      ]),
    ]);

    const answer = await issues(command).readIssueStates(["PR_1", "I_2"]);

    expect(answer.ok && [...answer.value.keys()]).toEqual(["I_2"]);
  });

  test("leaves out an Issue that GitHub could not find", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: {
            nodes: [null, { __typename: "Issue", id: "I_2", state: "OPEN" }],
          },
          errors: [{ type: "NOT_FOUND", path: ["nodes", 0] }],
        },
      },
    ]);

    const answer = await issues(command).readIssueStates(["I_1", "I_2"]);

    expect(answer.ok && [...answer.value.keys()]).toEqual(["I_2"]);
  });

  test("reads the other Issues when GitHub refuses one", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: {
            nodes: [
              null,
              { __typename: "Issue", id: "I_2", state: "OPEN" },
              null,
            ],
          },
          errors: [
            { type: "FORBIDDEN", path: ["nodes", 0] },
            { type: "NOT_FOUND", path: ["nodes", 2] },
          ],
        },
      },
    ]);

    expect(
      await issues(command).readIssueStates(["I_1", "I_2", "I_3"]),
    ).toEqual({ ok: true, value: new Map([["I_2", "open"]]) });
  });

  test("leaves out an Issue with a state that it does not know", async () => {
    const command = fakeGh([
      states([{ __typename: "Issue", id: "I_1", state: "MERGED" }]),
    ]);

    const answer = await issues(command).readIssueStates(["I_1"]);

    expect(answer.ok && answer.value.size).toBe(0);
  });

  test("fails for an answer in a shape that it does not know", async () => {
    const command = fakeGh([{ json: { data: {} } }]);

    expect(await issues(command).readIssueStates(["I_1"])).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails for an ID that is not a node ID", async () => {
    const command = fakeGh([states([])]);

    expect(await issues(command).readIssueStates(["a b"])).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails when gh asks for a login", async () => {
    const command = fakeGh([{ exitCode: 4, stderr: "gh auth login" }]);

    expect(await issues(command).readIssueStates(["I_1"])).toEqual({
      ok: false,
      failure: "gh_unauthenticated",
    });
  });
});

describe("readIssueChanges", () => {
  const OTHER = { __typename: "User", id: "U_other" };
  const BOT = { __typename: "Bot", id: "B_1" };
  const MARKER = "<!-- afk-factory -->";

  function meta(nodes: unknown[], viewer = "U_me") {
    return { json: { data: { viewer: { id: viewer }, nodes } } };
  }

  function changeNode(id: string, overrides: Record<string, unknown> = {}) {
    return {
      __typename: "Issue",
      id,
      lastEditedAt: null,
      userContentEdits: { nodes: [] },
      comments: { nodes: [] },
      ...overrides,
    };
  }

  function comment(
    id: string,
    createdAt: string,
    author: unknown = OTHER,
  ): Record<string, unknown> {
    return { id, createdAt, author };
  }

  function bodies(entries: readonly [string, string][]) {
    return {
      json: {
        data: {
          nodes: entries.map(([id, body]) => ({
            __typename: "IssueComment",
            id,
            body,
          })),
        },
      },
    };
  }

  // 起点は、足した後の時刻より前にする。
  const SINCE = new Date("2026-12-10T00:00:00Z");

  function want(ids: readonly string[], since = SINCE) {
    return ids.map((id) => ({ id, since }));
  }

  async function factsOf(command: string, since = SINCE) {
    const id = "I_1";
    const answer = await issues(command).readIssueChanges(want([id], since));
    if (!answer.ok) throw new Error(`failed: ${answer.failure}`);
    return answer.value.get(id);
  }

  test("reads the time of the last edit of the body", async () => {
    const command = fakeGh([
      meta([changeNode("I_1", { lastEditedAt: "2026-12-10T09:00:00Z" })]),
    ]);

    expect((await factsOf(command))?.bodyEditedAt).toEqual(
      new Date("2026-12-10T09:00:00Z"),
    );
  });

  test("reads the later of the record of the edit and the time that was edited", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          userContentEdits: {
            nodes: [
              {
                createdAt: "2026-12-10T09:00:00Z",
                editedAt: "2026-12-10T09:30:00Z",
              },
            ],
          },
        }),
      ]),
    ]);

    expect((await factsOf(command))?.bodyEditedAt).toEqual(
      new Date("2026-12-10T09:30:00Z"),
    );
  });

  test("reads the later of the last edit of the Issue and the record of the edit", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          lastEditedAt: "2026-12-10T10:00:00Z",
          userContentEdits: {
            nodes: [{ createdAt: "2026-12-10T09:00:00Z", editedAt: null }],
          },
        }),
      ]),
    ]);

    expect((await factsOf(command))?.bodyEditedAt).toEqual(
      new Date("2026-12-10T10:00:00Z"),
    );
  });

  test("reads no edit for a body that was never edited", async () => {
    const command = fakeGh([meta([changeNode("I_1")])]);

    expect((await factsOf(command))?.bodyEditedAt).toBeNull();
  });

  test("reads the time of a comment of someone else", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: { nodes: [comment("C_1", "2026-12-10T09:00:00Z")] },
        }),
      ]),
    ]);

    expect((await factsOf(command))?.commentTimes).toEqual([
      new Date("2026-12-10T09:00:00Z"),
    ]);
  });

  test("does not ask for the body when no comment is of the viewer", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: { nodes: [comment("C_1", "2026-12-10T09:00:00Z")] },
        }),
      ]),
    ]);

    await factsOf(command);

    expect(calls()).toBe(1);
  });

  test("counts a plain comment of the viewer", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [comment("C_1", "2026-12-10T09:00:00Z", USER)],
          },
        }),
      ]),
      bodies([["C_1", "Please also handle the empty query."]]),
    ]);

    expect((await factsOf(command))?.commentTimes).toEqual([
      new Date("2026-12-10T09:00:00Z"),
    ]);
  });

  test("leaves out a comment of the factory", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [comment("C_1", "2026-12-10T09:00:00Z", USER)],
          },
        }),
      ]),
      bodies([["C_1", `${MARKER}\nafk-factory added this Issue.`]]),
    ]);

    expect((await factsOf(command))?.commentTimes).toEqual([]);
  });

  test("counts a comment of someone else that starts with the marker", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: { nodes: [comment("C_1", "2026-12-10T09:00:00Z")] },
        }),
      ]),
    ]);

    expect((await factsOf(command))?.commentTimes).toHaveLength(1);
  });

  test("counts a comment of a bot", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [comment("C_1", "2026-12-10T09:00:00Z", BOT)],
          },
        }),
      ]),
    ]);

    expect((await factsOf(command))?.commentTimes).toHaveLength(1);
  });

  test("counts a comment of a user that is gone", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [comment("C_1", "2026-12-10T09:00:00Z", null)],
          },
        }),
      ]),
    ]);

    expect((await factsOf(command))?.commentTimes).toHaveLength(1);
  });

  test("asks for the bodies of the comments of the viewer only", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [
              comment("C_1", "2026-12-10T09:00:00Z", OTHER),
              comment("C_2", "2026-12-10T09:01:00Z", USER),
              comment("C_3", "2026-12-10T09:02:00Z", USER),
            ],
          },
        }),
      ]),
      bodies([
        ["C_2", "one"],
        ["C_3", MARKER],
      ]),
    ]);

    await factsOf(command);

    expect(argsOf(2).filter((arg) => arg.startsWith("ids[]="))).toEqual([
      "ids[]=C_2",
      "ids[]=C_3",
    ]);
  });

  test("does not count a comment of the viewer that was deleted while it read the bodies", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [comment("C_1", "2026-12-10T09:00:00Z", USER)],
          },
        }),
      ]),
      bodies([]),
    ]);

    expect((await factsOf(command))?.commentTimes).toEqual([]);
  });

  test("does not give back any text of a body", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [comment("C_1", "2026-12-10T09:00:00Z", USER)],
          },
        }),
      ]),
      bodies([["C_1", "SECRET-WORDS of the comment"]]),
    ]);

    expect(JSON.stringify(await factsOf(command))).not.toContain("SECRET");
  });

  test("does not ask for any text or name in the first query", async () => {
    const command = fakeGh([meta([])]);

    await issues(command).readIssueChanges(want(["I_1"]));

    const query = argsOf(1).find((arg) => arg.startsWith("query=")) ?? "";
    expect(query).not.toMatch(/\bbody\b|\blogin\b|\bname\b|\btitle\b/);
  });

  test("asks for the body of the comments only in the second query", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [comment("C_1", "2026-12-10T09:00:00Z", USER)],
          },
        }),
      ]),
      bodies([["C_1", "x"]]),
    ]);

    await factsOf(command);

    expect(argsOf(2).find((arg) => arg.startsWith("query="))).toContain(
      "... on IssueComment { id body }",
    );
  });

  test("passes the IDs as variables with -f, not in the text of the query", async () => {
    const command = fakeGh([meta([])]);

    await issues(command).readIssueChanges(want(["I_1", "I_2"]));

    expect(
      argsOf(1)
        .filter((arg) => !arg.startsWith("query="))
        .filter((arg) => arg.startsWith("ids[]=")),
    ).toEqual(["ids[]=I_1", "ids[]=I_2"]);
  });

  test("does not put an ID in the query", async () => {
    const command = fakeGh([meta([])]);

    await issues(command).readIssueChanges(want(["I_1"]));

    expect(
      argsOf(1)
        .find((arg) => arg.startsWith("query="))
        ?.includes("I_1"),
    ).toBe(false);
  });

  test("reads in batches of 20 Issues", async () => {
    const command = fakeGh([meta([]), meta([]), meta([])]);
    const ids = Array.from({ length: 41 }, (_, index) => `I_${index}`);

    await issues(command).readIssueChanges(want(ids));

    expect(calls()).toBe(3);
  });

  test("puts the answers of all batches together", async () => {
    const ids = Array.from({ length: 21 }, (_, index) => `I_${index}`);
    const command = fakeGh([
      meta(ids.slice(0, 20).map((id) => changeNode(id))),
      meta([changeNode("I_20")]),
    ]);

    const answer = await issues(command).readIssueChanges(want(ids));

    expect(answer.ok && answer.value.size).toBe(21);
  });

  test("does not call gh when there is no ID", async () => {
    const command = fakeGh([]);

    await issues(command).readIssueChanges(want([]));

    expect(calls()).toBe(0);
  });

  test("leaves out a node that is not an Issue", async () => {
    const command = fakeGh([
      meta([{ __typename: "PullRequest", id: "PR_1" }, changeNode("I_2")]),
    ]);

    const answer = await issues(command).readIssueChanges(
      want(["PR_1", "I_2"]),
    );

    expect(answer.ok && [...answer.value.keys()]).toEqual(["I_2"]);
  });

  test("leaves out an Issue that GitHub could not find", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: { viewer: { id: "U_me" }, nodes: [null, changeNode("I_2")] },
          errors: [{ type: "NOT_FOUND", path: ["nodes", 0] }],
        },
      },
    ]);

    const answer = await issues(command).readIssueChanges(want(["I_1", "I_2"]));

    expect(answer.ok && [...answer.value.keys()]).toEqual(["I_2"]);
  });

  test("reads the other Issues when GitHub refuses one, without a log", async () => {
    const logs: string[] = [];
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: {
            viewer: { id: "U_me" },
            nodes: [
              null,
              changeNode("I_2", { lastEditedAt: "2026-12-10T09:00:00Z" }),
              null,
            ],
          },
          errors: [
            { type: "FORBIDDEN", path: ["nodes", 0] },
            { type: "NOT_FOUND", path: ["nodes", 2] },
          ],
        },
      },
    ]);

    expect(
      await issues(command, {
        log: (message) => logs.push(message),
      }).readIssueChanges(want(["I_1", "I_2", "I_3"])),
    ).toEqual({
      ok: true,
      value: new Map([
        [
          "I_2",
          { bodyEditedAt: new Date("2026-12-10T09:00:00Z"), commentTimes: [] },
        ],
      ]),
    });
    expect(logs).toEqual([]);
  });

  test("leaves out an Issue when GitHub refuses one of its fields", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: {
            viewer: { id: "U_me" },
            nodes: [changeNode("I_1"), changeNode("I_2")],
          },
          errors: [{ type: "FORBIDDEN", path: ["nodes", 0, "lastEditedAt"] }],
        },
      },
    ]);

    const answer = await issues(command).readIssueChanges(want(["I_1", "I_2"]));

    expect(answer.ok && [...answer.value.keys()]).toEqual(["I_2"]);
  });

  test("does not log an Issue whose shape it cannot read because GitHub refused a field", async () => {
    const logs: string[] = [];
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: {
            viewer: { id: "U_me" },
            nodes: [changeNode("I_1", { comments: null }), changeNode("I_2")],
          },
          errors: [{ type: "FORBIDDEN", path: ["nodes", 0, "comments"] }],
        },
      },
    ]);

    const answer = await issues(command, {
      log: (message) => logs.push(message),
    }).readIssueChanges(want(["I_1", "I_2"]));

    expect(answer.ok && [...answer.value.keys()]).toEqual(["I_2"]);
    expect(logs).toEqual([]);
  });

  // 自分のコメントを1つずつ持つ2つの Issue。本文の問い合わせは、`errors` の誤りと、1つ目が null の答えを返す。
  function firstBodyMissing(...errors: unknown[]) {
    return fakeGh([
      meta(
        ["1", "2"].map((n) =>
          changeNode(`I_${n}`, {
            comments: {
              nodes: [comment(`C_${n}`, "2026-12-10T09:00:00Z", USER)],
            },
          }),
        ),
      ),
      {
        exitCode: 1,
        json: {
          data: {
            nodes: [
              null,
              { __typename: "IssueComment", id: "C_2", body: "plain" },
            ],
          },
          errors,
        },
      },
    ]);
  }

  test("leaves out only the Issue whose comment GitHub refuses to show", async () => {
    const command = firstBodyMissing({
      type: "FORBIDDEN",
      path: ["nodes", 0],
    });

    expect(
      await issues(command).readIssueChanges(want(["I_1", "I_2"])),
    ).toEqual({
      ok: true,
      value: new Map([
        [
          "I_2",
          {
            bodyEditedAt: null,
            commentTimes: [new Date("2026-12-10T09:00:00Z")],
          },
        ],
      ]),
    });
  });

  test("finds a refused comment next to an error whose place it cannot read", async () => {
    const command = firstBodyMissing(
      { type: "NOT_FOUND", path: null },
      { type: "FORBIDDEN", path: ["nodes", 0] },
    );

    const answer = await issues(command).readIssueChanges(want(["I_1", "I_2"]));

    expect(answer.ok && [...answer.value.keys()]).toEqual(["I_2"]);
  });

  test("does not count a comment that is gone, and keeps its Issue", async () => {
    const command = firstBodyMissing({
      type: "NOT_FOUND",
      path: ["nodes", 0],
    });

    const answer = await issues(command).readIssueChanges(want(["I_1", "I_2"]));

    expect(answer.ok && answer.value.get("I_1")?.commentTimes).toEqual([]);
    expect(answer.ok && answer.value.size).toBe(2);
  });

  test("leaves out every Issue of the comments when a refusal does not say where it is", async () => {
    const command = firstBodyMissing({ type: "FORBIDDEN" });

    const answer = await issues(command).readIssueChanges(want(["I_1", "I_2"]));

    expect(answer.ok && answer.value.size).toBe(0);
  });

  test("leaves out an Issue in a shape that it does not know", async () => {
    const command = fakeGh([
      meta([changeNode("I_1", { comments: "many" }), changeNode("I_2")]),
    ]);

    const answer = await issues(command).readIssueChanges(want(["I_1", "I_2"]));

    expect(answer.ok && [...answer.value.keys()]).toEqual(["I_2"]);
  });

  test("fails for an answer in a shape that it does not know", async () => {
    const command = fakeGh([{ json: { data: {} } }]);

    expect(await issues(command).readIssueChanges(want(["I_1"]))).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails for an ID that is not a node ID", async () => {
    const command = fakeGh([meta([])]);

    expect(await issues(command).readIssueChanges(want(["a b"]))).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails when gh asks for a login", async () => {
    const command = fakeGh([{ exitCode: 4, stderr: "gh auth login" }]);

    expect(await issues(command).readIssueChanges(want(["I_1"]))).toEqual({
      ok: false,
      failure: "gh_unauthenticated",
    });
  });

  test("leaves out a node of the bodies that is not a comment", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [comment("C_1", "2026-12-10T09:00:00Z", USER)],
          },
        }),
      ]),
      { json: { data: { nodes: [null] } } },
    ]);

    expect((await factsOf(command))?.commentTimes).toEqual([]);
  });

  test("reads the edit time of the first edit, which GitHub records twice", async () => {
    // 最初の編集は、記録が2つ付く。1つは新しい文の編集の時刻で、もう1つは元の文の記録である。元の文の記録の編集時刻は、Issue を作った時刻である。
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          lastEditedAt: "2026-12-10T09:00:00Z",
          userContentEdits: {
            nodes: [
              {
                createdAt: "2026-12-10T09:00:00Z",
                editedAt: "2026-12-10T09:00:00Z",
              },
              {
                createdAt: "2026-12-10T09:00:00Z",
                editedAt: "2026-12-01T00:00:00Z",
              },
            ],
          },
        }),
      ]),
    ]);

    expect((await factsOf(command))?.bodyEditedAt).toEqual(
      new Date("2026-12-10T09:00:00Z"),
    );
  });

  test("reads the edit time from the records alone, never later than the real edit", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          userContentEdits: {
            nodes: [
              {
                createdAt: "2026-12-10T09:00:00Z",
                editedAt: "2026-12-10T09:00:00Z",
              },
              {
                createdAt: "2026-12-10T09:00:00Z",
                editedAt: "2026-12-01T00:00:00Z",
              },
            ],
          },
        }),
      ]),
    ]);

    expect((await factsOf(command))?.bodyEditedAt).toEqual(
      new Date("2026-12-10T09:00:00Z"),
    );
  });

  test("reads no edit for a change of the title alone, which leaves no edit time", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          lastEditedAt: null,
          userContentEdits: { nodes: [] },
        }),
      ]),
    ]);

    expect((await factsOf(command))?.bodyEditedAt).toBeNull();
  });

  test("asks for the bodies of the comments of the viewer after the starting point only", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [
              comment("C_old", "2026-12-09T09:00:00Z", USER),
              comment("C_notice", "2026-12-10T09:00:00Z", USER),
            ],
          },
        }),
      ]),
      bodies([["C_notice", `${MARKER}\nadded`]]),
    ]);

    await factsOf(command);

    expect(argsOf(2).filter((arg) => arg.startsWith("ids[]="))).toEqual([
      "ids[]=C_notice",
    ]);
  });

  test("leaves out the notice of the factory that was written after the item was added", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [
              comment("C_notice", "2026-12-10T00:00:05Z", USER),
              comment("C_other", "2026-12-10T01:00:00Z", OTHER),
            ],
          },
        }),
      ]),
      bodies([["C_notice", `${MARKER}\nafk-factory added this Issue.`]]),
    ]);

    expect((await factsOf(command))?.commentTimes).toEqual([
      new Date("2026-12-10T01:00:00Z"),
    ]);
  });

  test("does not ask for any body when the comments of the viewer are not after the starting point", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [
              comment("C_1", "2026-12-09T09:00:00Z", USER),
              comment("C_2", "2026-12-10T00:00:00Z", USER),
            ],
          },
        }),
      ]),
    ]);

    await factsOf(command);

    expect(calls()).toBe(1);
  });

  test("leaves out the comments of the viewer that are not after the starting point", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [
              comment("C_1", "2026-12-09T09:00:00Z", USER),
              comment("C_2", "2026-12-10T00:00:00Z", USER),
            ],
          },
        }),
      ]),
    ]);

    expect((await factsOf(command))?.commentTimes).toEqual([]);
  });

  test("uses the starting point of each Issue", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [comment("C_1", "2026-12-10T09:00:00Z", USER)],
          },
        }),
        changeNode("I_2", {
          comments: {
            nodes: [comment("C_2", "2026-12-10T09:00:00Z", USER)],
          },
        }),
      ]),
      bodies([["C_1", "plain"]]),
    ]);

    await issues(command).readIssueChanges([
      { id: "I_1", since: new Date("2026-12-10T00:00:00Z") },
      { id: "I_2", since: new Date("2026-12-11T00:00:00Z") },
    ]);

    expect(argsOf(2).filter((arg) => arg.startsWith("ids[]="))).toEqual([
      "ids[]=C_1",
    ]);
  });

  test("leaves out an Issue that it did not ask for", async () => {
    const command = fakeGh([meta([changeNode("I_9")])]);

    const answer = await issues(command).readIssueChanges(want(["I_1"]));

    expect(answer.ok && answer.value.size).toBe(0);
  });

  test("logs the number of the Issues whose shape it could not read, without any text", async () => {
    const logs: string[] = [];
    const command = fakeGh([
      meta([
        changeNode("I_1", { comments: "many" }),
        changeNode("I_2", { lastEditedAt: 5 }),
        changeNode("I_3"),
      ]),
    ]);

    await issues(command, {
      log: (message) => logs.push(message),
    }).readIssueChanges(want(["I_1", "I_2", "I_3"]));

    expect(logs).toEqual([
      "Skipped 2 Issue(s) in the change check: their shape could not be read",
    ]);
  });

  test("logs nothing for an Issue that is gone, or a node that is not an Issue", async () => {
    const logs: string[] = [];
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: {
            viewer: { id: "U_me" },
            nodes: [null, { __typename: "PullRequest", id: "PR_1" }],
          },
          errors: [{ type: "NOT_FOUND", path: ["nodes", 0] }],
        },
      },
    ]);

    await issues(command, {
      log: (message) => logs.push(message),
    }).readIssueChanges(want(["I_1", "PR_1"]));

    expect(logs).toEqual([]);
  });

  test("fails when the bodies cannot be read", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [comment("C_1", "2026-12-10T09:00:00Z", USER)],
          },
        }),
      ]),
      { exitCode: 4, stderr: "gh auth login" },
    ]);

    expect(await issues(command).readIssueChanges(want(["I_1"]))).toEqual({
      ok: false,
      failure: "gh_unauthenticated",
    });
  });

  test("fails when the answer with the bodies is in a shape that it does not know", async () => {
    const command = fakeGh([
      meta([
        changeNode("I_1", {
          comments: {
            nodes: [comment("C_1", "2026-12-10T09:00:00Z", USER)],
          },
        }),
      ]),
      { json: { data: {} } },
    ]);

    expect(await issues(command).readIssueChanges(want(["I_1"]))).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("reads the bodies in batches of 50 comments", async () => {
    const nodes = Array.from({ length: 51 }, (_, index) =>
      comment(`C_${index}`, "2026-12-10T09:00:00Z", USER),
    );
    const command = fakeGh([
      meta([changeNode("I_1", { comments: { nodes } })]),
      bodies([]),
      bodies([]),
    ]);

    await factsOf(command);

    expect(calls()).toBe(3);
  });

  test("finds the Issue of a comment that GitHub refuses in the second batch", async () => {
    const nodes = Array.from({ length: 50 }, (_, index) =>
      comment(`C_${index}`, "2026-12-10T09:00:00Z", USER),
    );
    const command = fakeGh([
      meta([
        changeNode("I_1", { comments: { nodes } }),
        changeNode("I_2", {
          comments: { nodes: [comment("C_50", "2026-12-10T09:00:00Z", USER)] },
        }),
      ]),
      bodies(nodes.map((_, index) => [`C_${index}`, "plain"])),
      {
        exitCode: 1,
        json: {
          data: { nodes: [null] },
          errors: [{ type: "FORBIDDEN", path: ["nodes", 0] }],
        },
      },
    ]);

    const answer = await issues(command).readIssueChanges(want(["I_1", "I_2"]));

    expect(argsOf(3).filter((arg) => arg.startsWith("ids[]="))).toEqual([
      "ids[]=C_50",
    ]);
    expect(answer.ok && [...answer.value.keys()]).toEqual(["I_1"]);
    expect(answer.ok && answer.value.get("I_1")?.commentTimes).toHaveLength(50);
  });
});
