import { describe, expect, test } from "bun:test";

import {
  type BranchPolicyName,
  type BranchProtection,
  type CiEnvironment,
  type CiFinding,
  type CiSettings,
  couldMatchAgentBranch,
  type DeploymentBranchPolicy,
  environmentRestriction,
  excludesAgentBranches,
  judgeCiExposure,
  judgeCommentWorkflows,
  needsBranchPolicyNames,
  needsBranchProtection,
  RULESET_ALL_BRANCHES,
  rulesetCouldMatchAgentBranch,
  strictestCommentVerdict,
  UNREADABLE,
  WORKFLOW_FILES_SOURCE,
  type WorkflowRead,
} from "@/server/domain/ci-exposure";

// Actions が有効で、何も見つからない設定。各テストは、1つの項目だけを差し替える。
const SAFE = {
  actionsEnabled: true,
  repositorySecrets: [],
  organizationSecrets: [],
  environments: [],
  branchProtection: null,
  workflowPermissions: { tokenWrite: false, canApproveReviews: false },
  workflows: [],
} satisfies CiSettings;

const NPM_TOKEN: CiFinding = { kind: "repository_secret", name: "NPM_TOKEN" };
const DEPLOY_KEY: CiFinding = {
  kind: "organization_secret",
  name: "DEPLOY_KEY",
};
const API_KEY: CiFinding = {
  kind: "environment_secret",
  environment: "preview",
  name: "API_KEY",
};
const TOKEN_WRITE: CiFinding = { kind: "token_write" };
const CAN_APPROVE: CiFinding = { kind: "can_approve_reviews" };
const UNREADABLE_SECRETS: CiFinding = {
  kind: "unreadable",
  source: "secrets",
  environment: null,
};
const UNREADABLE_PREVIEW: CiFinding = {
  kind: "unreadable",
  source: "environment_secrets",
  environment: "preview",
};
const UNREADABLE_RULES: CiFinding = {
  kind: "unreadable",
  source: "branch_protection_rules",
  environment: null,
};

