import { describe, expect, test } from "bun:test";

import { UNREADABLE } from "@/server/domain/ci-exposure";
import type { GraphqlAnswer } from "@/server/infrastructure/gh/gh-outcome";
import {
  MAX_WORKFLOW_BYTES,
  MAX_WORKFLOW_FILES,
  parseWorkflow,
  readWorkflows,
} from "@/server/infrastructure/gh/gh-workflow-files";

describe("parseWorkflow", () => {
  test.each([
    ["a string", "on: pull_request_target\n", ["pull_request_target"]],
    ["a list", "on: [push, workflow_run]\n", ["push", "workflow_run"]],
    [
      "a table",
      "on:\n  status:\n  push:\n    branches: [main]\n",
      ["status", "push"],
    ],
    ["on kept as a key, not true", "on: check_run\n", ["check_run"]],
    ["a cyclic alias elsewhere", "loop: &a [*a]\non: push\n", ["push"]],
  ])("reads the triggers (%s)", (_case, text, expected) => {
    expect(parseWorkflow(text)).toEqual({
      triggers: expected,
      writePermissions: [],
    });
  });

  test.each([
    ["not YAML", "on: [\n"],
    ["a list at the top", "- on: push\n"],
    ["a string at the top", "push\n"],
    ["nothing", ""],
    ["several documents", "on: push\n---\non: status\n"],
    ["no on", "name: ci\n"],
    ["on of another shape", "on: 1\n"],
    ["a list with a table", "on: [push, {a: 1}]\n"],
    ["permissions of a list", "on: push\npermissions: [contents]\n"],
    ["permissions of null", "on: push\npermissions:\n"],
    ["a permission value of a number", "on: push\npermissions:\n  a: 1\n"],
    ["a permission value of a list", "on: push\npermissions:\n  a: [x]\n"],
    ["jobs of a list", "on: push\njobs: [a]\n"],
    ["jobs of a string", "on: push\njobs: a\n"],
    ["a job of a string", "on: push\njobs:\n  a: build\n"],
    ["a job of null", "on: push\njobs:\n  a:\n"],
    [
      "permissions of a job of a list",
      "on: push\njobs:\n  a:\n    permissions: [contents]\n",
    ],
    [
      "a permission value of a job of a number",
      "on: push\njobs:\n  a:\n    permissions:\n      contents: 1\n",
    ],
    [
      "a permission scope of __proto__",
      "on: push\npermissions:\n  __proto__: 1\n",
    ],
    ["an empty permission scope", 'on: push\npermissions:\n  "": write\n'],
    [
      "an empty permission scope of a job",
      'on: push\njobs:\n  a:\n    permissions:\n      "": write\n',
    ],
    ["Permissions at the top", "on: push\nPermissions: write-all\n"],
    ["PERMISSIONS at the top", "on: push\nPERMISSIONS:\n  contents: write\n"],
    ["Jobs at the top", "on: push\nJobs:\n  a:\n    permissions: write-all\n"],
    ["JOBS at the top", "on: push\nJOBS: {}\n"],
    [
      "Permissions in a job",
      "on: push\njobs:\n  a:\n    Permissions: write-all\n",
    ],
    [
      "PERMISSIONS in a job",
      "on: push\njobs:\n  a:\n    PERMISSIONS:\n      contents: write\n",
    ],
  ])("cannot read the workflow (%s)", (_case, text) => {
    expect(parseWorkflow(text)).toBe(UNREADABLE);
  });

  test("reads a workflow without jobs as one without permissions", () => {
    expect(parseWorkflow("on: push\n")).toEqual({
      triggers: ["push"],
      writePermissions: [],
    });
  });

  test.each([
    ["a top-level map", "permissions:\n  contents: write\n", ["contents"]],
    [
      "write only among the values",
      "permissions:\n  contents: read\n  issues: write\n  actions: none\n",
      ["issues"],
    ],
    ["id-token", "permissions:\n  id-token: write\n", ["id-token"]],
    ["write-all", "permissions: write-all\n", ["write-all"]],
    ["read-all", "permissions: read-all\n", []],
    ["an empty map", "permissions: {}\n", []],
    ["read values", "permissions:\n  contents: read\n", []],
    [
      "a job",
      "jobs:\n  build:\n    permissions:\n      packages: write\n",
      ["packages"],
    ],
    [
      "a job with write-all",
      "jobs:\n  build:\n    permissions: write-all\n",
      ["write-all"],
    ],
    [
      "a job that calls a reusable workflow",
      "jobs:\n  call:\n    uses: ./.github/workflows/b.yml\n    permissions:\n      contents: write\n",
      ["contents"],
    ],
    [
      "the top level and the jobs in the file order, without duplicates",
      "permissions:\n  contents: write\njobs:\n  a:\n    permissions:\n      packages: write\n      contents: write\n  b:\n    permissions:\n      issues: write\n      packages: write\n",
      ["contents", "packages", "issues"],
    ],
    [
      "a job that has no permissions",
      "jobs:\n  a:\n    runs-on: ubuntu-latest\n",
      [],
    ],
    [
      "a job permission that lowers the top level",
      "permissions:\n  contents: write\njobs:\n  a:\n    permissions:\n      contents: read\n",
      ["contents"],
    ],
    [
      "a string that spells the unreadable marker",
      "permissions: unreadable\n",
      [],
    ],
    ["Write in a map", "permissions:\n  contents: Write\n", ["contents"]],
    ["WRITE in a map", "permissions:\n  contents: WRITE\n", ["contents"]],
    ["Write-All", "permissions: Write-All\n", ["write-all"]],
    [
      "WRITE-ALL in a job",
      "jobs:\n  a:\n    permissions: WRITE-ALL\n",
      ["write-all"],
    ],
    ["a quoted write", 'permissions:\n  contents: "write"\n', ["contents"]],
    [
      "a job named __proto__",
      "jobs:\n  __proto__:\n    permissions: write-all\n",
      ["write-all"],
    ],
    [
      "a merge key that carries permissions into a job",
      "x-base: &base\n  permissions:\n    contents: write\njobs:\n  a:\n    <<: *base\n    runs-on: ubuntu-latest\n",
      ["contents"],
    ],
  ])("reads the write permissions (%s)", (_case, body, expected) => {
    expect(parseWorkflow(`on: push\n${body}`)).toEqual({
      triggers: ["push"],
      writePermissions: expected,
    });
  });
});

