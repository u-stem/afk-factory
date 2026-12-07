import { describe, expect, test } from "bun:test";

import type { CiCheckOutcome } from "@/server/application/check-ci-exposure";
import type { RepositoryCheckOutcome } from "@/server/application/check-repository";
import type {
  FoundRepository,
  GithubAnswer,
} from "@/server/application/ports/github-repositories";
import type {
  LeakScanResult,
  LeakTextInput,
} from "@/server/application/ports/leak-scanner";
import { createPublishPreparation } from "@/server/application/publish-preparation";
import { createRunControl, RunStopped } from "@/server/application/run-control";
import type { PublishOutcome } from "@/server/application/verify-preparation";
import type { ApprovedConfig, ConfigDraft } from "@/server/domain/config-draft";
import {
  type CommitLeakFinding,
  leakFoundDetail,
  prTextLeakDetail,
  type PrTextLeakFinding,
} from "@/server/domain/leak-findings";
import {
  PREPARATION_PR_TITLE,
  preparationPrBody,
} from "@/server/domain/preparation-pr";
import type {
  PublishFailureReason,
  VerificationRecord,
} from "@/server/domain/preparation-verification";
import type { GithubRepository } from "@/server/domain/repository-access";
import type { StoredRepository } from "@/server/domain/repository-identity";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const VERIFIED_SHA = "c".repeat(40);
const COMMIT_SHA = "e".repeat(40);
const WORKTREE = "/runs/prep-p1/worktree";

const DRAFT: ConfigDraft = {
  setup: [],
  checks: [
    { name: "test", run: "bun test", source: null, reason: "runs the tests" },
  ],
  prTemplate: null,
  protectedPaths: [],
  excluded: [],
  removedChecks: [],
  reviewPoints: [],
};

const APPROVAL: ApprovedConfig = {
  setup: [],
  checks: [{ name: "test", run: "bun test" }],
  prTemplate: null,
  protectedPaths: [],
};

const VERIFICATION: VerificationRecord = {
  commands: [{ phase: "checks", name: "test", run: "bun test", ok: true }],
};

const PREPARATION: Preparation = {
  ...newAttempt({
    id: "p1",
    repository: { githubId: "R_1", fullName: "acme/web" },
    trigger: "auto",
    baseSha: "b".repeat(40),
    now: NOW,
  }),
  state: "verifying",
  draft: DRAFT,
  approval: APPROVAL,
  verifiedSha: VERIFIED_SHA,
  commitSha: COMMIT_SHA,
  verification: VERIFICATION,
};

// 別のリポジトリの行。
const OTHER: StoredRepository = {
  id: "r2",
  productId: "blog",
  fullName: "acme/api",
  githubId: "R_2",
};

const REGISTERED: readonly StoredRepository[] = [
  { id: "r1", productId: "store", fullName: "acme/web", githubId: "R_1" },
  OTHER,
  // 名前は変わる前のものだが、ID で同じリポジトリと分かる行。
  { id: "r3", productId: "docs", fullName: "acme/old-web", githubId: "R_1" },
];

// 試みの名前で引いたときの、試みと同じ ID のリポジトリ。
const GITHUB_REPOSITORY: GithubRepository = {
  githubId: "R_1",
  fullName: "acme/web",
  isPrivate: false,
  isArchived: false,
  permission: "WRITE",
  owner: { kind: "user", login: "me" },
};

const RENAMED: RepositoryCheckOutcome = {
  kind: "allowed",
  fullName: "acme/web-renamed",
  githubId: "R_1",
};

const FILE_FINDING: CommitLeakFinding = {
  kind: "file",
  rule: "aws-access-token",
  file: ".afk-factory/config.json",
  line: 3,
  commit: COMMIT_SHA,
};

const TEXT_FINDING: PrTextLeakFinding = {
  kind: "pr_text",
  rule: "github-pat",
  field: "body",
  line: 5,
};

type CiTarget = {
  readonly productId: string | null;
  readonly fullName: string;
  readonly githubId: string | null;
};