describe("judgeCiExposure", () => {
  test("finds nothing when Actions is disabled", () => {
    expect(judgeCiExposure({ actionsEnabled: false })).toEqual([]);
  });

  test("finds nothing in a safe repository", () => {
    expect(judgeCiExposure(SAFE)).toEqual([]);
  });

  test.each<[string, CiSettings, CiFinding[]]>([
    [
      "repository secrets",
      { ...SAFE, repositorySecrets: ["NPM_TOKEN"] },
      [NPM_TOKEN],
    ],
    [
      "organization secrets",
      { ...SAFE, organizationSecrets: ["DEPLOY_KEY"] },
      [DEPLOY_KEY],
    ],
    [
      "environment secrets",
      {
        ...SAFE,
        environments: [
          {
            name: "preview",
            restriction: "unrestricted",
            secrets: ["API_KEY"],
          },
        ],
      },
      [API_KEY],
    ],
    [
      "a write token",
      {
        ...SAFE,
        workflowPermissions: { tokenWrite: true, canApproveReviews: false },
      },
      [TOKEN_WRITE],
    ],
    [
      "approving reviews",
      {
        ...SAFE,
        workflowPermissions: { tokenWrite: false, canApproveReviews: true },
      },
      [CAN_APPROVE],
    ],
  ])(
    "finds what reaches the agent's code (%s)",
    (_case, settings, findings) => {
      expect(judgeCiExposure(settings)).toEqual(findings);
    },
  );

  test("skips the organization secrets of a repository outside an organization", () => {
    expect(judgeCiExposure({ ...SAFE, organizationSecrets: null })).toEqual([]);
  });

  test("finds nothing in an environment limited to some branches", () => {
    const environment: CiEnvironment = {
      name: "production",
      restriction: "restricted",
    };

    expect(judgeCiExposure({ ...SAFE, environments: [environment] })).toEqual(
      [],
    );
  });

  test("finds nothing in an open environment without secrets", () => {
    const environment: CiEnvironment = {
      name: "preview",
      restriction: "unrestricted",
      secrets: [],
    };

    expect(judgeCiExposure({ ...SAFE, environments: [environment] })).toEqual(
      [],
    );
  });

  test("lists the findings in the documented order", () => {
    const settings: CiSettings = {
      actionsEnabled: true,
      repositorySecrets: ["NPM_TOKEN"],
      organizationSecrets: ["DEPLOY_KEY"],
      environments: [
        { name: "preview", restriction: "unrestricted", secrets: ["API_KEY"] },
      ],
      branchProtection: { classicPatterns: UNREADABLE, rulesetPatterns: [] },
      workflowPermissions: { tokenWrite: true, canApproveReviews: true },
      workflows: [
        {
          path: ".github/workflows/a.yml",
          triggers: ["status"],
          writePermissions: [],
        },
      ],
    };

    expect(judgeCiExposure(settings)).toEqual([
      NPM_TOKEN,
      DEPLOY_KEY,
      UNREADABLE_RULES,
      API_KEY,
      TOKEN_WRITE,
      CAN_APPROVE,
      {
        kind: "base_context_workflow",
        path: ".github/workflows/a.yml",
        trigger: "status",
      },
    ]);
  });

  test("finds nothing in branch protection read in full", () => {
    expect(
      judgeCiExposure({
        ...SAFE,
        branchProtection: { classicPatterns: ["main"], rulesetPatterns: [] },
      }),
    ).toEqual([]);
  });

  test("marks unreadable branch names and still reads the secrets", () => {
    const environment: CiEnvironment = {
      name: "preview",
      restriction: UNREADABLE,
      secrets: ["API_KEY"],
    };

    expect(judgeCiExposure({ ...SAFE, environments: [environment] })).toEqual([
      {
        kind: "unreadable",
        source: "environment_branch_policies",
        environment: "preview",
      },
      API_KEY,
    ]);
  });

  test.each<[string, CiSettings, CiFinding]>([
    [
      "Actions",
      { ...SAFE, actionsEnabled: UNREADABLE },
      { kind: "unreadable", source: "actions_permissions", environment: null },
    ],
    [
      "repository secrets",
      { ...SAFE, repositorySecrets: UNREADABLE },
      UNREADABLE_SECRETS,
    ],
    [
      "organization secrets",
      { ...SAFE, organizationSecrets: UNREADABLE },
      { kind: "unreadable", source: "organization_secrets", environment: null },
    ],
    [
      "environments",
      { ...SAFE, environments: UNREADABLE },
      { kind: "unreadable", source: "environments", environment: null },
    ],
    [
      "environment secrets",
      {
        ...SAFE,
        environments: [
          { name: "preview", restriction: "unrestricted", secrets: UNREADABLE },
        ],
      },
      UNREADABLE_PREVIEW,
    ],
    [
      "workflow permissions",
      { ...SAFE, workflowPermissions: UNREADABLE },
      { kind: "unreadable", source: "workflow_permissions", environment: null },
    ],
    [
      "branch protection rules",
      {
        ...SAFE,
        branchProtection: { classicPatterns: UNREADABLE, rulesetPatterns: [] },
      },
      UNREADABLE_RULES,
    ],
    [
      "branch rulesets",
      {
        ...SAFE,
        branchProtection: { classicPatterns: [], rulesetPatterns: UNREADABLE },
      },
      { kind: "unreadable", source: "branch_rulesets", environment: null },
    ],
  ])("marks what it could not read (%s)", (_case, settings, finding) => {
    expect(judgeCiExposure(settings)).toEqual([finding]);
  });
});

describe("needsBranchPolicyNames", () => {
  test("asks for the names of a policy by name", () => {
    expect(
      needsBranchPolicyNames({
        protectedBranches: false,
        customBranchPolicies: true,
      }),
    ).toBe(true);
  });

  test.each<[string, DeploymentBranchPolicy]>([
    ["no policy", null],
    [
      "protected branches",
      { protectedBranches: true, customBranchPolicies: false },
    ],
  ])("does not ask for names (%s)", (_case, policy) => {
    expect(needsBranchPolicyNames(policy)).toBe(false);
  });
});

