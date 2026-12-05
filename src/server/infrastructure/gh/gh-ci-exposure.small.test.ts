import { describe, expect, test } from "bun:test";

import type { CiSettings } from "@/server/domain/ci-exposure";
import type { GhFailure } from "@/server/domain/gh-failure";
import { readCiSettings } from "@/server/infrastructure/gh/gh-ci-exposure";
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

const SAFE_SETTINGS = {
  actionsEnabled: true,
  repositorySecrets: [],
  organizationSecrets: [],
  environments: [],
  workflowPermissions: { tokenWrite: false, canApproveReviews: false },
} satisfies CiSettings;

const CUSTOM_POLICY = {
  protected_branches: false,
  custom_branch_policies: true,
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

// 答えを差し替えた偽の問い合わせで読む。知らないパスを問い合わせたら、テストを止める。
// 問い合わせたパスを、すべてのページを読ませたか(`(all pages)`)と一緒に記録する。
async function readWith(overrides: Readonly<Record<string, RestAnswer>> = {}) {
  const answers = { ...SAFE_ANSWERS, ...overrides };
  const calls: string[] = [];
  const answer = await readCiSettings("acme/web", async (path, paginate) => {
    calls.push(paginate ? `${path} (all pages)` : path);
    const found = answers[path];
    if (found === undefined) throw new Error(`unexpected path ${path}`);
    return found;
  });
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

  test("does not read the secrets of an environment limited to protected branches", async () => {
    const { answer } = await readWith({
      [ENVIRONMENTS]: environmentsBody("production", {
        protected_branches: true,
        custom_branch_policies: false,
      }),
    });

    expect(answer).toEqual({
      ok: true,
      value: {
        ...SAFE_SETTINGS,
        environments: [{ name: "production", restriction: "restricted" }],
      },
    });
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
    await readCiSettings("acme/web", async (path) => {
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
    });

    expect(mostRunning).toBe(1);
  });
});