type Options = {
  readonly preparation?: Preparation;
  readonly registered?: readonly StoredRepository[];
  readonly scan?: LeakScanResult<CommitLeakFinding>;
  readonly scanText?: LeakScanResult<PrTextLeakFinding>;
  /** 試みの名前で引いたときの GitHub の答え。省くと、試みと同じ ID のリポジトリ。 */
  readonly named?: GithubAnswer<FoundRepository>;
  /** 製品の ID ごとのリポジトリの確かめの答え。省くと `allowed`。 */
  readonly access?: Readonly<Record<string, RepositoryCheckOutcome>>;
  /** 製品の ID ごとの CI の答え。省くと `clear`。 */
  readonly ci?: Readonly<Record<string, CiCheckOutcome>>;
  /** 使われているブランチ。 */
  readonly taken?: readonly string[];
  readonly push?: { readonly ok: boolean; readonly detail: string };
  readonly create?:
    | { ok: true; number: number; url: string; reused: boolean }
    | { ok: false; detail: string };
  /** 指定した手順の中で、止める合図を出す。 */
  readonly stopDuring?:
    "access" | "name" | "scan" | "ci" | "branch" | "scanText";
};

function setUp(options: Options = {}) {
  const calls: string[] = [];
  const ciTargets: CiTarget[] = [];
  const accessChecks: unknown[] = [];
  const nameLookups: string[] = [];
  const texts: Omit<LeakTextInput, "signal">[] = [];
  const pushes: unknown[] = [];
  const creates: unknown[] = [];
  const control = createRunControl();
  const stop = control.begin("p1");
  const halt = (step: Options["stopDuring"]) => {
    if (options.stopDuring === step) control.stop("p1");
  };
  const publish = createPublishPreparation({
    checkRepository: async (productId, fullName, checkOptions) => {
      calls.push(`access ${productId}`);
      accessChecks.push({ productId, fullName, options: checkOptions });
      halt("access");
      return (
        options.access?.[productId ?? "none"] ?? {
          kind: "allowed",
          fullName: PREPARATION.fullName,
          githubId: "R_1",
        }
      );
    },
    github: {
      findByName: async (fullName) => {
        nameLookups.push(fullName);
        halt("name");
        return (
          options.named ?? {
            ok: true,
            value: { viewerLogin: "me", repository: GITHUB_REPOSITORY },
          }
        );
      },
    },
    leaks: {
      scan: async (input) => {
        calls.push(`scan ${input.fullName} ${input.from} ${input.to}`);
        halt("scan");
        return options.scan ?? { kind: "clean" };
      },
      scanText: async ({ title, body }) => {
        calls.push("scanText");
        texts.push({ title, body });
        halt("scanText");
        return options.scanText ?? { kind: "clean" };
      },
    },
    products: {
      listRegisteredRepositories: () => options.registered ?? REGISTERED,
    },
    checkCiExposure: async (target) => {
      calls.push(`ci ${target.productId}`);
      ciTargets.push(target);
      halt("ci");
      return (
        options.ci?.[target.productId ?? "none"] ?? {
          kind: "clear",
        }
      );
    },
    git: {
      branchTaken: async (fullName, branch) => {
        calls.push(`branchTaken ${fullName} ${branch}`);
        halt("branch");
        return (options.taken ?? []).includes(branch);
      },
    },
    gitTurn: async (task) => {
      calls.push("turn");
      return task();
    },
    pullRequests: {
      push: async (input) => {
        calls.push(`push critical=${!control.canStop("p1")}`);
        pushes.push(input);
        return options.push ?? { ok: true, detail: "" };
      },
      create: async (input) => {
        calls.push("create");
        creates.push(input);
        return (
          options.create ?? {
            ok: true,
            number: 7,
            url: "https://github.com/acme/web/pull/7",
            reused: false,
          }
        );
      },
    },
  });
  const run = () =>
    publish({
      preparation: options.preparation ?? PREPARATION,
      worktree: WORKTREE,
      defaultBranch: "main",
      stop,
    });
  return {
    run,
    calls,
    accessChecks,
    nameLookups,
    ciTargets,
    texts,
    pushes,
    creates,
    stop,
  };
}

// 投げた値を返す。投げなければ undefined。
async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