describe("environmentRestriction", () => {
  const CUSTOM: DeploymentBranchPolicy = {
    protectedBranches: false,
    customBranchPolicies: true,
  };

  function branch(name: string): BranchPolicyName {
    return { name, type: "branch" };
  }

  test.each<
    [
      string,
      DeploymentBranchPolicy,
      readonly BranchPolicyName[] | typeof UNREADABLE,
      ReturnType<typeof environmentRestriction>,
    ]
  >([
    ["no policy", null, [], "unrestricted"],
    [
      "neither kind",
      { protectedBranches: false, customBranchPolicies: false },
      [],
      "unrestricted",
    ],
    [
      "exact branch names",
      CUSTOM,
      [branch("main"), branch("release")],
      "restricted",
    ],
    ["no names", CUSTOM, [], "restricted"],
    ["a star", CUSTOM, [branch("main"), branch("release/*")], "unrestricted"],
    ["a question mark", CUSTOM, [branch("v?")], "unrestricted"],
    ["a bracket", CUSTOM, [branch("[ab]")], "unrestricted"],
    ["only tags", CUSTOM, [{ name: "v*", type: "tag" }], "restricted"],
    [
      "a tag beside a branch",
      CUSTOM,
      [branch("main"), { name: "v*", type: "tag" }],
      "restricted",
    ],
    ["unreadable names", CUSTOM, UNREADABLE, UNREADABLE],
  ])(
    "tells whether the agent's branches may use the environment (%s)",
    (_case, policy, names, expected) => {
      expect(environmentRestriction(policy, names, null)).toBe(expected);
    },
  );

  const PROTECTED: DeploymentBranchPolicy = {
    protectedBranches: true,
    customBranchPolicies: false,
  };

  test.each<
    [string, BranchProtection | null, ReturnType<typeof environmentRestriction>]
  >([
    [
      "agent branches left out",
      { classicPatterns: ["main"], rulesetPatterns: [] },
      "restricted",
    ],
    [
      "a rule that may match",
      { classicPatterns: ["feature/*"], rulesetPatterns: [] },
      "unrestricted",
    ],
    ["protection not read", null, "unrestricted"],
  ])(
    "decides a protected-branches environment by the branch protection (%s)",
    (_case, protection, expected) => {
      expect(environmentRestriction(PROTECTED, [], protection)).toBe(expected);
    },
  );

  test("treats both kinds at once as unrestricted even when the protection leaves agent branches out", () => {
    const both: DeploymentBranchPolicy = {
      protectedBranches: true,
      customBranchPolicies: true,
    };

    expect(
      environmentRestriction(both, [], {
        classicPatterns: ["main"],
        rulesetPatterns: [],
      }),
    ).toBe("unrestricted");
  });
});

describe("couldMatchAgentBranch", () => {
  test.each([
    ["a star", "*"],
    ["two stars", "**"],
    ["stars around a slash", "*/*"],
    ["a brace", "{feature,fix}/*"],
    ["a bracket", "[cf]*"],
    ["an escape", "\\feature/afk-1"],
    ["a short prefix", "feat*"],
    ["the feature folder", "feature/*"],
    ["the agent prefix", "fix/afk-*"],
    ["a longer pattern", "chore/afk-1*"],
    ["a question mark", "feature/afk-?"],
    ["an agent branch", "feature/afk-12"],
    ["a later attempt", "fix/afk-3-2"],
    ["upper case", "Feature/*"],
  ])("may match the agent's branches (%s)", (_case, pattern) => {
    expect(couldMatchAgentBranch(pattern)).toBe(true);
  });

  test.each([
    ["the default branch", "main"],
    ["a release pattern", "release/*"],
    ["another feature branch", "feature/login"],
    ["another feature pattern", "feature/x*"],
    ["the bare folder", "feature"],
    ["a version pattern", "v?"],
    ["a longer folder", "features/afk-*"],
  ])("cannot match the agent's branches (%s)", (_case, pattern) => {
    expect(couldMatchAgentBranch(pattern)).toBe(false);
  });
});

describe("rulesetCouldMatchAgentBranch", () => {
  test.each([
    ["all branches", RULESET_ALL_BRANCHES],
    ["a feature ref pattern", "refs/heads/feature/*"],
    ["every ref", "refs/heads/**/*"],
    ["an agent ref", "refs/heads/fix/afk-4"],
    ["a pattern without the ref", "*"],
    ["a double star under refs", "refs/**/*"],
    ["a star folder under refs", "refs/*/feature/*"],
    ["a star under refs", "refs/*"],
    ["a star right after heads", "refs/heads*"],
    ["upper case ref prefix", "REFS/HEADS/feature/*"],
    ["mixed case agent ref", "Refs/Heads/fix/afk-1"],
    ["lower case all token", "~all"],
    ["an unknown token", "~SOMETHING_ELSE"],
  ])("may match the agent's branches (%s)", (_case, pattern) => {
    expect(rulesetCouldMatchAgentBranch(pattern)).toBe(true);
  });

  test.each([
    ["the default branch", "~DEFAULT_BRANCH"],
    ["the main ref", "refs/heads/main"],
    ["release refs", "refs/heads/release/*"],
    ["tag refs", "refs/tags/*"],
    ["lower case default token", "~default_branch"],
  ])("cannot match the agent's branches (%s)", (_case, pattern) => {
    expect(rulesetCouldMatchAgentBranch(pattern)).toBe(false);
  });
});

