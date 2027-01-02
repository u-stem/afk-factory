import { describe, expect, test } from "bun:test";

import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import type { PrText } from "@/server/application/ports/pr-text";
import type { RunChanges } from "@/server/application/ports/run-repository";
import { RunStopped } from "@/server/application/run-control";
import {
  type AgentSession,
  MS_PER_MINUTE,
  RunPaused,
} from "@/server/application/run-work-item-context";
import {
  BASE,
  BRANCH,
  createFakePrePrReviews,
  fakeContext,
  HEAD,
  NO_GIT,
  START,
  TRAILER,
} from "@/server/application/run-work-item-context.test-support";
import { FIX_FINDINGS_OPENING } from "@/server/application/run-work-item-fix-findings-prompts";
import { publish } from "@/server/application/run-work-item-publish";
import type { Verified } from "@/server/application/run-work-item-verify";
import type { TreeChange } from "@/server/domain/ci-files";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { PrePrReview } from "@/server/domain/pre-pr-review";
import {
  PRE_PR_FIX_LIMITS,
  type PrePrFindingDraft,
  type PrePrReviewFix,
} from "@/server/domain/pre-pr-review-fix";
import type {
  FindingLabel,
  ReviewReport,
} from "@/server/domain/pull-request-review";
import { SEMVER_RANGES } from "@/server/infrastructure/npm/semver-range";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const FIXED = "e".repeat(40);
const SIGNED = `feat: add search\n\n${TRAILER}`;
const TEXT: PrText = { title: "feat: add search", body: "Added search." };

const VERIFIED: Verified = {
  fixCount: 0,
  checkMs: 0,
  commits: HEAD,
  head: HEAD,
  config: { checks: [], protectedPaths: [] },
};

function change(path: string): TreeChange {
  return { status: "M", path, oldMode: "100644", newMode: "100644" };
}

const WORKFLOW = change(".github/workflows/ci.yml");

function counted(path: string): TreeDiffEntry {
  return { ...change(path), oldOid: null, newOid: null, added: 1, deleted: 0 };
}

// 完了した起動の結果。中身は使わない。
const COMPLETED = {
  kind: "completed",
  sessionId: "session-x",
  totalCostUsd: 0,
  resultText: "done",
  structuredOutput: {},
  durationMs: 0,
  rateLimit: null,
} as const;

type Options = {
  /** レビューが見つける指摘の印。省くと、指摘なし。 */
  readonly findings?: readonly FindingLabel[];
  /** 直す起動の答え。省くと、最初の指摘を直したと答える。 */
  readonly answers?: readonly PrePrFindingDraft[];
  /** 直す起動が、足すコミット。省くと、足さない。 */
  readonly fixTip?: string;
  /** 直しが変えるファイル。省くと、`src/a.ts` だけ。 */
  readonly fixChanged?: readonly string[];
  /** 検証のコマンドは、通る。false なら、通らない。 */
  readonly checksPass?: boolean;
  /** レビューが終わった後の、実行の金額の残り(米ドル)。省くと、十分。 */
  readonly budgetAfterReview?: number;
  /** 検証したコミットまでの変更。起点のコミットごと。 */
  readonly changes?: Readonly<Record<string, readonly TreeChange[]>>;
  /** 終点のコミットごとの変更。あれば、起点ごとの変更(`changes`)より先に使う。 */
  readonly changesUpTo?: Readonly<Record<string, readonly TreeChange[]>>;
  /** はじめから持つ、レビューの記録。 */
  readonly reviews?: readonly PrePrReview[];
  /** はじめから持つ、直しの記録。 */
  readonly fixes?: readonly PrePrReviewFix[];
  /** 直す起動の中で、止める。 */
  readonly stopDuringFix?: true;
  /** true なら、人が、検証したコミットの CI のファイルの push を承認した後の、再開した実行。 */
  readonly pushApproved?: true;
  /** 検証したコミットの設定が、検証を1つ持つか。省くと、持たない。 */
  readonly withCheck?: true;
  /** 検証済みの先頭。省くと、`HEAD`。 */
  readonly head?: string;
  /** PR の文を書く手順の、題と本文。 */
  readonly text?: PrText;
  /** 前の流れが作った PR の本文。あれば、その PR を使う。 */
  readonly reusedBody?: string;
  /** 記録の指摘の節(題が空の文)の走査の結果。省くと、見つからない。PR の題と本文の走査は、いつも通る。 */
  readonly sectionScan?: "found" | "failed";
};

