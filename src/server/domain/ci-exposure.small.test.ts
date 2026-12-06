import { describe, expect, test } from "bun:test";

import {
  type BranchPolicyName,
  type BranchProtection,
  type CiAcceptance,
  type CiEnvironment,
  type CiExposureCheck,
  ciExposureState,
  type CiExposureView,
  ciExposureView,
  type CiFinding,
  ciFindingsKey,
  type CiSettings,
  couldMatchAgentBranch,
  type DeploymentBranchPolicy,
  environmentRestriction,
  excludesAgentBranches,
  holdsCiFiles,
  judgeCiExposure,
  latestAcceptance,
  needsBranchPolicyNames,
  needsBranchProtection,
  reusableCiExposure,
  RULESET_ALL_BRANCHES,
  rulesetCouldMatchAgentBranch,
  UNREADABLE,
  WORKFLOW_FILES_SOURCE,
} from "@/server/domain/ci-exposure";

const CHECKED_AT = new Date("2026-12-05T09:00:00.000Z");
const DECIDED_AT = new Date("2026-12-05T09:05:00.000Z");
const SOON = new Date("2026-12-05T09:01:00.000Z");
const TEN_MINUTES_LATER = new Date("2026-12-05T09:10:00.000Z");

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

function check(findings: readonly CiFinding[]): CiExposureCheck {
  return { findings, checkedAt: CHECKED_AT, actionsEnabled: true };
}

function acceptance(accepted: readonly CiFinding[]): CiAcceptance {
  return { accepted, decidedAt: DECIDED_AT, choice: "accept" };
}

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
      workflows: [{ path: ".github/workflows/a.yml", triggers: ["status"] }],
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

describe("ciExposureState", () => {
  test("is unchecked before the first check", () => {
    expect(ciExposureState(null, null)).toBe("unchecked");
  });

  test("is safe without findings even after an acceptance", () => {
    expect(ciExposureState(check([]), acceptance([NPM_TOKEN]))).toBe("safe");
  });

  test("needs a decision for findings nobody accepted", () => {
    expect(ciExposureState(check([NPM_TOKEN]), null)).toBe("needs_decision");
  });

  test.each<[string, CiFinding]>([
    ["repository secret", NPM_TOKEN],
    ["organization secret", DEPLOY_KEY],
    ["environment secret", API_KEY],
    ["write token", TOKEN_WRITE],
    ["approving reviews", CAN_APPROVE],
    ["unreadable setting", UNREADABLE_SECRETS],
    ["unreadable environment setting", UNREADABLE_PREVIEW],
  ])(
    "is accepted when the same finding was accepted (%s)",
    (_case, finding) => {
      expect(
        ciExposureState(check([finding]), acceptance([{ ...finding }])),
      ).toBe("accepted");
    },
  );

  test("stays accepted when findings went away", () => {
    expect(
      ciExposureState(check([NPM_TOKEN]), acceptance([NPM_TOKEN, TOKEN_WRITE])),
    ).toBe("accepted");
  });

  test("needs a decision again when a finding was added", () => {
    expect(
      ciExposureState(check([NPM_TOKEN, TOKEN_WRITE]), acceptance([NPM_TOKEN])),
    ).toBe("needs_decision");
  });

  test.each<[string, CiFinding, CiFinding]>([
    [
      "another secret name",
      NPM_TOKEN,
      { kind: "repository_secret", name: "PYPI_TOKEN" },
    ],
    [
      "the same name in the organization",
      NPM_TOKEN,
      { kind: "organization_secret", name: "NPM_TOKEN" },
    ],
    [
      "another environment",
      API_KEY,
      { kind: "environment_secret", environment: "staging", name: "API_KEY" },
    ],
    [
      "another unreadable setting",
      UNREADABLE_SECRETS,
      { kind: "unreadable", source: "environments", environment: null },
    ],
  ])(
    "needs a decision for a finding unlike the accepted one (%s)",
    (_case, accepted, found) => {
      expect(ciExposureState(check([found]), acceptance([accepted]))).toBe(
        "needs_decision",
      );
    },
  );
});