describe("excludesAgentBranches", () => {
  test.each<[string, BranchProtection]>([
    ["only main", { classicPatterns: ["main"], rulesetPatterns: [] }],
    [
      "rulesets that leave agent branches out",
      {
        classicPatterns: ["main", "release/*"],
        rulesetPatterns: ["~DEFAULT_BRANCH", "refs/heads/release/*"],
      },
    ],
  ])("leaves the agent's branches out (%s)", (_case, protection) => {
    expect(excludesAgentBranches(protection)).toBe(true);
  });

  test.each<[string, BranchProtection]>([
    ["no classic rules", { classicPatterns: [], rulesetPatterns: [] }],
    [
      "only rulesets",
      { classicPatterns: [], rulesetPatterns: ["refs/heads/main"] },
    ],
    [
      "a rule that may match",
      { classicPatterns: ["main", "*"], rulesetPatterns: [] },
    ],
    [
      "a ruleset that may match",
      { classicPatterns: ["main"], rulesetPatterns: [RULESET_ALL_BRANCHES] },
    ],
    ["unreadable rules", { classicPatterns: UNREADABLE, rulesetPatterns: [] }],
    [
      "unreadable rulesets",
      { classicPatterns: ["main"], rulesetPatterns: UNREADABLE },
    ],
  ])("may let the agent's branches in (%s)", (_case, protection) => {
    expect(excludesAgentBranches(protection)).toBe(false);
  });
});

describe("needsBranchProtection", () => {
  test("asks for the branch protection of a protected-branches policy", () => {
    expect(
      needsBranchProtection({
        protectedBranches: true,
        customBranchPolicies: false,
      }),
    ).toBe(true);
  });

  test.each<[string, DeploymentBranchPolicy]>([
    ["no policy", null],
    ["names", { protectedBranches: false, customBranchPolicies: true }],
    ["neither kind", { protectedBranches: false, customBranchPolicies: false }],
  ])("does not ask for the branch protection (%s)", (_case, policy) => {
    expect(needsBranchProtection(policy)).toBe(false);
  });
});

describe("workflow findings", () => {
  const A_YML = ".github/workflows/a.yml";
  const unreadable = (path: string): CiFinding => ({
    kind: "unreadable",
    source: WORKFLOW_FILES_SOURCE,
    environment: null,
    path,
  });
  const readable = (
    triggers: readonly string[],
    writePermissions: readonly string[] = [],
  ): WorkflowRead => ({ path: A_YML, triggers, writePermissions });

  test("finds the base-context triggers in the order of the list", () => {
    expect(
      judgeCiExposure({
        ...SAFE,
        workflows: [readable(["push", "status", "pull_request_target"])],
      }),
    ).toEqual([
      {
        kind: "base_context_workflow",
        path: A_YML,
        trigger: "pull_request_target",
      },
      { kind: "base_context_workflow", path: A_YML, trigger: "status" },
    ]);
  });

  test("finds issue_comment as a base-context trigger", () => {
    expect(
      judgeCiExposure({
        ...SAFE,
        workflows: [readable(["issue_comment"])],
      }),
    ).toEqual([
      { kind: "base_context_workflow", path: A_YML, trigger: "issue_comment" },
    ]);
  });

  test("finds nothing in a workflow without base-context triggers", () => {
    expect(
      judgeCiExposure({
        ...SAFE,
        workflows: [readable(["push", "pull_request"])],
      }),
    ).toEqual([]);
  });

  test("marks a workflow it could not read with its path", () => {
    expect(
      judgeCiExposure({
        ...SAFE,
        workflows: [{ path: A_YML, triggers: UNREADABLE }],
      }),
    ).toEqual([unreadable(A_YML)]);
  });

  test("marks the workflow folder when it could not read the folder", () => {
    expect(judgeCiExposure({ ...SAFE, workflows: UNREADABLE })).toEqual([
      unreadable(".github/workflows"),
    ]);
  });

  test.each(["push", "pull_request", "pull_request_review", "create"])(
    "finds the write permissions of a workflow run by %s",
    (trigger) => {
      expect(
        judgeCiExposure({
          ...SAFE,
          workflows: [readable([trigger], ["contents"])],
        }),
      ).toEqual([
        {
          kind: "workflow_write_permissions",
          path: A_YML,
          permissions: ["contents"],
        },
      ]);
    },
  );

  test("finds the write permissions of a workflow run by pull_request_review_comment", () => {
    expect(
      judgeCiExposure({
        ...SAFE,
        workflows: [readable(["pull_request_review_comment"], ["contents"])],
      }),
    ).toEqual([
      {
        kind: "workflow_write_permissions",
        path: A_YML,
        permissions: ["contents"],
      },
    ]);
  });

  test("finds the write permissions of a workflow run by a base-context trigger", () => {
    expect(
      judgeCiExposure({
        ...SAFE,
        workflows: [readable(["workflow_run"], ["contents"])],
      }),
    ).toContainEqual({
      kind: "workflow_write_permissions",
      path: A_YML,
      permissions: ["contents"],
    });
  });

  test.each(["schedule", "workflow_dispatch", "issues", "release"])(
    "finds nothing in a write-permission workflow run only by %s",
    (trigger) => {
      expect(
        judgeCiExposure({
          ...SAFE,
          workflows: [readable([trigger], ["contents"])],
        }),
      ).toEqual([]);
    },
  );

  test("finds nothing in a workflow run by the pushed code without write permissions", () => {
    expect(
      judgeCiExposure({ ...SAFE, workflows: [readable(["push"], [])] }),
    ).toEqual([]);
  });

  test("lists the write permissions even when the default token is read", () => {
    expect(
      judgeCiExposure({
        ...SAFE,
        workflowPermissions: { tokenWrite: false, canApproveReviews: false },
        workflows: [readable(["pull_request"], ["contents", "id-token"])],
      }),
    ).toEqual([
      {
        kind: "workflow_write_permissions",
        path: A_YML,
        permissions: ["contents", "id-token"],
      },
    ]);
  });

  test("lists the base-context findings of a workflow before its write permissions", () => {
    expect(
      judgeCiExposure({
        ...SAFE,
        workflows: [readable(["push", "status"], ["contents"])],
      }),
    ).toEqual([
      { kind: "base_context_workflow", path: A_YML, trigger: "status" },
      {
        kind: "workflow_write_permissions",
        path: A_YML,
        permissions: ["contents"],
      },
    ]);
  });
});