const EXPECTED_BODY = preparationPrBody({
  draft: DRAFT,
  approval: APPROVAL,
  verification: VERIFICATION,
});

describe("createPublishPreparation", () => {
  test("publishes the commit as a pull request", async () => {
    const { run } = setUp();
    expect(await run()).toEqual({
      kind: "published",
      branch: "chore/afk-config",
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
  });

  test("runs the steps in order", async () => {
    const { run, calls } = setUp();
    await run();
    expect(calls).toEqual([
      "access store",
      "access docs",
      `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`,
      "ci store",
      "ci docs",
      "turn",
      "branchTaken acme/web chore/afk-config",
      "scanText",
      "push critical=true",
      "create",
    ]);
  });

  test.each<[string, Options, string[]]>([
    [
      "the repository cannot be pushed to",
      { access: { store: { kind: "denied", reason: "no_push" } } },
      ["access store"],
    ],
    [
      "the commit scan finds a secret",
      { scan: { kind: "found", findings: [FILE_FINDING] } },
      [
        "access store",
        "access docs",
        `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`,
      ],
    ],
    [
      "the commit scan fails",
      { scan: { kind: "failed", detail: "gitleaks exited with 2" } },
      [
        "access store",
        "access docs",
        `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`,
      ],
    ],
    [
      "the CI is blocked",
      { ci: { store: { kind: "needs_decision", repositoryId: "r1" } } },
      [
        "access store",
        "access docs",
        `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`,
        "ci store",
      ],
    ],
    [
      "the text scan finds a secret",
      { scanText: { kind: "found", findings: [TEXT_FINDING] } },
      [
        "access store",
        "access docs",
        `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`,
        "ci store",
        "ci docs",
        "turn",
        "branchTaken acme/web chore/afk-config",
        "scanText",
      ],
    ],
    [
      "the push fails",
      { push: { ok: false, detail: "rejected" } },
      [
        "access store",
        "access docs",
        `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`,
        "ci store",
        "ci docs",
        "turn",
        "branchTaken acme/web chore/afk-config",
        "scanText",
        "push critical=true",
      ],
    ],
  ])("goes no further when %s", async (_case, options, expected) => {
    const { run, calls } = setUp(options);
    await run();
    expect(calls).toEqual(expected);
  });

  test.each<[string, Options]>([
    [
      "the commit scan",
      { stopDuring: "scan", scan: { kind: "failed", detail: "aborted" } },
    ],
    [
      "the text scan",
      {
        stopDuring: "scanText",
        scanText: { kind: "failed", detail: "aborted" },
      },
    ],
  ])(
    "reports a stop rather than a failed scan when stopped during %s",
    async (_case, options) => {
      const { run } = setUp(options);
      expect(await thrown(run())).toBeInstanceOf(RunStopped);
    },
  );

  test.each<[string, LeakScanResult<CommitLeakFinding>, PublishOutcome]>([
    [
      "found",
      { kind: "found", findings: [FILE_FINDING] },
      {
        kind: "failed",
        reason: "leak_found",
        detail: leakFoundDetail([FILE_FINDING], 7, { agentRetry: false }),
        branch: null,
      },
    ],
    [
      "failed",
      { kind: "failed", detail: "gitleaks exited with 2" },
      {
        kind: "failed",
        reason: "leak_scan_failed",
        detail: "gitleaks exited with 2",
        branch: null,
      },
    ],
  ])("fails when the commit scan %s", async (_case, scan, outcome) => {
    const { run } = setUp({ scan });
    expect(await run()).toEqual(outcome);
  });

  test("does not say that the agent writes new commits on a retry", async () => {
    const { run } = setUp({
      scan: {
        kind: "found",
        findings: [{ kind: "header", rule: "github-pat", commit: COMMIT_SHA }],
      },
    });

    const outcome = await run();

    expect(
      outcome.kind === "failed" ? outcome.detail?.split("\n").at(-1) : null,
    ).toBe(
      "findings in commit messages cannot be allowed through .gitleaksignore",
    );
  });

  test("pushes nothing when the commit scan finds a secret", async () => {
    const { run, pushes } = setUp({
      scan: { kind: "found", findings: [FILE_FINDING] },
    });
    await run();
    expect(pushes).toEqual([]);
  });

  test("checks the repository in every live product that registers it, without a remembered answer", async () => {
    const { run, accessChecks } = setUp();
    await run();
    expect(accessChecks).toEqual([
      { productId: "store", fullName: "acme/web", options: { reuse: false } },
      {
        productId: "docs",
        fullName: "acme/old-web",
        options: { reuse: false },
      },
    ]);
  });

  test("checks the repository without a product when no live product registers it", async () => {
    const { run, accessChecks } = setUp({ registered: [OTHER] });
    await run();
    expect(accessChecks).toEqual([
      { productId: null, fullName: "acme/web", options: { reuse: false } },
    ]);
  });

  test.each<
    [string, RepositoryCheckOutcome, PublishFailureReason, string | null]
  >([
    [
      "not found",
      { kind: "denied", reason: "not_found" },
      "access_not_found",
      null,
    ],
    [
      "outside the owner",
      { kind: "denied", reason: "owner_outside" },
      "access_owner_outside",
      null,
    ],
    [
      "no push permission",
      { kind: "denied", reason: "no_push" },
      "access_no_push",
      null,
    ],
    [
      "archived",
      { kind: "denied", reason: "archived" },
      "access_archived",
      null,
    ],
    [
      "not checkable",
      { kind: "failed", failure: "gh_network" },
      "access_unchecked",
      "gh_network",
    ],
  ])(
    "fails when the repository is %s",
    async (_case, answer, reason, detail) => {
      const { run } = setUp({ access: { docs: answer } });
      expect(await run()).toEqual({
        kind: "failed",
        reason,
        detail,
        branch: null,
      });
    },
  );

  test("asks GitHub nothing about the name when the checked name is the name of the attempt", async () => {
    const { run, nameLookups } = setUp();
    await run();
    expect(nameLookups).toEqual([]);
  });

  test("asks GitHub for the name of the attempt when the repository was renamed", async () => {
    const { run, nameLookups } = setUp({ access: { store: RENAMED } });
    await run();
    expect(nameLookups).toEqual(["acme/web"]);
  });

  test("asks GitHub for the name of the attempt once however many products register the repository", async () => {
    const { run, nameLookups } = setUp({
      access: { store: RENAMED, docs: RENAMED },
    });
    await run();
    expect(nameLookups).toHaveLength(1);
  });

  test("stops after a stop signal during the name check", async () => {
    const { run } = setUp({ access: { store: RENAMED }, stopDuring: "name" });
    expect(await thrown(run())).toBeInstanceOf(RunStopped);
  });

  test("pushes nothing after a stop signal during the name check", async () => {
    const { run, pushes } = setUp({
      access: { store: RENAMED },
      stopDuring: "name",
    });
    await run().catch(() => undefined);
    expect(pushes).toEqual([]);
  });

  test("publishes when the name of the attempt still points at the same repository after a rename", async () => {
    const { run } = setUp({ access: { store: RENAMED } });
    expect(await run()).toMatchObject({ kind: "published" });
  });

  test.each<[string, Options, PublishOutcome]>([
    [
      "the old name was taken by another repository",
      {
        access: { store: RENAMED },
        named: {
          ok: true,
          value: {
            viewerLogin: "me",
            repository: { ...GITHUB_REPOSITORY, githubId: "R_9" },
          },
        },
      },
      { kind: "failed", reason: "access_renamed", detail: null, branch: null },
    ],
    [
      "the old name points at nothing",
      {
        access: { store: RENAMED },
        named: { ok: true, value: { viewerLogin: "me", repository: null } },
      },
      { kind: "failed", reason: "access_renamed", detail: null, branch: null },
    ],
    [
      "the checked repository has no ID",
      { access: { store: { ...RENAMED, githubId: null } } },
      { kind: "failed", reason: "access_renamed", detail: null, branch: null },
    ],
    [
      "GitHub cannot be asked about the name",
      {
        access: { store: RENAMED },
        named: { ok: false, failure: "gh_timeout" },
      },
      {
        kind: "failed",
        reason: "access_unchecked",
        detail: "gh_timeout",
        branch: null,
      },
    ],
  ])("fails when %s", async (_case, options, outcome) => {
    const { run } = setUp(options);
    expect(await run()).toEqual(outcome);
  });

  test("goes no further than the name check when it fails", async () => {
    const { run, calls, pushes } = setUp({
      access: { store: RENAMED },
      named: { ok: false, failure: "gh_timeout" },
    });
    await run();
    expect([calls, pushes]).toEqual([["access store", "access docs"], []]);
  });

  test("stops checking the repository at the first product that is not allowed", async () => {
    const { run, accessChecks } = setUp({
      access: { store: { kind: "denied", reason: "no_push" } },
    });
    await run();
    expect(accessChecks).toHaveLength(1);
  });

  test("scans nothing and pushes nothing when the repository is denied", async () => {
    const { run, pushes, calls } = setUp({
      access: { store: { kind: "denied", reason: "archived" } },
    });
    await run();
    expect([pushes, calls.some((call) => call.startsWith("scan"))]).toEqual([
      [],
      false,
    ]);
  });

  test("checks the CI in every live product that registers the repository", async () => {
    const { run, ciTargets } = setUp();
    await run();
    expect(ciTargets).toEqual([
      { productId: "store", fullName: "acme/web", githubId: "R_1" },
      { productId: "docs", fullName: "acme/old-web", githubId: "R_1" },
    ]);
  });

  test("checks the CI without a product when no live product registers the repository", async () => {
    const { run, ciTargets } = setUp({ registered: [OTHER] });
    await run();
    expect(ciTargets).toEqual([
      { productId: null, fullName: "acme/web", githubId: "R_1" },
    ]);
  });

  test.each<[string, CiCheckOutcome, string | null]>([
    ["needs a decision", { kind: "needs_decision", repositoryId: "r3" }, null],
    [
      "cannot be checked",
      { kind: "failed", failure: "gh_network" },
      "could not check the CI: gh_network",
    ],
  ])("fails when the CI %s", async (_case, answer, detail) => {
    const { run } = setUp({ ci: { docs: answer } });
    expect(await run()).toEqual({
      kind: "failed",
      reason: "ci_blocked",
      detail,
      branch: null,
    });
  });

  test("stops checking the CI at the first product that is not clear", async () => {
    const { run, ciTargets } = setUp({
      ci: { store: { kind: "needs_decision", repositoryId: "r1" } },
    });
    await run();
    expect(ciTargets.map((target) => target.productId)).toEqual(["store"]);
  });

  test("pushes nothing when the CI is blocked", async () => {
    const { run, pushes } = setUp({
      ci: { store: { kind: "needs_decision", repositoryId: "r1" } },
    });
    await run();
    expect(pushes).toEqual([]);
  });

  test("picks the first free branch", async () => {
    const { run } = setUp({
      taken: ["chore/afk-config", "chore/afk-config-2"],
    });
    expect(await run()).toMatchObject({ branch: "chore/afk-config-3" });
  });

  test("pushes to the branch of the attempt when it has one", async () => {
    const { run, pushes } = setUp({
      preparation: { ...PREPARATION, branch: "chore/afk-config-2" },
      taken: ["chore/afk-config", "chore/afk-config-2"],
    });
    await run();
    expect(pushes).toMatchObject([{ branch: "chore/afk-config-2" }]);
  });

  test("does not look for a free branch when the attempt has one", async () => {
    const { run, calls } = setUp({
      preparation: { ...PREPARATION, branch: "chore/afk-config-2" },
    });
    await run();
    expect(calls.some((call) => call.startsWith("branchTaken"))).toBe(false);
  });

  test("scans the fixed title and the built body", async () => {
    const { run, texts } = setUp();
    await run();
    expect(texts).toEqual([
      { title: PREPARATION_PR_TITLE, body: EXPECTED_BODY },
    ]);
  });

  test.each<[string, LeakScanResult<PrTextLeakFinding>, PublishOutcome]>([
    [
      "found",
      { kind: "found", findings: [TEXT_FINDING] },
      {
        kind: "failed",
        reason: "text_leak",
        detail: prTextLeakDetail([TEXT_FINDING], { agentRetry: false }),
        branch: null,
      },
    ],
    [
      "failed",
      { kind: "failed", detail: "gitleaks timed out" },
      {
        kind: "failed",
        reason: "leak_scan_failed",
        detail: "gitleaks timed out",
        branch: null,
      },
    ],
  ])("fails when the text scan %s", async (_case, scanText, outcome) => {
    const { run } = setUp({ scanText });
    expect(await run()).toEqual(outcome);
  });

  test("does not say that the agent writes the pull request text again on a retry", async () => {
    const { run } = setUp({
      scanText: { kind: "found", findings: [TEXT_FINDING] },
    });

    const outcome = await run();

    expect(
      outcome.kind === "failed" ? outcome.detail?.split("\n").at(-1) : null,
    ).toBe("the pull request text cannot be allowed through .gitleaksignore");
  });

  test("pushes nothing when the text scan finds a secret", async () => {
    const { run, pushes } = setUp({
      scanText: { kind: "found", findings: [TEXT_FINDING] },
    });
    await run();
    expect(pushes).toEqual([]);
  });

  test("pushes the commit to the branch from the worktree", async () => {
    const { run, pushes } = setUp();
    await run();
    expect(pushes).toEqual([
      {
        fullName: "acme/web",
        worktree: WORKTREE,
        branch: "chore/afk-config",
        sha: COMMIT_SHA,
      },
    ]);
  });

  test("fails when the push fails", async () => {
    const { run } = setUp({ push: { ok: false, detail: "rejected" } });
    expect(await run()).toEqual({
      kind: "failed",
      reason: "push_failed",
      detail: "rejected",
      branch: null,
    });
  });

  test("opens no pull request when the push fails", async () => {
    const { run, creates } = setUp({ push: { ok: false, detail: "x" } });
    await run();
    expect(creates).toEqual([]);
  });

  test("opens the pull request against the default branch", async () => {
    const { run, creates } = setUp();
    await run();
    expect(creates).toEqual([
      {
        fullName: "acme/web",
        head: "chore/afk-config",
        sha: COMMIT_SHA,
        base: "main",
        title: PREPARATION_PR_TITLE,
        body: EXPECTED_BODY,
      },
    ]);
  });

  test("fails when the pull request cannot be opened", async () => {
    const { run } = setUp({ create: { ok: false, detail: "HTTP 422" } });
    expect(await run()).toEqual({
      kind: "failed",
      reason: "pr_failed",
      detail: "HTTP 422",
      branch: "chore/afk-config",
    });
  });

  test("publishes a pull request that was already open on the branch", async () => {
    const { run } = setUp({
      create: { ok: true, number: 9, url: "https://x/9", reused: true },
    });
    expect(await run()).toEqual({
      kind: "published",
      branch: "chore/afk-config",
      prNumber: 9,
      prUrl: "https://x/9",
    });
  });

  test.each(["access", "scan", "ci", "branch", "scanText"] as const)(
    "stops after a stop signal during %s",
    async (step) => {
      const { run } = setUp({ stopDuring: step });
      expect(await thrown(run())).toBeInstanceOf(RunStopped);
    },
  );

  test.each(["access", "scan", "ci", "branch", "scanText"] as const)(
    "pushes nothing after a stop signal during %s",
    async (step) => {
      const { run, pushes } = setUp({ stopDuring: step });
      await run().catch(() => undefined);
      expect(pushes).toEqual([]);
    },
  );

  test.each([
    ["verified commit", { verifiedSha: null }],
    ["commit", { commitSha: null }],
    ["approval", { approval: null }],
    ["draft", { draft: null }],
    ["verification", { verification: null }],
  ] as const)("throws when the attempt has no %s", async (_case, change) => {
    const { run } = setUp({ preparation: { ...PREPARATION, ...change } });
    expect(await thrown(run())).toHaveProperty(
      "message",
      expect.stringContaining("The attempt to publish has no"),
    );
  });
});