describe("reusableCiExposure", () => {
  test.each<[string, CiExposureCheck, CiAcceptance | null]>([
    ["safe", check([]), null],
    ["accepted", check([NPM_TOKEN]), acceptance([NPM_TOKEN])],
  ])("reuses a fresh result (%s)", (_case, last, accepted) => {
    expect(reusableCiExposure(last, accepted, SOON)).toBe(true);
  });

  test.each<[string, CiExposureCheck | null, Date]>([
    ["unchecked", null, SOON],
    ["needs a decision", check([NPM_TOKEN]), SOON],
    ["ten minutes old", check([]), TEN_MINUTES_LATER],
  ])("asks GitHub again (%s)", (_case, last, now) => {
    expect(reusableCiExposure(last, null, now)).toBe(false);
  });
});

describe("ciExposureView", () => {
  test("shows the state, the findings, and the times", () => {
    const expected: CiExposureView = {
      state: "accepted",
      findings: [NPM_TOKEN],
      findingsKey: ciFindingsKey([NPM_TOKEN]),
      checkedAt: CHECKED_AT,
      acceptedAt: DECIDED_AT,
    };

    expect(ciExposureView(check([NPM_TOKEN]), acceptance([NPM_TOKEN]))).toEqual(
      expected,
    );
  });

  test("shows an unchecked repository without times", () => {
    expect(ciExposureView(null, null)).toEqual({
      state: "unchecked",
      findings: [],
      findingsKey: "[]",
      checkedAt: null,
      acceptedAt: null,
    });
  });
});

describe("ciFindingsKey", () => {
  test("gives the same key whatever the order", () => {
    expect(ciFindingsKey([NPM_TOKEN, DEPLOY_KEY])).toBe(
      ciFindingsKey([DEPLOY_KEY, NPM_TOKEN]),
    );
  });

  test("gives the same key when a finding repeats", () => {
    expect(ciFindingsKey([NPM_TOKEN, NPM_TOKEN])).toBe(
      ciFindingsKey([NPM_TOKEN]),
    );
  });

  test("gives another key for another set", () => {
    expect(ciFindingsKey([NPM_TOKEN])).not.toBe(
      ciFindingsKey([NPM_TOKEN, DEPLOY_KEY]),
    );
  });

  test("gives another key for the same name of another kind", () => {
    expect(
      ciFindingsKey([{ kind: "organization_secret", name: "NPM_TOKEN" }]),
    ).not.toBe(ciFindingsKey([NPM_TOKEN]));
  });

  test("gives a key for no findings", () => {
    expect(ciFindingsKey([])).toBe("[]");
  });
});

describe("latestAcceptance", () => {
  function owned(fullName: string, githubId: string | null, decidedAt: Date) {
    return { fullName, githubId, decidedAt };
  }

  test("picks the last acceptance of the same GitHub id", () => {
    const first = owned("acme/web", "R_1", CHECKED_AT);
    const second = owned("acme/site", "R_1", DECIDED_AT);

    expect(
      latestAcceptance({ fullName: "acme/site", githubId: "R_1" }, [
        first,
        second,
      ]),
    ).toBe(second);
  });

  test("ignores another repository that held the name", () => {
    expect(
      latestAcceptance({ fullName: "acme/web", githubId: "R_2" }, [
        owned("acme/web", "R_1", CHECKED_AT),
      ]),
    ).toBeUndefined();
  });

  test.each([
    [
      "the repository has no id",
      { fullName: "acme/web", githubId: null },
      owned("Acme/Web", "R_1", CHECKED_AT),
    ],
    [
      "the acceptance has no id",
      { fullName: "Acme/Web", githubId: "R_1" },
      owned("acme/web", null, CHECKED_AT),
    ],
  ])(
    "matches by the name without regard to case (%s)",
    (_case, repository, accepted) => {
      expect(latestAcceptance(repository, [accepted])).toBe(accepted);
    },
  );

  test("ignores an acceptance of another name without an id", () => {
    expect(
      latestAcceptance({ fullName: "acme/web", githubId: null }, [
        owned("acme/api", null, CHECKED_AT),
      ]),
    ).toBeUndefined();
  });
});