// 木の項目の答え。値は上書きできる。
function entry(name: string, overrides: Record<string, unknown> = {}) {
  return {
    name,
    type: "blob",
    mode: 33188,
    object: { oid: `oid-${name}`, byteSize: 20, isBinary: false },
    ...overrides,
  };
}

function entriesAnswer(entries: readonly unknown[]): GraphqlAnswer {
  return { ok: true, body: { data: { repository: { object: { entries } } } } };
}

// 中身の答え。問い合わせの変数の ID から、`texts` の中身を引いて返す。
function contentsOf(
  texts: Readonly<Record<string, unknown>>,
): (variables: Readonly<Record<string, string>>) => GraphqlAnswer {
  return (variables) => ({
    ok: true,
    body: {
      data: {
        repository: Object.fromEntries(
          Object.entries(variables)
            .filter(([key]) => /^o\d+$/.test(key))
            .map(([key, oid]) => [`f${key.slice(1)}`, texts[oid] ?? null]),
        ),
      },
    },
  });
}

function blob(text: string) {
  return { text, isTruncated: false };
}

// 偽の問い合わせで読む。中身の問い合わせは `object(oid:` を含むので、それで見分ける。
async function readWith(
  listing: GraphqlAnswer,
  contents: (
    variables: Readonly<Record<string, string>>,
  ) => GraphqlAnswer = contentsOf({}),
  commit?: string,
) {
  const calls: {
    readonly query: string;
    readonly variables: Readonly<Record<string, string>>;
    readonly answerTypes: ReadonlySet<string> | undefined;
  }[] = [];
  const answer = await readWorkflows(
    "acme/web",
    async (query, variables, answerTypes) => {
      calls.push({ query, variables, answerTypes });
      return query.includes("object(oid:") ? contents(variables) : listing;
    },
    commit,
  );
  return { answer, calls };
}