function reportOf(labels: readonly FindingLabel[], head: string): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "ok",
    findings: labels.map((label, index) => ({
      path: "src/a.ts",
      line: index + 1,
      label,
      depth: null,
      aspect: null,
      title: `Finding ${index + 1}`,
      body: "",
      checked: [],
    })),
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: head,
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };
}

// 準備を終えた実行を、検証を通った後の PR の段階から流し、読んだものと書いたものを記録する。
function setUp(options: Options = {}) {
  const arrivals: string[] = [];
  const git = { tip: options.head ?? HEAD };
  const pushed: string[] = [];
  const created: { title: string; body: string; sha: string }[] = [];
  const restores: string[] = [];
  const scans: { from: string; to: string }[] = [];
  const diffs: { from: string; to: string }[] = [];
  const written: (readonly TreeChange[])[] = [];
  // 題と本文を書く関数が受け取った、検証した先頭。
  const textHeads: string[] = [];
  const sectionScans: string[] = [];
  const sectionScanPoints: number[] = [];
  const rewritten: string[] = [];
  const events: string[] = [];
  const finished: (RunChanges | undefined)[] = [];
  const reviews = createFakePrePrReviews(options.reviews ?? [], options.fixes);
  let ask = 0;
  const main: AgentSession = {
    work: async (prompt) => {
      events.push(prompt.startsWith(FIX_FINDINGS_OPENING) ? "fix" : "reverify");
      if (options.stopDuringFix === true) throw new RunStopped();
      if (options.fixTip !== undefined) git.tip = options.fixTip;
      return COMPLETED;
    },
    read: async () => COMPLETED,
    keepsCache: () => false,
    answerKeepingCache: async () => COMPLETED,
    answer: async () => {
      events.push("answer");
      ask += 1;
      return { ...COMPLETED, structuredOutput: { ask } };
    },
  };
  const base = fakeContext(NOW, {
    base: BASE,
    usage: {
      ...fakeContext(NOW).usage,
      budgetLeft: () =>
        events.includes("review") ? (options.budgetAfterReview ?? 100) : 100,
      timeLeft: () => 100 * MS_PER_MINUTE,
      runCommand: async () => ({
        ok: options.checksPass !== false,
        output: "FAIL",
      }),
    },
    config: {
      setup: [],
      checks:
        options.withCheck === true ? [{ name: "test", run: "bun test" }] : [],
      prTemplate: null,
      protectedPaths: [],
      workflowChanges: "hold",
    },
    cappedSession: () => main,
    secondarySession: (role) => ({
      work: () => {
        throw new Error("a secondary session must not call work");
      },
      read: async () => {
        events.push("review");
        return COMPLETED;
      },
      keepsCache: () => false,
      answerKeepingCache: async () => COMPLETED,
      answer: async () =>
        role === "claim_check"
          ? { ...COMPLETED, structuredOutput: "answer" }
          : COMPLETED,
    }),
    deps: {
      settings: {
        get: () => ({ ...DEFAULT_FACTORY_SETTINGS, prePrReview: true }),
      },
      prePrReviews: reviews,
      claimChecks: {
        save: () => {},
        find: () => undefined,
        remove: () => {},
      },
      workLog: {
        read: async () => ({ lines: [], headCut: false }),
        countSummaries: async () => 0,
      },
      launchRecords: { listByWorkItem: () => new Map() },
      runs: {
        ...fakeContext(NOW).deps.runs,
        listByWorkItem: () => [],
        findById: () => ({ ...fakeContext(NOW).run, costUsd: 0, activeMs: 0 }),
      },
      splits: {
        ...fakeContext(NOW).deps.splits,
        recordArrival: (_childId, { headSha }) => {
          arrivals.push(headSha);
          return [];
        },
      },
      claimJudge: { jsonSchema: "{}", parse: () => [] },
      reviewReport: {
        jsonSchema: "{}",
        parse: (_value, facts) => ({
          ...reportOf(options.findings ?? [], facts.headSha),
          mode: facts.mode,
          executed: facts.executed,
        }),
      },
      findingAnswers: {
        jsonSchema: "{}",
        parse: (_value, labels) =>
          options.answers ??
          labels.map((_label, index) => ({
            finding: index + 1,
            status: index === 0 ? "fixed" : "declined",
            reply: index === 0 ? "Fixed it" : "Not needed",
          })),
      },
      git: {
        ...NO_GIT,
        writeTextDiff: async () => "",
        changesSince: async (_repo, from, to) => {
          diffs.push({ from, to });
          if (from === HEAD) {
            return (options.fixChanged ?? ["src/a.ts"]).map(change);
          }
          return options.changesUpTo?.[to] ?? options.changes?.[from] ?? [];
        },
        treeDiff: async () => [counted("src/a.ts")],
        readTreeFile: async () => ({ kind: "absent" }),
        readBlob: async () => ({ kind: "text", text: "" }),
        listSymlinks: async () => [],
        currentBranch: async () => BRANCH,
        commitsBetween: async (_repo, _from, to) => [
          { sha: to, message: SIGNED },
        ],
        isClean: async () => true,
        isAncestor: async () => true,
        branchHead: async () => git.tip,
        restoreWorktree: async (_repo, _path, _branch, sha) => {
          events.push("restore");
          restores.push(sha);
          git.tip = sha;
        },
      },
      leaks: {
        scan: async (input) => {
          scans.push({ from: input.from, to: input.to });
          return { kind: "clean" };
        },
        scanText: async (text) => {
          if (text.title !== "") return { kind: "clean" };
          sectionScans.push(text.body);
          sectionScanPoints.push(events.length);
          if (options.sectionScan === "found") {
            return {
              kind: "found",
              findings: [
                { kind: "pr_text", rule: "x", field: "body", line: 1 },
              ],
            };
          }
          return options.sectionScan === "failed"
            ? { kind: "failed", detail: "betterleaks is gone" }
            : { kind: "clean" };
        },
      },
      packageRegistry: {
        lookup: async () => ({ kind: "missing" }),
        readRecord: async () => ({ kind: "missing" }),
      },
      packageRanges: SEMVER_RANGES,
      readOriginRequest: () => null,
      parseToml: (text: string): unknown => Bun.TOML.parse(text),
      parseYaml: (text: string): unknown => Bun.YAML.parse(text),
      dependencyDeadline: () => new AbortController().signal,
      checkPushTarget: async () => ({ kind: "clear" }),
      pullRequests: {
        addLabel: async () => ({ ok: true, detail: "" }),
        commentWithFiles: async () => ({ ok: true, detail: "" }),
        push: async (input) => {
          events.push("push");
          pushed.push(input.sha);
          return { ok: true, detail: "" };
        },
        create: async (input) => {
          events.push("create");
          created.push({
            title: input.title,
            body: input.body,
            sha: input.sha,
          });
          return {
            ok: true,
            number: 7,
            url: "https://github.com/acme/blog/pull/7",
            reused: false,
          };
        },
        findOpen: async () =>
          options.reusedBody === undefined
            ? undefined
            : {
                ok: true as const,
                number: 9,
                url: "https://github.com/acme/blog/pull/9",
              },
        rewriteBody: async (input) => {
          rewritten.push(input.rewrite(options.reusedBody ?? ""));
          return { ok: true, detail: "" };
        },
        state: async () => ({
          state: "open",
          mergeable: "mergeable",
          baseRefName: "main",
          headSha: null,
          approved: false,
          autoMerge: false,
        }),
      },
      workItems: {
        findById: () => undefined,
        setStatus: (_id, _from, _to, change) => {
          finished.push(change.run);
          return true;
        },
        finish: () => true,
        parkForInput: () => false,
      },
      issues: { findByWorkItem: () => undefined },
      products: {
        findRunLimits: () => undefined,
        findRepository: () => undefined,
        listIntakeProducts: () => ({ products: [], unreadable: [] }),
      },
      logError: () => {},
      log: () => {},
    },
  });
  const phased =
    options.reusedBody === undefined
      ? base
      : { ...base, run: { ...base.run, phase: "publishing" as const } };
  const context = options.pushApproved
    ? {
        ...phased,
        run: {
          ...phased.run,
          heldSha: HEAD,
          heldAt: new Date("2026-12-20T08:00:00.000Z"),
          pushAllowedSha: HEAD,
          pushAllowedAt: new Date("2026-12-20T08:30:00.000Z"),
        },
      }
    : phased;
  const verified: Verified = {
    ...VERIFIED,
    commits: options.head ?? HEAD,
    head: options.head ?? HEAD,
    config: { ...VERIFIED.config, checks: context.config?.checks ?? [] },
  };
  return {
    run: () =>
      publish(context, verified, async (changes, head) => {
        events.push("text");
        written.push(changes);
        textHeads.push(head);
        return options.text ?? TEXT;
      }),
    reviews,
    pushed,
    created,
    restores,
    scans,
    sectionScans,
    sectionScanPoints,
    rewritten,
    diffs,
    written,
    textHeads,
    events,
    finished,
    arrivals,
  };
}

