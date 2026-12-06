import { describe, expect, test } from "bun:test";

import type { BranchProtection, CiSettings } from "@/server/domain/ci-exposure";
import type { GhFailure } from "@/server/domain/gh-failure";
import {
  readBranchProtection,
  readCiSettings,
} from "@/server/infrastructure/gh/gh-ci-exposure";
import type { GraphqlAnswer } from "@/server/infrastructure/gh/gh-outcome";
import type { RestAnswer } from "@/server/infrastructure/gh/gh-rest-outcome";

const BASE = "repos/acme/web";
const PER_PAGE = "?per_page=100";
const ENVIRONMENTS = `${BASE}/environments${PER_PAGE}`;

function body(value: unknown): RestAnswer {
  return { kind: "body", body: value };
}

function failed(failure: GhFailure): RestAnswer {
  return { kind: "failed", failure };
}

const UNREADABLE_ANSWER: RestAnswer = { kind: "unreadable" };

// 何も見つからない、組織のリポジトリの答え。テストは、パスごとに答えを差し替える。
const SAFE_ANSWERS: Readonly<Record<string, RestAnswer>> = {
  [`${BASE}/actions/permissions`]: body({ enabled: true }),
  [BASE]: body({ owner: { type: "Organization" } }),
  [`${BASE}/actions/secrets${PER_PAGE}`]: body([
    { total_count: 0, secrets: [] },
  ]),
  [`${BASE}/actions/organization-secrets${PER_PAGE}`]: body([
    { total_count: 0, secrets: [] },
  ]),
  [ENVIRONMENTS]: body([{ total_count: 0, environments: [] }]),
  [`${BASE}/actions/permissions/workflow`]: body({
    default_workflow_permissions: "read",
    can_approve_pull_request_reviews: false,
  }),
};

// ワークフローのフォルダがないときの答え。
const NO_WORKFLOWS: GraphqlAnswer = {
  ok: true,
  body: { data: { repository: { object: null } } },
};

const SAFE_SETTINGS = {
  actionsEnabled: true,
  repositorySecrets: [],
  organizationSecrets: [],
  environments: [],
  branchProtection: null,
  workflowPermissions: { tokenWrite: false, canApproveReviews: false },
  workflows: [],
} satisfies CiSettings;

const CUSTOM_POLICY = {
  protected_branches: false,
  custom_branch_policies: true,
};

const PROTECTED_POLICY = {
  protected_branches: true,
  custom_branch_policies: false,
};

// Environment が1つだけの一覧の答え。
function environmentsBody(name: string, policy: unknown): RestAnswer {
  return body([
    {
      total_count: 1,
      environments: [{ name, deployment_branch_policy: policy }],
    },
  ]);
}

const RULESETS = `${BASE}/rulesets${PER_PAGE}`;
const RULESET = `${BASE}/rulesets/7`;

// ブランチを対象にした、有効な ruleset の、一覧の1件。
const ACTIVE_BRANCH_RULESET = {
  id: 7,
  target: "branch",
  enforcement: "active",
};

// classic なルールの GraphQL の答え。返ったルールの数と、ルールの数を揃える。
function rulesAnswer(patterns: readonly string[]): GraphqlAnswer {
  return {
    ok: true,
    body: {
      data: {
        repository: {
          branchProtectionRules: {
            totalCount: patterns.length,
            nodes: patterns.map((pattern) => ({ pattern })),
          },
        },
      },
    },
  };
}

// ruleset の一覧の答え。1ページにまとめる。
function rulesetsBody(rulesets: readonly unknown[]): RestAnswer {
  return body([rulesets]);
}

// 対象の名前の形を持つ、ruleset の中身の答え。
function rulesetBody(include: readonly string[]): RestAnswer {
  return body({ id: 7, conditions: { ref_name: { include, exclude: [] } } });
}