describe("readWorkflows", () => {
  test("answers no workflows without the folder", async () => {
    const { answer } = await readWith({
      ok: true,
      body: { data: { repository: { object: null } } },
    });

    expect(answer).toEqual({ ok: true, value: [] });
  });

  test("marks the folder unreadable when the path is not a folder", async () => {
    const { answer } = await readWith({
      ok: true,
      body: { data: { repository: { object: {} } } },
    });

    expect(answer).toEqual({ ok: true, value: UNREADABLE });
  });

  test("marks the folder unreadable beyond the file cap without reading the contents", async () => {
    const names = Array.from(
      { length: MAX_WORKFLOW_FILES + 1 },
      (_, index) => `w${index}.yml`,
    );
    const { answer, calls } = await readWith(
      entriesAnswer(names.map((name) => entry(name))),
    );

    expect([answer, calls.length]).toEqual([
      { ok: true, value: UNREADABLE },
      1,
    ]);
  });

  test("reads a folder at the file cap", async () => {
    const names = Array.from(
      { length: MAX_WORKFLOW_FILES },
      (_, index) => `w${index}.yml`,
    );
    const { answer } = await readWith(
      entriesAnswer(names.map((name) => entry(name))),
    );

    expect(
      answer.ok && answer.value !== UNREADABLE && answer.value.length,
    ).toBe(MAX_WORKFLOW_FILES);
  });

  test("reads the triggers of each workflow and skips other entries", async () => {
    const { answer } = await readWith(
      entriesAnswer([
        entry("ci.yml"),
        entry("deploy.YAML"),
        entry("README.md"),
        entry("nested", { type: "tree", object: {} }),
      ]),
      contentsOf({
        "oid-ci.yml": blob("on: push\n"),
        "oid-deploy.YAML": blob("on: pull_request_target\n"),
      }),
    );

    expect(answer).toEqual({
      ok: true,
      value: [
        {
          path: ".github/workflows/ci.yml",
          triggers: ["push"],
          writePermissions: [],
        },
        {
          path: ".github/workflows/deploy.YAML",
          triggers: ["pull_request_target"],
          writePermissions: [],
        },
      ],
    });
  });

  test("reads the write permissions of a workflow", async () => {
    const { answer } = await readWith(
      entriesAnswer([entry("ci.yml")]),
      contentsOf({
        "oid-ci.yml": blob(
          "on: pull_request\npermissions:\n  contents: write\n",
        ),
      }),
    );

    expect(answer).toEqual({
      ok: true,
      value: [
        {
          path: ".github/workflows/ci.yml",
          triggers: ["pull_request"],
          writePermissions: ["contents"],
        },
      ],
    });
  });

  test("marks a workflow whose content cannot be parsed unreadable", async () => {
    const { answer } = await readWith(
      entriesAnswer([entry("ci.yml")]),
      contentsOf({ "oid-ci.yml": blob("on: [\n") }),
    );

    expect(answer).toEqual({
      ok: true,
      value: [{ path: ".github/workflows/ci.yml", triggers: UNREADABLE }],
    });
  });

  test("keeps an unreadable workflow among the read ones in the listed order", async () => {
    const { answer } = await readWith(
      entriesAnswer([
        entry("a.yml"),
        entry("b.yml", { object: { oid: "x", byteSize: 20, isBinary: true } }),
        entry("c.yml"),
      ]),
      contentsOf({
        "oid-a.yml": blob("on: push\n"),
        "oid-c.yml": blob("on: workflow_run\n"),
      }),
    );

    expect(answer).toEqual({
      ok: true,
      value: [
        {
          path: ".github/workflows/a.yml",
          triggers: ["push"],
          writePermissions: [],
        },
        { path: ".github/workflows/b.yml", triggers: UNREADABLE },
        {
          path: ".github/workflows/c.yml",
          triggers: ["workflow_run"],
          writePermissions: [],
        },
      ],
    });
  });

  test.each([
    ["a symbolic link", { mode: 40960 }],
    ["a submodule", { type: "commit", object: null }],
    [
      "too large",
      {
        object: { oid: "x", byteSize: MAX_WORKFLOW_BYTES + 1, isBinary: false },
      },
    ],
    ["binary", { object: { oid: "x", byteSize: 20, isBinary: true } }],
    ["unknown binary", { object: { oid: "x", byteSize: 20, isBinary: null } }],
    ["no object", { object: null }],
    ["no size", { object: { oid: "x" } }],
  ])(
    "marks a workflow unreadable from its entry (%s)",
    async (_case, overrides) => {
      const { answer } = await readWith(
        entriesAnswer([entry("ci.yml", overrides)]),
      );

      expect(answer).toEqual({
        ok: true,
        value: [{ path: ".github/workflows/ci.yml", triggers: UNREADABLE }],
      });
    },
  );

  test.each([
    ["truncated", { text: "on: push\n", isTruncated: true }],
    ["no text", { text: null, isTruncated: false }],
    ["no blob", null],
  ])(
    "marks a workflow unreadable from its content (%s)",
    async (_case, content) => {
      const { answer } = await readWith(
        entriesAnswer([entry("ci.yml")]),
        contentsOf({ "oid-ci.yml": content }),
      );

      expect(answer).toEqual({
        ok: true,
        value: [{ path: ".github/workflows/ci.yml", triggers: UNREADABLE }],
      });
    },
  );

  test.each([
    ["refused", { ok: true, body: { errors: [{ type: "FORBIDDEN" }] } }],
    [
      "over the limits",
      { ok: true, body: { errors: [{ type: "MAX_NODE_LIMIT_EXCEEDED" }] } },
    ],
    ["no repository", { ok: true, body: { data: { repository: null } } }],
  ] satisfies [string, GraphqlAnswer][])(
    "marks the folder unreadable (%s)",
    async (_case, listing) => {
      const { answer } = await readWith(listing);

      expect(answer).toEqual({ ok: true, value: UNREADABLE });
    },
  );

  test("marks the files of a refused batch unreadable", async () => {
    const { answer } = await readWith(entriesAnswer([entry("ci.yml")]), () => ({
      ok: true,
      body: { errors: [{ type: "RESOURCE_LIMITS_EXCEEDED" }] },
    }));

    expect(answer).toEqual({
      ok: true,
      value: [{ path: ".github/workflows/ci.yml", triggers: UNREADABLE }],
    });
  });

  test("marks the files unreadable when the contents have no repository", async () => {
    const { answer } = await readWith(entriesAnswer([entry("ci.yml")]), () => ({
      ok: true,
      body: { data: { repository: null } },
    }));

    expect(answer).toEqual({
      ok: true,
      value: [{ path: ".github/workflows/ci.yml", triggers: UNREADABLE }],
    });
  });

  test("returns the failure of the listing", async () => {
    const { answer } = await readWith({
      ok: false,
      failure: "gh_rate_limited",
    });

    expect(answer).toEqual({ ok: false, failure: "gh_rate_limited" });
  });

  test("returns the failure of the contents", async () => {
    const { answer } = await readWith(entriesAnswer([entry("ci.yml")]), () => ({
      ok: false,
      failure: "gh_network",
    }));

    expect(answer).toEqual({ ok: false, failure: "gh_network" });
  });

  test.each([
    [
      "a listing of another shape",
      { ok: true, body: { data: {} } },
      contentsOf({}),
    ],
    [
      "contents of another shape",
      entriesAnswer([entry("ci.yml")]),
      (): GraphqlAnswer => ({
        ok: true,
        body: { data: { repository: { f0: 1 } } },
      }),
    ],
    [
      "errors beside the data",
      {
        ok: true,
        body: {
          data: { repository: { object: { entries: [] } } },
          errors: [{ type: "INTERNAL" }],
        },
      },
      contentsOf({}),
    ],
  ] satisfies [
    string,
    GraphqlAnswer,
    (variables: Readonly<Record<string, string>>) => GraphqlAnswer,
  ][])(
    "fails on an answer it cannot read (%s)",
    async (_case, listing, contents) => {
      const { answer } = await readWith(listing, contents);

      expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
    },
  );

  test("reads the contents of many workflows in batches of 20", async () => {
    const names = Array.from({ length: 25 }, (_, index) => `w${index}.yml`);
    const { calls } = await readWith(
      entriesAnswer(names.map((name) => entry(name))),
    );

    expect(
      calls.filter((call) => call.query.includes("object(oid:")),
    ).toHaveLength(2);
  });

  test("passes the owner, the name and the object IDs as variables", async () => {
    const { calls } = await readWith(entriesAnswer([entry("ci.yml")]));

    expect(calls.map((call) => call.variables)).toEqual([
      { owner: "acme", name: "web" },
      { owner: "acme", name: "web", o0: "oid-ci.yml" },
    ]);
  });

  test("reads the resource limits as answers", async () => {
    const { calls } = await readWith(entriesAnswer([]));

    expect(calls[0]?.answerTypes?.has("MAX_NODE_LIMIT_EXCEEDED")).toBe(true);
  });
});