async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

const MUST: readonly FindingLabel[] = ["must"];

// 直す前の先頭のレビューの記録と、直しを残した記録。
function reviewedRecord(): PrePrReview {
  return {
    runId: "run-1",
    headSha: HEAD,
    outcome: "reviewed",
    reason: null,
    report: reportOf(MUST, HEAD),
    costUsd: 1,
    activeMs: 1000,
    outsideReadCount: 0,
    forcedReason: null,
    createdAt: NOW,
  };
}

function fixedRecord(): Extract<PrePrReviewFix, { state: "finished" }> & {
  readonly outcome: "fixed";
} {
  return {
    runId: "run-1",
    headSha: HEAD,
    createdAt: NOW,
    state: "finished",
    outcome: "fixed",
    reason: null,
    fixedHeadSha: FIXED,
    findings: [{ status: "fixed", reply: "Fixed it" }],
    costUsd: 0.3,
    activeMs: 1000,
  };
}

describe("publish with the fix of the review findings", () => {
  describe("when the review finds nothing", () => {
    test("does not ask the agent to fix", async () => {
      const world = setUp({ findings: [] });

      await world.run();

      expect(world.events).toEqual(["review", "text", "push", "create"]);
    });

    test("writes no section in the record", async () => {
      const world = setUp({ findings: [] });

      await world.run();

      expect(world.created[0]?.body).not.toContain("PR 前のレビューの指摘");
    });

    test("pushes the verified commit", async () => {
      const world = setUp({ findings: [] });

      await world.run();

      expect(world.pushed).toEqual([HEAD]);
    });
  });

  describe("when the fix is kept", () => {
    test("fixes after the review and before the text of the pull request", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(world.events).toEqual([
        "review",
        "fix",
        "answer",
        "text",
        "push",
        "create",
      ]);
    });

    test("pushes the commit of the fix", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(world.pushed).toEqual([FIXED]);
    });

    test("gives the text the head of the fix, so the title follows its commits too", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(world.textHeads).toEqual([FIXED]);
    });

    test("creates the pull request at the commit of the fix", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(world.created[0]?.sha).toBe(FIXED);
    });

    test("scans the whole range again up to the commit of the fix", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(world.scans.map((scan) => scan.to)).toEqual([HEAD, FIXED, FIXED]);
    });

    test("reads the changes of the whole pull request again for the commit of the fix", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(
        world.diffs.filter((read) => read.to === FIXED).map((r) => r.from),
        // 1回目は、画面のコードを変えたかを、検証の前に読む。
      ).toEqual([HEAD, HEAD, START, BASE]);
    });

    test("writes the text of the pull request after the fix", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        changes: { [START]: [change("src/a.ts"), change("src/b.ts")] },
      });

      await world.run();

      expect(world.written[0]?.map((one) => one.path)).toEqual([
        "src/a.ts",
        "src/b.ts",
      ]);
    });

    test("marks the pull request for what the fix itself changed", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        changesUpTo: { [FIXED]: [change("db/migrations/0001.sql")] },
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "DB の migration かスキーマの定義を変えた",
      );
    });

    test("does not review the commit of the fix again", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(world.events.filter((event) => event === "review")).toHaveLength(
        1,
      );
    });

    test("writes the section of the findings in the record", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "#### PR 前のレビューの指摘\n\n直した1件",
      );
    });

    test("does not list a finding that was fixed", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(world.created[0]?.body).not.toContain("Finding 1");
    });

    test("does not mark the heading when every must finding was fixed", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "<summary>ファクトリーの記録</summary>",
      );
    });

    test("lists a finding that the agent declined, with the reason", async () => {
      const world = setUp({
        findings: ["must", "imo"],
        fixTip: FIXED,
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- 直していない `imo` `src/a.ts:2` `Finding 2` — `Not needed`",
      );
    });

    test("marks the heading when a must finding was declined", async () => {
      const world = setUp({
        findings: ["must", "must"],
        fixTip: FIXED,
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "<summary>ファクトリーの記録（直していない指摘（must）あり）</summary>",
      );
    });

    // 後で着くサブタスクに、直した後の変更を見せるため。
    test("records the arrival of a split child again with the new head", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(world.arrivals).toEqual([HEAD, FIXED]);
    });

    test("records the fix with the new head", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(world.reviews.fixRows()).toMatchObject([
        { headSha: HEAD, state: "finished", fixedHeadSha: FIXED },
      ]);
    });

    test("succeeds the run", async () => {
      const world = setUp({ findings: MUST, fixTip: FIXED });

      await world.run();

      expect(world.finished[0]).toMatchObject({
        result: "succeeded",
        pushedSha: FIXED,
      });
    });

    test("does not hold the push for the CI file that a person approved before the fix", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        pushApproved: true,
        changes: { [START]: [WORKFLOW], [BASE]: [WORKFLOW] },
      });

      await world.run();

      expect(world.pushed).toEqual([FIXED]);
    });
  });

  describe("when the text of the section is scanned", () => {
    const LEAKY = [
      { finding: 1, status: "declined", reply: "Token is sk-leaky-value" },
    ] as const;

    test("scans the section once", async () => {
      const world = setUp({ findings: MUST, answers: LEAKY });

      await world.run();

      expect(world.sectionScans).toHaveLength(1);
    });

    test("scans the title and the reason that the section lists", async () => {
      const world = setUp({ findings: MUST, answers: LEAKY });

      await world.run();

      expect(world.sectionScans[0]).toContain("Finding 1");
    });

    test("writes the reason that the scan let through", async () => {
      const world = setUp({ findings: MUST, answers: LEAKY });

      await world.run();

      expect(world.created[0]?.body).toContain("sk-leaky-value");
    });

    test("still creates the pull request when the scan found something", async () => {
      const world = setUp({
        findings: MUST,
        answers: LEAKY,
        sectionScan: "found",
      });

      await world.run();

      expect(world.events.at(-1)).toBe("create");
    });

    test.each(["found", "failed"] as const)(
      "leaves the text of the agent out of the pull request when the scan is %s",
      async (sectionScan) => {
        const world = setUp({ findings: MUST, answers: LEAKY, sectionScan });

        await world.run();

        expect(world.created[0]?.body).not.toContain("sk-leaky-value");
      },
    );

    test("leaves the title of the finding out when the scan found something", async () => {
      const world = setUp({
        findings: MUST,
        answers: LEAKY,
        sectionScan: "found",
      });

      await world.run();

      expect(world.created[0]?.body).not.toContain("Finding 1");
    });

    test("writes the counts and the note when the scan found something", async () => {
      const world = setUp({
        findings: MUST,
        answers: LEAKY,
        sectionScan: "found",
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "#### PR 前のレビューの指摘\n\n直していない1件\n\n秘密の値の走査を通らなかったため、中身を省いた",
      );
    });

    test("scans the section before the push", async () => {
      const world = setUp({ findings: MUST, answers: LEAKY });

      await world.run();

      expect(world.events.slice(0, world.sectionScanPoints[0])).not.toContain(
        "push",
      );
    });

    test("scans the section after the text of the pull request", async () => {
      const world = setUp({ findings: MUST, answers: LEAKY });

      await world.run();

      expect(world.events.slice(0, world.sectionScanPoints[0])).toContain(
        "text",
      );
    });

    test("does not scan when there are no findings", async () => {
      const world = setUp({});

      await world.run();

      expect(world.sectionScans).toEqual([]);
    });

    test("leaves the text out of the record that it rewrites for a pull request of a previous flow", async () => {
      const world = setUp({
        findings: MUST,
        head: FIXED,
        reusedBody: "Body written by the agent",
        reviews: [reviewedRecord()],
        fixes: [
          {
            ...fixedRecord(),
            findings: [{ status: "declined", reply: "sk-leaky-value" }],
          },
        ],
        sectionScan: "found",
      });

      await world.run();

      expect(world.rewritten[0]).not.toContain("sk-leaky-value");
    });

    test("writes the section into the record that it rewrites when the scan is clean", async () => {
      const world = setUp({
        findings: MUST,
        head: FIXED,
        reusedBody: "Body written by the agent",
        reviews: [reviewedRecord()],
        fixes: [
          {
            ...fixedRecord(),
            findings: [{ status: "declined", reply: "Not needed" }],
          },
        ],
      });

      await world.run();

      expect(world.rewritten[0]).toContain("Not needed");
    });
  });

  describe("when the fix is put back", () => {
    test("pushes the verified commit", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        checksPass: false,
        withCheck: true,
      });

      await world.run();

      expect(world.pushed).toEqual([HEAD]);
    });

    test("succeeds the run", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        checksPass: false,
        withCheck: true,
      });

      await world.run();

      expect(world.finished[0]).toMatchObject({
        result: "succeeded",
        pushedSha: HEAD,
      });
    });

    test("puts the branch back before the text of the pull request", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        checksPass: false,
        withCheck: true,
      });

      await world.run();

      expect(world.events.indexOf("restore")).toBeLessThan(
        world.events.indexOf("text"),
      );
    });

    test("says in the record that the fix was tried but the checks did not pass", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        checksPass: false,
        withCheck: true,
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- 直していない `must` `src/a.ts:1` `Finding 1` — 直そうとしたが、検証が通らなかったため",
      );
    });

    test("marks the heading for the must finding that was not fixed", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        checksPass: false,
        withCheck: true,
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "ファクトリーの記録（直していない指摘（must）あり）",
      );
    });

    test("writes the text of the pull request from the verified commit", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        fixChanged: [".github/workflows/ci.yml"],
        changes: { [START]: [change("src/a.ts")] },
      });

      await world.run();

      expect(world.written[0]?.map((one) => one.path)).toEqual(["src/a.ts"]);
    });

    test("does not pause the run when the fix changed a CI file", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        fixChanged: [".github/workflows/ci.yml"],
      });

      await world.run();

      expect(world.pushed).toEqual([HEAD]);
    });

    test("says that the fix changed a CI file", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        fixChanged: [".github/workflows/ci.yml"],
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "直しが CI のファイルを変えたため",
      );
    });
  });

  describe("when the run is short of the budget after the review", () => {
    const SHORT =
      PRE_PR_FIX_LIMITS.leastUsd + PRE_PR_FIX_LIMITS.reserveUsd - 0.1;

    test("does not ask the agent to fix", async () => {
      const world = setUp({ findings: MUST, budgetAfterReview: SHORT });

      await world.run();

      expect(world.events).toEqual(["review", "text", "push", "create"]);
    });

    test("still creates the pull request at the verified commit", async () => {
      const world = setUp({ findings: MUST, budgetAfterReview: SHORT });

      await world.run();

      expect(world.created.map((one) => one.sha)).toEqual([HEAD]);
    });

    test("says in the record that the budget did not allow the fix", async () => {
      const world = setUp({ findings: MUST, budgetAfterReview: SHORT });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- 直していない `must` `src/a.ts:1` `Finding 1` — 1回の実行の残りの金額が足りず、直しを始められなかったため",
      );
    });

    test("counts the finding as not fixed on the first line", async () => {
      const world = setUp({
        findings: ["must", "imo"],
        budgetAfterReview: SHORT,
      });

      await world.run();

      expect(world.created[0]?.body).toContain("直していない2件");
    });
  });

  describe("when the run was stopped during the fix", () => {
    test("lets the stop through", async () => {
      const world = setUp({ findings: MUST, stopDuringFix: true });

      expect(await thrown(world.run())).toBeInstanceOf(RunStopped);
    });

    test("does not push", async () => {
      const world = setUp({ findings: MUST, stopDuringFix: true });

      await thrown(world.run());

      expect(world.pushed).toEqual([]);
    });
  });

  describe("when the run comes back after the fix", () => {
    const REVIEWED: PrePrReview = {
      runId: "run-1",
      headSha: HEAD,
      outcome: "reviewed",
      reason: null,
      report: reportOf(MUST, HEAD),
      costUsd: 1,
      activeMs: 1000,
      outsideReadCount: 0,
      forcedReason: null,
      createdAt: NOW,
    };
    const FIXED_RECORD: PrePrReviewFix = {
      runId: "run-1",
      headSha: HEAD,
      createdAt: NOW,
      state: "finished",
      outcome: "fixed",
      reason: null,
      fixedHeadSha: FIXED,
      findings: [{ status: "fixed", reply: "Fixed it" }],
      costUsd: 0.3,
      activeMs: 1000,
    };

    test("does not review or fix the commit that the fix kept", async () => {
      const world = setUp({
        findings: MUST,
        head: FIXED,
        reviews: [REVIEWED],
        fixes: [FIXED_RECORD],
      });

      await world.run();

      expect(world.events).toEqual(["text", "push", "create"]);
    });

    test("pushes the commit that the fix kept", async () => {
      const world = setUp({
        findings: MUST,
        head: FIXED,
        reviews: [REVIEWED],
        fixes: [FIXED_RECORD],
      });

      await world.run();

      expect(world.pushed).toEqual([FIXED]);
    });

    test("writes the section of the fix in the record", async () => {
      const world = setUp({
        findings: MUST,
        head: FIXED,
        reviews: [REVIEWED],
        fixes: [FIXED_RECORD],
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "#### PR 前のレビューの指摘\n\n直した1件",
      );
    });

    test("does not fix the reviewed commit again when the fix put it back", async () => {
      const world = setUp({
        findings: MUST,
        reviews: [REVIEWED],
        fixes: [
          {
            ...FIXED_RECORD,
            outcome: "not_fixed",
            reason: "verification_failed",
            fixedHeadSha: null,
            findings: [{ status: "unfixed" }],
          },
        ],
      });

      await world.run();

      expect(world.events).toEqual(["text", "push", "create"]);
    });

    test("writes the reason in the record when the fix was put back", async () => {
      const world = setUp({
        findings: MUST,
        reviews: [REVIEWED],
        fixes: [
          {
            ...FIXED_RECORD,
            outcome: "not_fixed",
            reason: "verification_failed",
            fixedHeadSha: null,
            findings: [{ status: "unfixed" }],
          },
        ],
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "直そうとしたが、検証が通らなかったため",
      );
    });

    test("does not review or fix when it reuses the pull request of a previous flow", async () => {
      const world = setUp({
        findings: MUST,
        reusedBody: "body",
      });

      await world.run();

      expect(world.events).toEqual(["push"]);
    });
  });

  describe("the pause for the CI files after the run comes back", () => {
    const CI_CHANGES = { [START]: [WORKFLOW], [BASE]: [WORKFLOW] };

    test("does not pause again for the head that the fix kept, when a person approved the reviewed head", async () => {
      const world = setUp({
        findings: MUST,
        head: FIXED,
        pushApproved: true,
        changes: CI_CHANGES,
        reviews: [reviewedRecord()],
        fixes: [fixedRecord()],
      });

      await world.run();

      expect(world.pushed).toEqual([FIXED]);
    });

    test("pauses for the head that the fix kept when nobody approved the reviewed head", async () => {
      const world = setUp({
        findings: MUST,
        head: FIXED,
        changes: CI_CHANGES,
        reviews: [reviewedRecord()],
        fixes: [fixedRecord()],
      });

      expect(await thrown(world.run())).toBeInstanceOf(RunPaused);
    });

    test("pauses for a head that no record of a kept fix leads to", async () => {
      const world = setUp({
        findings: MUST,
        head: FIXED,
        pushApproved: true,
        changes: CI_CHANGES,
        reviews: [reviewedRecord()],
        fixes: [
          {
            ...fixedRecord(),
            outcome: "not_fixed",
            reason: "ci_files",
            fixedHeadSha: null,
          },
        ],
      });

      expect(await thrown(world.run())).toBeInstanceOf(RunPaused);
    });

    test("pauses for a head that another fix kept", async () => {
      const world = setUp({
        findings: MUST,
        head: "9".repeat(40),
        pushApproved: true,
        changes: CI_CHANGES,
        reviews: [reviewedRecord()],
        fixes: [fixedRecord()],
      });

      expect(await thrown(world.run())).toBeInstanceOf(RunPaused);
    });

    test("pauses for the head that the fix kept when the fix has not finished", async () => {
      const world = setUp({
        findings: MUST,
        head: FIXED,
        pushApproved: true,
        changes: CI_CHANGES,
        reviews: [reviewedRecord()],
        fixes: [
          { runId: "run-1", headSha: HEAD, createdAt: NOW, state: "started" },
        ],
      });

      expect(await thrown(world.run())).toBeInstanceOf(RunPaused);
    });
  });

  describe("the pause for the CI files", () => {
    test("still pauses before the review when a person has not approved the CI file", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        changes: { [BASE]: [WORKFLOW] },
      });

      expect(await thrown(world.run())).toBeInstanceOf(RunPaused);
    });

    test("does not review before the pause", async () => {
      const world = setUp({
        findings: MUST,
        fixTip: FIXED,
        changes: { [BASE]: [WORKFLOW] },
      });

      await thrown(world.run());

      expect(world.events).toEqual([]);
    });
  });
});