// 答えを差し替えた偽の問い合わせで読む。知らないパスを問い合わせたら、テストを止める。
// 問い合わせたパスを、すべてのページを読ませたか(`(all pages)`)と一緒に記録する。GraphQL の問い合わせは `graphql` と記録する。
// GraphQL は `graphql` の答えを返す。渡されなければ、テストを止める。保護したブランチだけに絞った Environment がなければ、問い合わせないため。
// ワークフローの問い合わせは `graphql workflows` と記録し、`workflows` の答えを返す(渡されなければ、フォルダがないと答える)。
async function readWith(
  overrides: Readonly<Record<string, RestAnswer>> = {},
  graphql?: GraphqlAnswer,
  workflows?: GraphqlAnswer,
) {
  const answers = { ...SAFE_ANSWERS, ...overrides };
  const calls: string[] = [];
  const answer = await readCiSettings(
    "acme/web",
    async (path, paginate) => {
      calls.push(paginate ? `${path} (all pages)` : path);
      const found = answers[path];
      if (found === undefined) throw new Error(`unexpected path ${path}`);
      return found;
    },
    async (query) => {
      // ワークフローの問い合わせ(`HEAD:.github/workflows` と `object(oid:`)は、ワークフローのフォルダの答えを返す。
      if (
        query.includes(".github/workflows") ||
        query.includes("object(oid:")
      ) {
        calls.push("graphql workflows");
        return workflows ?? NO_WORKFLOWS;
      }
      calls.push("graphql");
      if (graphql === undefined) throw new Error("unexpected GraphQL query");
      return graphql;
    },
  );
  return { answer, calls };
}