describe("readWorkflows at a commit", () => {
  const COMMIT = "1".repeat(40);

  // 項目の答えと、その版の答え。
  function listingAt(
    revision: unknown,
    entries: readonly unknown[],
  ): GraphqlAnswer {
    return {
      ok: true,
      body: { data: { repository: { revision, object: { entries } } } },
    };
  }

  test("reads the folder of the commit, not the folder of HEAD", async () => {
    const { calls } = await readWith(
      listingAt({ oid: COMMIT }, []),
      undefined,
      COMMIT,
    );

    expect(calls[0]?.variables).toEqual({
      owner: "acme",
      name: "web",
      expression: `${COMMIT}:.github/workflows`,
      revision: COMMIT,
    });
  });

  test("never writes the commit into the text of the query", async () => {
    const { calls } = await readWith(
      listingAt({ oid: COMMIT }, []),
      undefined,
      COMMIT,
    );

    expect(calls[0]?.query).not.toContain(COMMIT);
  });

  test("reads the files of the commit in the same way", async () => {
    const { answer } = await readWith(
      listingAt({ oid: COMMIT }, [entry("a.yml")]),
      contentsOf({ "oid-a.yml": blob("on: issue_comment\n") }),
      COMMIT,
    );

    expect(answer).toEqual({
      ok: true,
      value: [
        {
          path: ".github/workflows/a.yml",
          triggers: ["issue_comment"],
          writePermissions: [],
        },
      ],
    });
  });

  test("answers no workflows when the commit has no folder", async () => {
    const { answer } = await readWith(
      {
        ok: true,
        body: {
          data: { repository: { revision: { oid: COMMIT }, object: null } },
        },
      },
      undefined,
      COMMIT,
    );

    expect(answer).toEqual({ ok: true, value: [] });
  });

  test("marks the folder unreadable when GitHub has no such commit", async () => {
    const { answer } = await readWith(
      {
        ok: true,
        body: { data: { repository: { revision: null, object: null } } },
      },
      undefined,
      COMMIT,
    );

    expect(answer).toEqual({ ok: true, value: UNREADABLE });
  });

  test.each([
    ["an abbreviated commit", "abc1234"],
    ["a branch name", "main"],
    ["an expression", "HEAD~1"],
    ["a commit with a colon", `${COMMIT}:x`],
    ["an empty string", ""],
    ["capital letters", "A".repeat(40)],
  ])(
    "marks the folder unreadable without asking GitHub for %s",
    async (_case, commit) => {
      const { answer, calls } = await readWith(
        listingAt({ oid: COMMIT }, []),
        undefined,
        commit,
      );

      expect([answer, calls.length]).toEqual([
        { ok: true, value: UNREADABLE },
        0,
      ]);
    },
  );

  test("reads HEAD, with the same variables as before, when it has no commit", async () => {
    const { calls } = await readWith({
      ok: true,
      body: { data: { repository: { object: null } } },
    });

    expect(calls[0]?.variables).toEqual({ owner: "acme", name: "web" });
  });
});