describe("held state", () => {
  const AT = new Date("2026-12-06T09:00:00.000Z");
  const NOW = new Date("2026-12-06T09:05:00.000Z");
  const TOKEN: CiFinding = { kind: "repository_secret", name: "NPM_TOKEN" };
  const OTHER: CiFinding = { kind: "token_write" };
  const CHECK: CiExposureCheck = {
    findings: [TOKEN],
    checkedAt: AT,
    actionsEnabled: true,
  };
  const HOLD: CiAcceptance = {
    accepted: [TOKEN],
    decidedAt: AT,
    choice: "hold_ci_files",
  };
  const ACCEPT: CiAcceptance = { ...HOLD, choice: "accept" };

  test("holds the CI files when the latest choice covers the findings", () => {
    expect(ciExposureState(CHECK, HOLD)).toBe("held");
  });

  test("asks for a decision when a new finding is outside the held findings", () => {
    expect(ciExposureState({ ...CHECK, findings: [TOKEN, OTHER] }, HOLD)).toBe(
      "needs_decision",
    );
  });

  test("reuses a fresh held result", () => {
    expect(reusableCiExposure(CHECK, HOLD, NOW)).toBe(true);
  });

  test.each<[string, CiExposureCheck | null, CiAcceptance | null, boolean]>([
    [
      "Actions disabled",
      { ...CHECK, findings: [], actionsEnabled: false },
      null,
      false,
    ],
    ["accepted without holding", CHECK, ACCEPT, false],
    ["held", CHECK, HOLD, true],
    [
      "an acceptance that no longer covers the findings",
      { ...CHECK, findings: [TOKEN, OTHER] },
      ACCEPT,
      true,
    ],
    ["safe", { ...CHECK, findings: [] }, null, true],
    ["a decision needed", CHECK, null, true],
    ["unchecked", null, null, true],
  ])(
    "tells whether to hold the CI files (%s)",
    (_case, check, acceptance, expected) => {
      expect(holdsCiFiles(check, acceptance)).toBe(expected);
    },
  );
});

describe("workflow findings", () => {
  const A_YML = ".github/workflows/a.yml";
  const unreadable = (path: string): CiFinding => ({
    kind: "unreadable",
    source: WORKFLOW_FILES_SOURCE,
    environment: null,
    path,
  });

  test("finds the base-context triggers in the order of the list", () => {
    expect(
      judgeCiExposure({
        ...SAFE,
        workflows: [
          { path: A_YML, triggers: ["push", "status", "pull_request_target"] },
        ],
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
        workflows: [{ path: A_YML, triggers: ["issue_comment"] }],
      }),
    ).toEqual([
      { kind: "base_context_workflow", path: A_YML, trigger: "issue_comment" },
    ]);
  });

  test("finds nothing in a workflow without base-context triggers", () => {
    expect(
      judgeCiExposure({
        ...SAFE,
        workflows: [{ path: A_YML, triggers: ["push", "pull_request"] }],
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

  test("tells unreadable workflow files apart by their paths", () => {
    expect(ciFindingsKey([unreadable(A_YML)])).not.toBe(
      ciFindingsKey([unreadable(".github/workflows/b.yml")]),
    );
  });

  test("tells base-context findings apart by their triggers", () => {
    const finding = (trigger: "status" | "workflow_run"): CiFinding => ({
      kind: "base_context_workflow",
      path: A_YML,
      trigger,
    });

    expect(ciFindingsKey([finding("status")])).not.toBe(
      ciFindingsKey([finding("workflow_run")]),
    );
  });

  test("asks for a decision when another workflow becomes unreadable", () => {
    expect(
      ciExposureState(
        {
          findings: [unreadable(A_YML), unreadable(".github/workflows/b.yml")],
          checkedAt: CHECKED_AT,
          actionsEnabled: true,
        },
        {
          accepted: [unreadable(A_YML)],
          decidedAt: DECIDED_AT,
          choice: "accept",
        },
      ),
    ).toBe("needs_decision");
  });
});