describe("readCiSettings", () => {
  test("reads a repository where nothing reaches the agent", async () => {
    const { answer } = await readWith();

    expect(answer).toEqual({ ok: true, value: SAFE_SETTINGS });
  });

  test("answers that Actions is disabled", async () => {
    const { answer } = await readWith({
      [`${BASE}/actions/permissions`]: body({ enabled: false }),
    });

    expect(answer).toEqual({ ok: true, value: { actionsEnabled: false } });
  });

  test("reads nothing else once Actions is disabled", async () => {
    const { calls } = await readWith({
      [`${BASE}/actions/permissions`]: body({ enabled: false }),
    });

    expect(calls).toEqual([`${BASE}/actions/permissions`]);
  });

  test("keeps reading when it cannot tell whether Actions is enabled", async () => {
    const { answer } = await readWith({
      [`${BASE}/actions/permissions`]: UNREADABLE_ANSWER,
    });

    expect(answer).toEqual({
      ok: true,
      value: { ...SAFE_SETTINGS, actionsEnabled: "unreadable" },
    });
  });

  test("asks for every page of the lists", async () => {
    const { calls } = await readWith();

    expect(calls.filter((call) => call.endsWith("(all pages)")).sort()).toEqual(
      [
        `${BASE}/actions/organization-secrets${PER_PAGE} (all pages)`,
        `${BASE}/actions/secrets${PER_PAGE} (all pages)`,
        `${ENVIRONMENTS} (all pages)`,
      ],
    );
  });

  test("joins the pages of the secrets", async () => {
    const { answer } = await readWith({
      [`${BASE}/actions/secrets${PER_PAGE}`]: body([
        { secrets: [{ name: "A" }] },
        { secrets: [{ name: "B" }] },
      ]),
    });

    expect(answer).toEqual({
      ok: true,
      value: { ...SAFE_SETTINGS, repositorySecrets: ["A", "B"] },
    });
  });

  test("skips the organization secrets of a user's repository", async () => {
    const { answer } = await readWith({
      [BASE]: body({ owner: { type: "User" } }),
    });

    expect(answer).toEqual({
      ok: true,
      value: { ...SAFE_SETTINGS, organizationSecrets: null },
    });
  });

  test("marks the organization secrets unreadable when the owner cannot be read", async () => {
    const { answer } = await readWith({ [BASE]: UNREADABLE_ANSWER });

    expect(answer).toEqual({
      ok: true,
      value: { ...SAFE_SETTINGS, organizationSecrets: "unreadable" },
    });
  });

  test("does not read the secrets of a protected-branches environment closed to the agent", async () => {
    const { answer } = await readWith(
      {
        [ENVIRONMENTS]: environmentsBody("production", PROTECTED_POLICY),
        [RULESETS]: rulesetsBody([]),
      },
      rulesAnswer(["main"]),
    );

    expect(answer).toEqual({
      ok: true,
      value: {
        ...SAFE_SETTINGS,
        environments: [{ name: "production", restriction: "restricted" }],
        branchProtection: { classicPatterns: ["main"], rulesetPatterns: [] },
      },
    });
  });

  test.each<[string, GraphqlAnswer, BranchProtection]>([
    [
      "a rule for agent branches",
      rulesAnswer(["feature/*"]),
      { classicPatterns: ["feature/*"], rulesetPatterns: [] },
    ],
    ["no rules", rulesAnswer([]), { classicPatterns: [], rulesetPatterns: [] }],
    [
      "unreadable rules",
      { ok: true, body: { data: { repository: null } } },
      { classicPatterns: "unreadable", rulesetPatterns: [] },
    ],
  ])(
    "reads the secrets of a protected-branches environment open to the agent (%s)",
    async (_case, graphql, branchProtection) => {
      const { answer } = await readWith(
        {
          [ENVIRONMENTS]: environmentsBody("production", PROTECTED_POLICY),
          [RULESETS]: rulesetsBody([]),
          [`${BASE}/environments/production/secrets${PER_PAGE}`]: body([
            { secrets: [{ name: "API_KEY" }] },
          ]),
        },
        graphql,
      );

      expect(answer).toEqual({
        ok: true,
        value: {
          ...SAFE_SETTINGS,
          environments: [
            {
              name: "production",
              restriction: "unrestricted",
              secrets: ["API_KEY"],
            },
          ],
          branchProtection,
        },
      });
    },
  );

  test("reads the branch protection once for several protected environments", async () => {
    const { calls } = await readWith(
      {
        [ENVIRONMENTS]: body([
          {
            environments: [
              { name: "a", deployment_branch_policy: PROTECTED_POLICY },
              { name: "b", deployment_branch_policy: PROTECTED_POLICY },
            ],
          },
        ]),
        [RULESETS]: rulesetsBody([]),
      },
      rulesAnswer(["main"]),
    );

    expect(calls.filter((call) => call === "graphql")).toHaveLength(1);
  });

  test("reads the ruleset list once for several protected environments", async () => {
    const { calls } = await readWith(
      {
        [ENVIRONMENTS]: body([
          {
            environments: [
              { name: "a", deployment_branch_policy: PROTECTED_POLICY },
              { name: "b", deployment_branch_policy: PROTECTED_POLICY },
            ],
          },
        ]),
        [RULESETS]: rulesetsBody([]),
      },
      rulesAnswer(["main"]),
    );

    expect(
      calls.filter((call) => call === `${RULESETS} (all pages)`),
    ).toHaveLength(1);
  });

  test("does not read the branch protection without a protected environment", async () => {
    const { calls } = await readWith({
      [ENVIRONMENTS]: environmentsBody("preview", CUSTOM_POLICY),
      [`${BASE}/environments/preview/deployment-branch-policies${PER_PAGE}`]:
        body([{ branch_policies: [{ name: "main", type: "branch" }] }]),
    });

    expect(
      calls.filter(
        (call) => call === "graphql" || call.startsWith(`${BASE}/rulesets`),
      ),
    ).toEqual([]);
  });

  test("returns the failure of the branch protection", async () => {
    const { answer } = await readWith(
      { [ENVIRONMENTS]: environmentsBody("production", PROTECTED_POLICY) },
      { ok: false, failure: "gh_rate_limited" },
    );

    expect(answer).toEqual({ ok: false, failure: "gh_rate_limited" });
  });

  test("reads the branch names of an environment limited by name", async () => {
    const { answer } = await readWith({
      [ENVIRONMENTS]: environmentsBody("pre view", CUSTOM_POLICY),
      [`${BASE}/environments/pre%20view/deployment-branch-policies${PER_PAGE}`]:
        body([{ branch_policies: [{ name: "main", type: "branch" }] }]),
    });

    expect(answer).toEqual({
      ok: true,
      value: {
        ...SAFE_SETTINGS,
        environments: [{ name: "pre view", restriction: "restricted" }],
      },
    });
  });

  test("reads the secrets of an environment open to every branch", async () => {
    const { answer } = await readWith({
      [ENVIRONMENTS]: environmentsBody("preview", null),
      [`${BASE}/environments/preview/secrets${PER_PAGE}`]: body([
        { secrets: [{ name: "API_KEY" }] },
      ]),
    });

    expect(answer).toEqual({
      ok: true,
      value: {
        ...SAFE_SETTINGS,
        environments: [
          {
            name: "preview",
            restriction: "unrestricted",
            secrets: ["API_KEY"],
          },
        ],
      },
    });
  });

  test("reads a branch name without a type as a branch", async () => {
    const { answer } = await readWith({
      [ENVIRONMENTS]: environmentsBody("preview", CUSTOM_POLICY),
      [`${BASE}/environments/preview/deployment-branch-policies${PER_PAGE}`]:
        body([{ branch_policies: [{ name: "feature/*" }] }]),
      [`${BASE}/environments/preview/secrets${PER_PAGE}`]: body([
        { secrets: [] },
      ]),
    });

    expect(answer).toEqual({
      ok: true,
      value: {
        ...SAFE_SETTINGS,
        environments: [
          { name: "preview", restriction: "unrestricted", secrets: [] },
        ],
      },
    });
  });

  test("reads the secrets when the branch names cannot be read", async () => {
    const { answer } = await readWith({
      [ENVIRONMENTS]: environmentsBody("preview", CUSTOM_POLICY),
      [`${BASE}/environments/preview/deployment-branch-policies${PER_PAGE}`]:
        UNREADABLE_ANSWER,
      [`${BASE}/environments/preview/secrets${PER_PAGE}`]: body([
        { secrets: [{ name: "API_KEY" }] },
      ]),
    });

    expect(answer).toEqual({
      ok: true,
      value: {
        ...SAFE_SETTINGS,
        environments: [
          { name: "preview", restriction: "unreadable", secrets: ["API_KEY"] },
        ],
      },
    });
  });

  test("marks the environment secrets unreadable", async () => {
    const { answer } = await readWith({
      [ENVIRONMENTS]: environmentsBody("preview", null),
      [`${BASE}/environments/preview/secrets${PER_PAGE}`]: UNREADABLE_ANSWER,
    });

    expect(answer).toEqual({
      ok: true,
      value: {
        ...SAFE_SETTINGS,
        environments: [
          {
            name: "preview",
            restriction: "unrestricted",
            secrets: "unreadable",
          },
        ],
      },
    });
  });

  test("marks the environments unreadable", async () => {
    const { answer } = await readWith({ [ENVIRONMENTS]: UNREADABLE_ANSWER });

    expect(answer).toEqual({
      ok: true,
      value: { ...SAFE_SETTINGS, environments: "unreadable" },
    });
  });

  test("reads the workflow permissions", async () => {
    const { answer } = await readWith({
      [`${BASE}/actions/permissions/workflow`]: body({
        default_workflow_permissions: "write",
        can_approve_pull_request_reviews: true,
      }),
    });

    expect(answer).toEqual({
      ok: true,
      value: {
        ...SAFE_SETTINGS,
        workflowPermissions: { tokenWrite: true, canApproveReviews: true },
      },
    });
  });

  test("reads the workflows of the default branch", async () => {
    const { answer } = await readWith({}, undefined, {
      ok: true,
      body: { data: { repository: { object: { entries: [] } } } },
    });

    expect(answer).toEqual({ ok: true, value: SAFE_SETTINGS });
  });

  test("does not read the workflows once Actions is disabled", async () => {
    const { calls } = await readWith({
      [`${BASE}/actions/permissions`]: body({ enabled: false }),
    });

    expect(calls).not.toContain("graphql workflows");
  });

  test("returns the failure of the workflows", async () => {
    const { answer } = await readWith({}, undefined, {
      ok: false,
      failure: "gh_rate_limited",
    });

    expect(answer).toEqual({ ok: false, failure: "gh_rate_limited" });
  });

  test.each([
    ["Actions", `${BASE}/actions/permissions`],
    ["secrets", `${BASE}/actions/secrets${PER_PAGE}`],
    ["owner", BASE],
    ["organization secrets", `${BASE}/actions/organization-secrets${PER_PAGE}`],
    ["environments", ENVIRONMENTS],
    ["workflow permissions", `${BASE}/actions/permissions/workflow`],
  ])("returns the failure of a query (%s)", async (_case, path) => {
    const { answer } = await readWith({ [path]: failed("gh_rate_limited") });

    expect(answer).toEqual({ ok: false, failure: "gh_rate_limited" });
  });

  test.each([
    [
      "branch names",
      CUSTOM_POLICY,
      `${BASE}/environments/preview/deployment-branch-policies${PER_PAGE}`,
    ],
    [
      "environment secrets",
      null,
      `${BASE}/environments/preview/secrets${PER_PAGE}`,
    ],
  ])(
    "returns the failure of an environment query (%s)",
    async (_case, policy, path) => {
      const { answer } = await readWith({
        [ENVIRONMENTS]: environmentsBody("preview", policy),
        [path]: failed("gh_network"),
      });

      expect(answer).toEqual({ ok: false, failure: "gh_network" });
    },
  );

  test("fails on an answer it cannot read", async () => {
    const { answer } = await readWith({
      [`${BASE}/actions/permissions`]: body({}),
    });

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test.each([
    [
      "repository secrets without the list",
      `${BASE}/actions/secrets${PER_PAGE}`,
      body([{ total_count: 0 }]),
    ],
    [
      "repository secrets without a page",
      `${BASE}/actions/secrets${PER_PAGE}`,
      body([]),
    ],
    [
      "organization secrets without the list",
      `${BASE}/actions/organization-secrets${PER_PAGE}`,
      body([{ total_count: 0 }]),
    ],
    ["environments without the list", ENVIRONMENTS, body([{ total_count: 0 }])],
    ["environments without a page", ENVIRONMENTS, body([])],
    [
      "an owner of an unknown type",
      BASE,
      body({ owner: { type: "Enterprise" } }),
    ],
  ])("fails on a list it cannot read (%s)", async (_case, path, answer) => {
    const read = await readWith({ [path]: answer });

    expect(read.answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test.each([
    [
      "branch names without the list",
      CUSTOM_POLICY,
      `${BASE}/environments/preview/deployment-branch-policies${PER_PAGE}`,
      body([{ total_count: 0 }]),
    ],
    [
      "branch names without a page",
      CUSTOM_POLICY,
      `${BASE}/environments/preview/deployment-branch-policies${PER_PAGE}`,
      body([]),
    ],
    [
      "environment secrets without the list",
      null,
      `${BASE}/environments/preview/secrets${PER_PAGE}`,
      body([{ total_count: 0 }]),
    ],
  ])(
    "fails on an environment list it cannot read (%s)",
    async (_case, policy, path, answer) => {
      const read = await readWith({
        [ENVIRONMENTS]: environmentsBody("preview", policy),
        [path]: answer,
      });

      expect(read.answer).toEqual({ ok: false, failure: "gh_unexpected" });
    },
  );

  test("reads the environments one at a time", async () => {
    let running = 0;
    let mostRunning = 0;
    await readCiSettings(
      "acme/web",
      async (path) => {
        const environment = path.startsWith(`${BASE}/environments/`);
        if (environment) {
          running += 1;
          mostRunning = Math.max(mostRunning, running);
          await Promise.resolve();
          running -= 1;
          return body([{ secrets: [] }]);
        }
        if (path === ENVIRONMENTS) {
          return body([
            {
              environments: [
                { name: "a", deployment_branch_policy: null },
                { name: "b", deployment_branch_policy: null },
              ],
            },
          ]);
        }
        const found = SAFE_ANSWERS[path];
        if (found === undefined) {
          throw new Error(`unexpected path ${path}`);
        }
        return found;
      },
      async () => NO_WORKFLOWS,
    );

    expect(mostRunning).toBe(1);
  });
});

// 答えを差し替えた偽の問い合わせで、ブランチの保護を読む。知らないパスを問い合わせたら、テストを止める。
// REST のパスを、すべてのページを読ませたか(`(all pages)`)と一緒に、GraphQL の変数と分けて記録する。
// GraphQL は `graphql` の答えを返す。渡されなければ、classic なルールは main だけにする。ruleset は、渡されなければない。
async function readProtectionWith(
  options: {
    readonly graphql?: GraphqlAnswer;
    readonly rest?: Readonly<Record<string, RestAnswer>>;
  } = {},
) {
  const answers: Readonly<Record<string, RestAnswer>> = {
    [RULESETS]: rulesetsBody([]),
    ...options.rest,
  };
  const calls: string[] = [];
  const variables: Readonly<Record<string, string>>[] = [];
  const answer = await readBranchProtection(
    "acme/web",
    async (path, paginate) => {
      calls.push(paginate ? `${path} (all pages)` : path);
      const found = answers[path];
      if (found === undefined) throw new Error(`unexpected path ${path}`);
      return found;
    },
    async (_query, given) => {
      variables.push(given);
      return options.graphql ?? rulesAnswer(["main"]);
    },
  );
  return { answer, calls, variables };
}

describe("readBranchProtection", () => {
  test("reads the patterns of the classic rules and the rulesets", async () => {
    const { answer } = await readProtectionWith({
      rest: {
        [RULESETS]: rulesetsBody([ACTIVE_BRANCH_RULESET]),
        [RULESET]: rulesetBody(["refs/heads/main"]),
      },
    });

    expect(answer).toEqual({
      ok: true,
      value: {
        classicPatterns: ["main"],
        rulesetPatterns: ["refs/heads/main"],
      },
    });
  });

  test("asks GraphQL with the owner and the name", async () => {
    const { variables } = await readProtectionWith();

    expect(variables).toEqual([{ owner: "acme", name: "web" }]);
  });

  test("asks for every page of the rulesets", async () => {
    const { calls } = await readProtectionWith();

    expect(calls).toEqual([`${RULESETS} (all pages)`]);
  });

  test.each<[string, unknown]>([
    ["no repository", { data: { repository: null } }],
    ["no rules", { data: { repository: { branchProtectionRules: null } } }],
    [
      "more rules than returned",
      {
        data: {
          repository: {
            branchProtectionRules: {
              totalCount: 101,
              nodes: [{ pattern: "main" }],
            },
          },
        },
      },
    ],
    [
      "a rule it cannot read",
      {
        data: {
          repository: {
            branchProtectionRules: { totalCount: 1, nodes: [null] },
          },
        },
      },
    ],
    ["a forbidden error without data", { errors: [{ type: "FORBIDDEN" }] }],
    ["a not found error without data", { errors: [{ type: "NOT_FOUND" }] }],
    [
      "a forbidden error beside rules",
      {
        errors: [{ type: "FORBIDDEN" }],
        data: {
          repository: {
            branchProtectionRules: {
              totalCount: 1,
              nodes: [{ pattern: "main" }],
            },
          },
        },
      },
    ],
  ])("marks the classic rules unreadable (%s)", async (_case, graphqlBody) => {
    const { answer } = await readProtectionWith({
      graphql: { ok: true, body: graphqlBody },
    });

    expect(answer).toEqual({
      ok: true,
      value: { classicPatterns: "unreadable", rulesetPatterns: [] },
    });
  });

  test.each<[string, readonly { readonly type?: string }[]]>([
    ["a rate limit error", [{ type: "RATE_LIMITED" }]],
    ["an internal error", [{ type: "INTERNAL" }]],
    ["an error without a type", [{}]],
    [
      "a forbidden and an internal error",
      [{ type: "FORBIDDEN" }, { type: "INTERNAL" }],
    ],
  ])(
    "fails on a GraphQL answer with %s beside rules",
    async (_case, errors) => {
      const { answer } = await readProtectionWith({
        graphql: {
          ok: true,
          body: {
            errors,
            data: {
              repository: {
                branchProtectionRules: {
                  totalCount: 1,
                  nodes: [{ pattern: "main" }],
                },
              },
            },
          },
        },
      });

      expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
    },
  );

  test("returns the failure of the GraphQL query", async () => {
    const { answer } = await readProtectionWith({
      graphql: { ok: false, failure: "gh_rate_limited" },
    });

    expect(answer).toEqual({ ok: false, failure: "gh_rate_limited" });
  });

  test("fails on a GraphQL answer it cannot read", async () => {
    const { answer } = await readProtectionWith({
      graphql: { ok: true, body: {} },
    });

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test.each([
    ["a tag ruleset", { id: 7, target: "tag", enforcement: "active" }],
    ["a push ruleset", { id: 7, target: "push", enforcement: "active" }],
    [
      "a repository ruleset",
      { id: 7, target: "repository", enforcement: "active" },
    ],
    [
      "a disabled ruleset",
      { id: 7, target: "branch", enforcement: "disabled" },
    ],
  ])(
    "skips a ruleset that does not guard branches (%s)",
    async (_case, ruleset) => {
      const { answer } = await readProtectionWith({
        rest: { [RULESETS]: rulesetsBody([ruleset]) },
      });

      expect(answer).toEqual({
        ok: true,
        value: { classicPatterns: ["main"], rulesetPatterns: [] },
      });
    },
  );

  test.each([
    [
      "an evaluated ruleset",
      { id: 7, target: "branch", enforcement: "evaluate" },
    ],
    ["a ruleset without a target", { id: 7, enforcement: "active" }],
    [
      "a ruleset with an unknown target",
      { id: 7, target: "future_kind", enforcement: "active" },
    ],
  ])(
    "counts a ruleset that may guard branches (%s)",
    async (_case, ruleset) => {
      const { answer } = await readProtectionWith({
        rest: {
          [RULESETS]: rulesetsBody([ruleset]),
          [RULESET]: rulesetBody(["refs/heads/main"]),
        },
      });

      expect(answer).toEqual({
        ok: true,
        value: {
          classicPatterns: ["main"],
          rulesetPatterns: ["refs/heads/main"],
        },
      });
    },
  );

  test.each([
    ["no conditions", { id: 7 }],
    ["null conditions", { id: 7, conditions: null }],
    ["null branch names", { id: 7, conditions: { ref_name: null } }],
    [
      "no branch names",
      { id: 7, conditions: { repository_name: { include: ["web"] } } },
    ],
  ])(
    "reads a ruleset without branch names as covering every branch (%s)",
    async (_case, ruleset) => {
      const { answer } = await readProtectionWith({
        rest: {
          [RULESETS]: rulesetsBody([ACTIVE_BRANCH_RULESET]),
          [RULESET]: body(ruleset),
        },
      });

      expect(answer).toEqual({
        ok: true,
        value: { classicPatterns: ["main"], rulesetPatterns: ["~ALL"] },
      });
    },
  );

  test("reads a ruleset that only excludes branches as having no patterns", async () => {
    const { answer } = await readProtectionWith({
      rest: {
        [RULESETS]: rulesetsBody([ACTIVE_BRANCH_RULESET]),
        [RULESET]: body({
          id: 7,
          conditions: { ref_name: { include: [], exclude: ["refs/heads/x"] } },
        }),
      },
    });

    expect(answer).toEqual({
      ok: true,
      value: { classicPatterns: ["main"], rulesetPatterns: [] },
    });
  });

  test("joins the patterns of the rulesets in the listed order", async () => {
    const { answer } = await readProtectionWith({
      rest: {
        [RULESETS]: body([
          [ACTIVE_BRANCH_RULESET],
          [{ ...ACTIVE_BRANCH_RULESET, id: 8 }],
        ]),
        [RULESET]: rulesetBody(["refs/heads/main"]),
        [`${BASE}/rulesets/8`]: rulesetBody(["refs/heads/release/*"]),
      },
    });

    expect(answer).toEqual({
      ok: true,
      value: {
        classicPatterns: ["main"],
        rulesetPatterns: ["refs/heads/main", "refs/heads/release/*"],
      },
    });
  });

  test.each<[string, Readonly<Record<string, RestAnswer>>]>([
    ["the list", { [RULESETS]: UNREADABLE_ANSWER }],
    [
      "a ruleset",
      {
        [RULESETS]: rulesetsBody([ACTIVE_BRANCH_RULESET]),
        [RULESET]: UNREADABLE_ANSWER,
      },
    ],
  ])("marks the rulesets unreadable (%s)", async (_case, rest) => {
    const { answer } = await readProtectionWith({ rest });

    expect(answer).toEqual({
      ok: true,
      value: { classicPatterns: ["main"], rulesetPatterns: "unreadable" },
    });
  });

  test.each<[string, Readonly<Record<string, RestAnswer>>]>([
    ["the list", { [RULESETS]: failed("gh_network") }],
    [
      "a ruleset",
      {
        [RULESETS]: rulesetsBody([ACTIVE_BRANCH_RULESET]),
        [RULESET]: failed("gh_network"),
      },
    ],
  ])("returns the failure of a ruleset query (%s)", async (_case, rest) => {
    const { answer } = await readProtectionWith({ rest });

    expect(answer).toEqual({ ok: false, failure: "gh_network" });
  });

  test.each<[string, Readonly<Record<string, RestAnswer>>]>([
    ["a list without a page", { [RULESETS]: body([]) }],
    ["a page that is not a list", { [RULESETS]: body([{ id: 7 }]) }],
    [
      "a ruleset without an id",
      {
        [RULESETS]: rulesetsBody([{ target: "branch", enforcement: "active" }]),
      },
    ],
    [
      "branch names that are not a list",
      {
        [RULESETS]: rulesetsBody([ACTIVE_BRANCH_RULESET]),
        [RULESET]: body({ conditions: { ref_name: { include: "main" } } }),
      },
    ],
  ])("fails on rulesets it cannot read (%s)", async (_case, rest) => {
    const { answer } = await readProtectionWith({ rest });

    expect(answer).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test("reads the rulesets one at a time", async () => {
    let running = 0;
    let mostRunning = 0;
    await readBranchProtection(
      "acme/web",
      async (path) => {
        if (path === RULESETS) {
          return rulesetsBody([
            ACTIVE_BRANCH_RULESET,
            { ...ACTIVE_BRANCH_RULESET, id: 8 },
          ]);
        }
        running += 1;
        mostRunning = Math.max(mostRunning, running);
        await Promise.resolve();
        running -= 1;
        return rulesetBody(["refs/heads/main"]);
      },
      async () => rulesAnswer(["main"]),
    );

    expect(mostRunning).toBe(1);
  });
});