describe("judgeCommentWorkflows", () => {
  const readable = (
    path: string,
    triggers: readonly string[],
  ): WorkflowRead => ({
    path,
    triggers,
    writePermissions: [],
  });
  const unreadableFile: WorkflowRead = {
    path: ".github/workflows/x.yml",
    triggers: UNREADABLE,
  };

  test("is clear when there are no workflows", () => {
    expect(judgeCommentWorkflows([])).toBe("clear");
  });

  test("is clear when no workflow runs on a comment", () => {
    expect(
      judgeCommentWorkflows([
        readable("a.yml", ["push", "pull_request", "issues"]),
      ]),
    ).toBe("clear");
  });

  test.each([
    "issue_comment",
    "pull_request_review_comment",
    "pull_request_review",
  ])("finds a workflow that runs on %s", (trigger) => {
    expect(judgeCommentWorkflows([readable("a.yml", ["push", trigger])])).toBe(
      "comment_workflow",
    );
  });

  test.each([
    "Issue_Comment",
    "ISSUE_COMMENT",
    "Pull_Request_Review_Comment",
    "PULL_REQUEST_REVIEW",
  ])("finds a workflow that spells %s in other letters", (trigger) => {
    expect(judgeCommentWorkflows([readable("a.yml", [trigger])])).toBe(
      "comment_workflow",
    );
  });

  test("is unreadable when the folder cannot be read", () => {
    expect(judgeCommentWorkflows(UNREADABLE)).toBe("unreadable");
  });

  test("is unreadable when a file cannot be read", () => {
    expect(
      judgeCommentWorkflows([readable("a.yml", ["push"]), unreadableFile]),
    ).toBe("unreadable");
  });

  test("prefers the comment workflow that is known over a file that is unreadable", () => {
    expect(
      judgeCommentWorkflows([
        unreadableFile,
        readable("a.yml", ["issue_comment"]),
      ]),
    ).toBe("comment_workflow");
  });
});

describe("strictestCommentVerdict", () => {
  test.each([
    [["clear", "clear"], "clear"],
    [["clear", "unreadable"], "unreadable"],
    [["unreadable", "clear"], "unreadable"],
    [["clear", "comment_workflow"], "comment_workflow"],
    [["comment_workflow", "clear"], "comment_workflow"],
    [["unreadable", "comment_workflow"], "comment_workflow"],
    [["comment_workflow", "unreadable"], "comment_workflow"],
    [["unreadable", "unreadable"], "unreadable"],
  ] as const)("takes the stricter of %j", (verdicts, expected) => {
    expect(strictestCommentVerdict(verdicts)).toBe(expected);
  });

  test("is clear when there is nothing to take", () => {
    expect(strictestCommentVerdict([])).toBe("clear");
  });
});
