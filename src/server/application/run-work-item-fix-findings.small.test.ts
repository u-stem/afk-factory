import { describe, expect, test } from "bun:test";

import type { LeakScanInput } from "@/server/application/ports/leak-scanner";
import { RunStopped } from "@/server/application/run-control";
import {
  type AgentSession,
  type MainStage,
  MS_PER_MINUTE,
  RunFailure,
  SessionCapReached,
  type StageCap,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  BRANCH,
  createFakePrePrReviews,
  fakeContext,
  HEAD,
  NO_GIT,
  START,
  TRAILER,
} from "@/server/application/run-work-item-context.test-support";
import {
  fixPrePrFindings,
  settleInterruptedFix,
} from "@/server/application/run-work-item-fix-findings";
import { FIX_FINDINGS_OPENING } from "@/server/application/run-work-item-fix-findings-prompts";
import type { Verified } from "@/server/application/run-work-item-verify";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { FIX_LIMITS } from "@/server/domain/fix-limits";
import type { PrePrReview } from "@/server/domain/pre-pr-review";
import {
  type FinishedPrePrReviewFix,
  PRE_PR_FIX_LIMITS,
  type PrePrFindingDraft,
  type PrePrReviewFix,
} from "@/server/domain/pre-pr-review-fix";
import type {
  FindingLabel,
  ReviewReport,
} from "@/server/domain/pull-request-review";

const NOW = new Date("2026-12-20T09:00:00.000Z");
// 直したコミット。
const FIXED = "e".repeat(40);
// 2回目の直しのコミット。
const FIXED_AGAIN = "f".repeat(40);
const SIGNED = `feat: fix it\n\n${TRAILER}`;

const VERIFIED: Verified = {
  fixCount: 1,
  checkMs: 0,
  commits: HEAD,
  head: HEAD,
  config: { checks: [{ name: "test", run: "bun test" }], protectedPaths: [] },
};

function reportOf(labels: readonly FindingLabel[]): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "s",
    findings: labels.map((label, index) => ({
      path: "src/a.ts",
      line: index + 1,
      label,
      depth: null,
      aspect: null,
      title: `Finding ${index + 1}`,
      body: `Body ${index + 1}`,
      checked: [],
    })),
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: HEAD,
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };
}

function reviewedOf(report: ReviewReport, headSha = HEAD): PrePrReview {
  return {
    runId: "run-1",
    headSha,
    outcome: "reviewed",
    reason: null,
    report,
    costUsd: 1,
    activeMs: 1000,
    outsideReadCount: 0,
    forcedReason: null,
    createdAt: NOW,
  };
}

const fixed = (finding: number): PrePrFindingDraft => ({
  finding,
  status: "fixed",
  reply: `Fixed ${finding}`,
});
const declined = (finding: number): PrePrFindingDraft => ({
  finding,
  status: "declined",
  reply: `Declined ${finding}`,
});
const answered = (finding: number): PrePrFindingDraft => ({
  finding,
  status: "answered",
  reply: `Answered ${finding}`,
});

// エージェントの起動1回で、作業のフォルダに起きること。
type Effect = {
  /** 作業のフォルダの先頭になる。省くと、変えない。 */
  readonly tip?: string;
  /** 変更がコミットされずに残る。 */
  readonly dirty?: true;
  /** HEAD が、ブランチを離れる。 */
  readonly away?: true;
  /** 先頭が、検証したコミットの子孫でなくなる。 */
  readonly rewritten?: true;
  /** ブランチの先頭が、読めなくなる。 */
  readonly lost?: true;
  /** 起動が足す金額と時間。 */
  readonly spend?: { readonly costUsd: number; readonly activeMs: number };
  /** 起動の代わりに投げる例外。 */
  readonly throws?: unknown;
  /** セッションに渡された上限の残りを、すべて使って止まる。 */
  readonly exhausts?: "budget" | "time";
};

type Options = {
  /** 報告の指摘の印。省くと、`must` が1件。 */
  readonly labels?: readonly FindingLabel[];
  /** 直す起動(頼みが `FIX_FINDINGS_OPENING` で始まるもの)と、検証の直しの起動の、順番ごとの効果。 */
  readonly works?: readonly Effect[];
  /** 答えを書かせる起動ごとの答え。`"bad"` は、決まった形でない答え。省くと、最初の指摘を直したと答える。 */
  readonly answers?: readonly (readonly PrePrFindingDraft[] | "bad")[];
  /** 答えを書かせる起動が、足す金額と時間。 */
  readonly answerSpend?: {
    readonly costUsd: number;
    readonly activeMs: number;
  };
  /** 答えを書かせる起動が、投げる例外。 */
  readonly answerThrows?: unknown;
  /** 検証のコマンドの結果。流した順に、通ったか。尽きたら通る。 */
  readonly checks?: readonly boolean[];
  /** 設定にある検証。省くと、`test` だけ。 */
  readonly configChecks?: Verified["config"]["checks"];
  /** 検証のコマンド1回に掛かる時間(ミリ秒)。直しの分として流したものだけを、直しの合計に足す。省くと、0。 */
  readonly checkMs?: number;
  /** はじめから持つ、実行の直しの記録。 */
  readonly fixes?: readonly PrePrReviewFix[];
  /** はじめから持つ、レビューの記録。省くと、検証済みのコミットの、指摘のある報告。 */
  readonly reviews?: readonly PrePrReview[];
  /** 直しのコミットで変わるファイル。省くと、`src/a.ts` だけ。 */
  readonly changed?: readonly string[];
  /** 秘密の値の走査の結果。省くと、見つからない。 */
  readonly scan?: "clean" | "found" | "failed";
  /** 実行の金額の、始めの残り(米ドル)。省くと、十分。Error なら、残りを数えるものが、その失敗を投げる。 */
  readonly budgetLeft?: number | Error;
  /** この実行の直しが、中断の前までに使った分。省くと、ない。 */
  readonly fixSpent?: { readonly costUsd: number; readonly activeMs: number };
  /** 直しの上限。省くと、既定。 */
  readonly limit?: { readonly capUsd: number; readonly capMs: number };
  /** 署名を持たない先頭のコミット。 */
  readonly unsigned?: readonly string[];
  /** 実行の時間の残り(ミリ秒)。省くと、十分。 */
  readonly timeLeft?: number;
  /** 作業のフォルダを戻すと、投げる例外。 */
  readonly restoreThrows?: Error;
  /** 実行の行を読むと、行がない。 */
  readonly runRowMissing?: true;
  /** 履歴の祖先を読むと、投げる例外。 */
  readonly ancestorThrows?: Error;
  /** 直しのコミットで変わるファイルを読むと、投げる例外。 */
  readonly changesThrows?: Error;
  /** 作業のフォルダは、始めから、この先頭にいる。省くと、検証したコミット。 */
  readonly startsAt?: string;
  /** 作業のフォルダは、始めから、変更を持つ。 */
  readonly startsDirty?: true;
};

function setUp(options: Options = {}) {
  const git = {
    tip: options.startsAt ?? HEAD,
    dirty: options.startsDirty === true,
    away: false,
    rewritten: false,
    lost: false,
  };
  const spent = { costUsd: 2, activeMs: 10_000 };
  // この実行の直しが使った分。中断の前の分を、はじめから持てる。
  const fixSpent = { ...(options.fixSpent ?? { costUsd: 0, activeMs: 0 }) };
  const reviews = createFakePrePrReviews(
    options.reviews ?? [reviewedOf(reportOf(options.labels ?? ["must"]))],
    options.fixes ?? [],
  );
  const events: string[] = [];
  const prompts: { prompt: string; label: string | undefined }[] = [];
  const purposes: string[] = [];
  const caps: StageCap[] = [];
  const restores: { branch: string; sha: string }[] = [];
  const scans: LeakScanInput[] = [];
  const changesFrom: { from: string; to: string }[] = [];
  const logged: string[] = [];
  const checkRuns: string[] = [];
  const updates: unknown[] = [];
  let work = 0;
  let ask = 0;
  let check = 0;
  const apply = (
    effect: Effect | undefined,
    stage: MainStage = "fix_findings",
  ) => {
    if (effect === undefined) return;
    if (effect.spend !== undefined) {
      spent.costUsd += effect.spend.costUsd;
      spent.activeMs += effect.spend.activeMs;
    }
    // 実物の `capMain` と同じに、画面の確かめの分は、直しの合計に足さない。
    if (effect.spend !== undefined && stage === "fix_findings") {
      fixSpent.costUsd += effect.spend.costUsd;
      fixSpent.activeMs += effect.spend.activeMs;
    }
    if (effect.tip !== undefined) git.tip = effect.tip;
    if (effect.dirty === true) git.dirty = true;
    if (effect.away === true) git.away = true;
    if (effect.rewritten === true) git.rewritten = true;
    if (effect.lost === true) git.lost = true;
    if (effect.throws !== undefined) throw effect.throws;
  };
  // 段の上限を、実物の `capMain` と同じに、開いた時点からの増え分に掛ける。
  const sessionOf = (cap: StageCap, stage: MainStage): AgentSession => {
    const start = { ...spent };
    const leftOfCap = () => ({
      costUsd: cap.budgetUsd - (spent.costUsd - start.costUsd),
      activeMs: cap.timeMs - (spent.activeMs - start.activeMs),
    });
    const ensureLeft = () => {
      const left = leftOfCap();
      if (left.costUsd <= 0) {
        throw new SessionCapReached("fix_findings", "budget", "used up");
      }
      if (left.activeMs <= 0) {
        throw new SessionCapReached("fix_findings", "time", "used up");
      }
      return left;
    };
    return {
      ...session,
      work: async (prompt, purpose, label) => {
        const left = ensureLeft();
        const exhausts = options.works?.[work]?.exhausts;
        const outcome = await session.work(prompt, purpose, label);
        if (exhausts === undefined) return outcome;
        apply(
          {
            spend:
              exhausts === "budget"
                ? { costUsd: left.costUsd, activeMs: 0 }
                : { costUsd: 0, activeMs: left.activeMs },
          },
          stage,
        );
        throw new SessionCapReached("fix_findings", exhausts, "used up");
      },
      answer: async (...args) => {
        ensureLeft();
        return session.answer(...args);
      },
    };
  };
  const session: AgentSession = {
    work: async (prompt, purpose, label) => {
      purposes.push(`work:${purpose}`);
      prompts.push({ prompt, label });
      events.push(prompt.startsWith(FIX_FINDINGS_OPENING) ? "fix" : "reverify");
      const effect = options.works?.[work];
      work += 1;
      apply(effect);
      return {
        kind: "completed",
        sessionId: "s",
        totalCostUsd: 0,
        resultText: "done",
        structuredOutput: null,
        durationMs: 0,
        rateLimit: null,
      };
    },
    read: () => {
      throw new Error("the fix must not call read");
    },
    answerKeepingCache: () => {
      throw new Error("the fix must not call answerKeepingCache");
    },
    keepsCache: () => false,
    answer: async (prompt, _schema, purpose, label) => {
      purposes.push(`answer:${purpose}`);
      prompts.push({ prompt, label });
      events.push("answer");
      spent.costUsd += options.answerSpend?.costUsd ?? 0;
      spent.activeMs += options.answerSpend?.activeMs ?? 0;
      fixSpent.costUsd += options.answerSpend?.costUsd ?? 0;
      fixSpent.activeMs += options.answerSpend?.activeMs ?? 0;
      if (options.answerThrows !== undefined) throw options.answerThrows;
      const planned = options.answers?.[ask] ?? [fixed(1)];
      ask += 1;
      return {
        kind: "completed",
        sessionId: "s",
        totalCostUsd: 0,
        resultText: "done",
        structuredOutput:
          planned === "bad" ? { drafts: "bad" } : { drafts: planned },
        durationMs: 0,
        rateLimit: null,
      };
    },
  };
  // 実行の時間の残り。金額の残りも、同じに数える。実物の `createRunUsage` と同じに、使った分だけ減り、なくなれば投げる。
  const startedMs = spent.activeMs;
  const startedUsd = spent.costUsd;
  const runTimeLeft = (): number => {
    const left =
      (options.timeLeft ?? 100 * MS_PER_MINUTE) - (spent.activeMs - startedMs);
    if (left <= 0) throw new RunFailure("time_exceeded", "used up");
    return left;
  };
  const context = fakeContext(NOW, {
    usage: {
      ...fakeContext(NOW).usage,
      budgetLeft: () => {
        if (options.budgetLeft instanceof Error) throw options.budgetLeft;
        const left = (options.budgetLeft ?? 100) - (spent.costUsd - startedUsd);
        if (left <= 0) throw new RunFailure("budget_exceeded", "used up");
        return left;
      },
      timeLeft: runTimeLeft,
      runCommand: async (command, given) => {
        checkRuns.push(command);
        spent.activeMs += options.checkMs ?? 0;
        if (given?.forFix === true) fixSpent.activeMs += options.checkMs ?? 0;
        // 実物の `runCommand` と同じに、コマンドの後に、実行の残りを確かめる。
        runTimeLeft();
        const ok = options.checks?.[check] ?? true;
        check += 1;
        return { ok, output: ok ? "" : "FAIL" };
      },
    },
    cappedSession: (cap, stage = "fix_findings") => {
      caps.push(cap);
      return sessionOf(cap, stage);
    },
    stageLimits: {
      ...fakeContext(NOW).stageLimits,
      ...(options.limit === undefined ? {} : { prePrFix: options.limit }),
    },
    config: {
      setup: [],
      checks: options.configChecks ?? [{ name: "test", run: "bun test" }],
      prTemplate: null,
      protectedPaths: [],
      workflowChanges: "hold",
    },
    deps: {
      prePrReviews: reviews,
      runs: {
        ...fakeContext(NOW).deps.runs,
        update: (_id, changes) => {
          updates.push(changes);
          return true;
        },
        findById: () =>
          options.runRowMissing === true
            ? undefined
            : {
                ...fakeContext(NOW).run,
                costUsd: spent.costUsd,
                activeMs: spent.activeMs,
                fixStageSpent: { ...fixSpent },
              },
      },
      unseenScreens: {
        jsonSchema: "{}",
        parse: () => [
          { screen: "dialog", state: "can_look", reason: "not yet" },
        ],
      },
      findingAnswers: {
        jsonSchema: "{}",
        parse: (value) =>
          typeof value === "object" &&
          value !== null &&
          "drafts" in value &&
          Array.isArray(value.drafts)
            ? value.drafts
            : undefined,
      },
      git: {
        ...NO_GIT,
        currentBranch: async () => (git.away ? "other" : BRANCH),
        branchHead: async () => (git.lost ? undefined : git.tip),
        isClean: async () => !git.dirty,
        isAncestor: async () => {
          if (options.ancestorThrows !== undefined)
            throw options.ancestorThrows;
          return !git.rewritten;
        },
        commitsBetween: async (_repo, _from, to) => [
          {
            sha: to,
            message: options.unsigned?.includes(to) ? "feat: fix it" : SIGNED,
          },
        ],
        changesSince: async (_repo, from, to) => {
          changesFrom.push({ from, to });
          if (options.changesThrows !== undefined) throw options.changesThrows;
          return (options.changed ?? ["src/a.ts"]).map((path) => ({
            status: "M",
            path,
            oldMode: "100644",
            newMode: "100644",
          }));
        },
        listSymlinks: async () => [],
        restoreWorktree: async (_repo, _path, branch, sha) => {
          events.push("restore");
          restores.push({ branch, sha });
          if (options.restoreThrows !== undefined) throw options.restoreThrows;
          git.tip = sha;
          git.dirty = false;
          git.away = false;
          git.rewritten = false;
          git.lost = false;
        },
      },
      leaks: {
        scan: async (input) => {
          scans.push(input);
          if (options.scan === "found") {
            return {
              kind: "found",
              findings: [{ kind: "header", rule: "x", commit: FIXED }],
            };
          }
          return options.scan === "failed"
            ? { kind: "failed", detail: "betterleaks is gone" }
            : { kind: "clean" };
        },
        scanText: async () => ({ kind: "clean" }),
      },
      settings: { get: () => DEFAULT_FACTORY_SETTINGS },
      log: (message) => {
        logged.push(message);
      },
      logError: (message, error) => {
        logged.push(`${message} ${String(error)}`);
      },
    },
  });
  return {
    run: (
      verified: Verified = { ...VERIFIED, checkMs: options.checkMs ?? 0 },
    ) => fixPrePrFindings(context, verified),
    settle: () => settleInterruptedFix(context),
    git,
    reviews,
    events,
    prompts,
    purposes,
    caps,
    restores,
    scans,
    changesFrom,
    logged,
    checkRuns,
    updates,
  };
}

async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

function recordOf(world: ReturnType<typeof setUp>): FinishedPrePrReviewFix {
  const [fix] = world.reviews.fixRows();
  if (fix?.state !== "finished") throw new Error("no finished record");
  return fix;
}

describe("the look at the screens in fixPrePrFindings", () => {
  test("has the agent look at the screens that the fix changed, before the checks", async () => {
    const world = setUp({
      works: [{ tip: FIXED }],
      changed: ["src/page.tsx"],
    });

    expect((await world.run())?.head).toBe(FIXED);
    expect(
      world.prompts.filter(({ prompt }) => prompt.includes("- dialog")),
    ).toHaveLength(2);
    expect(world.changesFrom[0]).toEqual({ from: HEAD, to: FIXED });
  });

  test.each([
    ["the first look", "budget", []],
    ["the first look", "time", []],
    ["the second look", "budget", [{}]],
    ["the second look", "time", [{}]],
  ] as const)(
    "keeps the fix when %s uses up its %s and the checks then need a repair",
    async (_name, exhausts, earlier) => {
      const world = setUp({
        works: [
          { tip: FIXED, spend: { costUsd: 1.5, activeMs: MS_PER_MINUTE } },
          ...earlier,
          { exhausts },
          { tip: FIXED_AGAIN },
        ],
        changed: ["src/page.tsx"],
        checks: [false, true],
      });

      expect((await world.run())?.head).toBe(FIXED_AGAIN);
    },
  );

  test.each([1, 4, 5])(
    "keeps the fix when a look uses up its time and the checks take %d minutes each",
    async (minutes) => {
      const world = setUp({
        works: [
          {
            tip: FIXED,
            spend: { costUsd: 1.5, activeMs: 4 * MS_PER_MINUTE },
          },
          { exhausts: "time" },
          { tip: FIXED_AGAIN },
        ],
        changed: ["src/page.tsx"],
        checks: [false, true],
        checkMs: minutes * MS_PER_MINUTE,
      });

      expect((await world.run())?.head).toBe(FIXED_AGAIN);
      // 直しの記録は、画面の確かめの分を含まない。
      expect(recordOf(world)).toMatchObject({
        outcome: "fixed",
        costUsd: 1.5,
        activeMs: (4 + 2 * minutes) * MS_PER_MINUTE,
      });
    },
  );

  test.each([
    // 直す段の残りより長い検証が、1回で通る。
    { name: "skipped", fix: 12, check: 10, left: 30, repair: 0, looks: false },
    { name: "given", fix: 12, check: 10, left: 37, repair: 0, looks: true },
    // 検証が落ち、直しの後に、もう1回流す。
    { name: "skipped", fix: 3, check: 9, left: 30, repair: 2, looks: false },
    { name: "given", fix: 3, check: 9, left: 35, repair: 2, looks: true },
  ])(
    "keeps the fix of $fix minutes when the checks take $check minutes, the run has $left and the repair takes $repair (the look is $name)",
    async ({ fix, check, left, repair, looks }) => {
      const minutes = (value: number) => ({
        spend: { costUsd: 0, activeMs: value * MS_PER_MINUTE },
      });
      const world = setUp({
        works: [
          { tip: FIXED, ...minutes(fix) },
          ...(looks ? [{ exhausts: "time" } as const] : []),
          ...(repair > 0 ? [{ tip: FIXED_AGAIN, ...minutes(repair) }] : []),
        ],
        changed: ["src/page.tsx"],
        timeLeft: left * MS_PER_MINUTE,
        checks: repair > 0 ? [false, true] : [true],
        checkMs: check * MS_PER_MINUTE,
      });

      expect((await world.run())?.head).toBe(repair > 0 ? FIXED_AGAIN : FIXED);
      expect(
        world.prompts.some(({ prompt }) => prompt.includes("- dialog")),
      ).toBe(looks);
    },
  );

  test.each([
    { fix: 2.9, repair: 1 },
    { fix: 3.2, repair: 0.5 },
    { fix: 3.9, repair: 0.05 },
  ])(
    "keeps the fix of $fix dollars when a look uses up its budget and the checks then need a repair of $repair dollars",
    async ({ fix, repair }) => {
      const world = setUp({
        works: [
          { tip: FIXED, spend: { costUsd: fix, activeMs: 0 } },
          { exhausts: "budget" },
          { tip: FIXED_AGAIN, spend: { costUsd: repair, activeMs: 0 } },
        ],
        changed: ["src/page.tsx"],
        budgetLeft: 7.4,
        checks: [false, true],
      });

      expect((await world.run())?.head).toBe(FIXED_AGAIN);
      expect(
        world.prompts.some(({ prompt }) => prompt.includes("- dialog")),
      ).toBe(true);
    },
  );

  test("keeps the fix when a look uses up its budget and a repair of the format comes before the repair of the checks", async () => {
    const world = setUp({
      works: [
        { tip: FIXED, spend: { costUsd: 3.2, activeMs: 0 } },
        { exhausts: "budget" },
        { spend: { costUsd: 0.3, activeMs: 0 } },
        { tip: FIXED_AGAIN, spend: { costUsd: 0.4, activeMs: 0 } },
      ],
      changed: ["src/page.tsx"],
      budgetLeft: 7.4,
      configChecks: [
        { name: "format", run: "bun fmt --check", kind: "format" },
        { name: "test", run: "bun test" },
      ],
      // 1周目は整形だけ、2周目はテストだけが落ちる。
      checks: [false, true, true, false],
    });

    expect((await world.run())?.head).toBe(FIXED_AGAIN);
  });

  test.each([
    ["the first look", [], FIXED],
    ["the second look", [{ tip: FIXED_AGAIN }], FIXED_AGAIN],
  ] satisfies [string, Effect[], string][])(
    "keeps the fix, also for a run that is resumed, when %s reaches the usage limit",
    async (_name, earlier, head) => {
      const world = setUp({
        works: [
          { tip: FIXED },
          ...earlier,
          // 見る起動が、止まる前に残した変更は、戻す。
          { dirty: true, throws: new UsageLimitReached(null) },
        ],
        changed: ["src/page.tsx"],
      });

      expect((await world.run())?.head).toBe(head);
      await world.settle();

      expect(world.git.tip).toBe(head);
      expect(world.git.dirty).toBe(false);
      expect(world.checkRuns).toEqual(["bun test"]);
      expect(recordOf(world)).toMatchObject({
        outcome: "fixed",
        fixedHeadSha: head,
        findings: [{ status: "fixed" }],
      });
    },
  );

  test("lets the usage limit through when the repair of the checks reaches it", async () => {
    const world = setUp({
      works: [
        { tip: FIXED },
        { throws: new UsageLimitReached(null) },
        { throws: new UsageLimitReached(null) },
      ],
      changed: ["src/page.tsx"],
      checks: [false],
    });

    expect(await thrown(world.run())).toBeInstanceOf(UsageLimitReached);
    expect(world.reviews.fixRows()[0]?.state).toBe("started");
  });

  test("still stops the repair when the fix itself uses up the limit", async () => {
    const world = setUp({
      works: [
        { tip: FIXED, spend: { costUsd: 1.5, activeMs: 4 * MS_PER_MINUTE } },
        { exhausts: "time" },
        { tip: FIXED_AGAIN },
      ],
      changed: ["src/page.tsx"],
      checks: [false, true],
      checkMs: 11 * MS_PER_MINUTE,
    });

    expect(await world.run()).toBeUndefined();
    expect(recordOf(world).reason).toBe("time_cap");
  });

  test("gives the look only what the run has beyond the rest of the fix, the least to start a repair and the text of the pull request", async () => {
    const world = setUp({
      works: [{ tip: FIXED }],
      changed: ["src/page.tsx"],
      timeLeft:
        PRE_PR_FIX_LIMITS.capMs +
        PRE_PR_FIX_LIMITS.reserveMs +
        6 * MS_PER_MINUTE,
      budgetLeft: PRE_PR_FIX_LIMITS.capUsd + FIX_LIMITS.minBudgetUsd + 2,
    });

    await world.run();

    expect(world.caps[1]).toMatchObject({
      budgetUsd: 2,
      timeMs: 6 * MS_PER_MINUTE,
    });
  });

  test("skips the look, and keeps the fix, when the run has only enough for the fix", async () => {
    const world = setUp({
      works: [{ tip: FIXED }],
      changed: ["src/page.tsx"],
      timeLeft: PRE_PR_FIX_LIMITS.capMs + PRE_PR_FIX_LIMITS.reserveMs,
    });

    expect((await world.run())?.head).toBe(FIXED);
    expect(world.logged).toEqual([
      "The changed screens of run run-1 were not checked: reason=time_short",
    ]);
  });

  test("keeps the one repair of the checks when a look leaves changes", async () => {
    const world = setUp({
      works: [{ tip: FIXED }, { dirty: true }, { tip: FIXED_AGAIN }],
      changed: ["src/page.tsx"],
      checks: [false, true],
    });

    expect((await world.run())?.head).toBe(FIXED_AGAIN);
    expect(world.restores).toEqual([{ branch: BRANCH, sha: FIXED }]);
  });

  test("verifies what the look repaired", async () => {
    const world = setUp({
      works: [{ tip: FIXED }, { tip: FIXED_AGAIN }],
      changed: ["src/page.tsx"],
    });

    expect((await world.run())?.head).toBe(FIXED_AGAIN);
  });
});

describe("fixPrePrFindings", () => {
  describe("when there is nothing to fix", () => {
    test("does nothing for a review without findings", async () => {
      const world = setUp({ labels: [] });

      await world.run();

      expect(world.events).toEqual([]);
    });

    test("writes no record for a review without findings", async () => {
      const world = setUp({ labels: [] });

      await world.run();

      expect(world.reviews.fixRows()).toEqual([]);
    });

    test("does nothing when the review was skipped", async () => {
      const world = setUp({
        reviews: [
          {
            ...reviewedOf(reportOf(["must"])),
            outcome: "skipped",
            reason: "empty_diff",
            report: null,
          },
        ],
      });

      await world.run();

      expect(world.events).toEqual([]);
    });

    test("does nothing when the review failed", async () => {
      const world = setUp({
        reviews: [
          {
            ...reviewedOf(reportOf(["must"])),
            outcome: "failed",
            reason: "no_report",
            report: null,
          },
        ],
      });

      await world.run();

      expect(world.reviews.fixRows()).toEqual([]);
    });

    test("does nothing when there is no record of the review of the head", async () => {
      const world = setUp({ reviews: [] });

      await world.run();

      expect(world.events).toEqual([]);
    });

    test("does not fix a head that it has fixed already", async () => {
      const world = setUp({
        fixes: [
          {
            runId: "run-1",
            headSha: HEAD,
            createdAt: NOW,
            state: "finished",
            outcome: "not_fixed",
            reason: null,
            fixedHeadSha: null,
            findings: [{ status: "declined", reply: "r" }],
            costUsd: 0,
            activeMs: 0,
          },
        ],
      });

      await world.run();

      expect(world.events).toEqual([]);
    });

    test("does not return a result for a head that it has fixed already", async () => {
      const world = setUp({
        fixes: [
          {
            runId: "run-1",
            headSha: HEAD,
            createdAt: NOW,
            state: "finished",
            outcome: "not_fixed",
            reason: null,
            fixedHeadSha: null,
            findings: [{ status: "declined", reply: "r" }],
            costUsd: 0,
            activeMs: 0,
          },
        ],
      });

      expect(await world.run()).toBeUndefined();
    });
  });

  describe("when every finding is fixed", () => {
    const FIX = { tip: FIXED, spend: { costUsd: 0.4, activeMs: 5000 } };

    test("asks the agent to fix, then to answer, in this order", async () => {
      const world = setUp({ works: [FIX] });

      await world.run();

      expect(world.events).toEqual(["fix", "answer"]);
    });

    test("returns the verified commit that the fix added", async () => {
      const world = setUp({ works: [FIX] });

      expect((await world.run())?.head).toBe(FIXED);
    });

    test("keeps the number of fixes of the verification before", async () => {
      const world = setUp({ works: [FIX] });

      expect((await world.run())?.fixCount).toBe(1);
    });

    test("keeps the commits that the verification found", async () => {
      const world = setUp({ works: [FIX] });

      expect((await world.run())?.commits).toBe(FIXED);
    });

    test("records the fix as fixed with the new head", async () => {
      const world = setUp({ works: [FIX] });

      await world.run();

      expect(recordOf(world)).toMatchObject({
        headSha: HEAD,
        outcome: "fixed",
        reason: null,
        fixedHeadSha: FIXED,
      });
    });

    test("records the answer of each finding", async () => {
      const world = setUp({ works: [FIX] });

      await world.run();

      expect(recordOf(world).findings).toEqual([
        { status: "fixed", reply: "Fixed 1" },
      ]);
    });

    test("records the cost and the time that the fix used", async () => {
      const world = setUp({
        works: [FIX],
        answerSpend: { costUsd: 0.1, activeMs: 1000 },
      });

      await world.run();

      expect(recordOf(world)).toMatchObject({ costUsd: 0.5, activeMs: 6000 });
    });

    test("counts the cost of the fix from the row that the context holds when the run row is gone", async () => {
      const world = setUp({ works: [{ tip: FIXED }], runRowMissing: true });

      await world.run();

      expect(recordOf(world).costUsd).toBe(0);
    });

    test("records the time that the fix started", async () => {
      const world = setUp({ works: [FIX] });

      await world.run();

      expect(recordOf(world).createdAt).toEqual(NOW);
    });

    test("does not put the branch back", async () => {
      const world = setUp({ works: [FIX] });

      await world.run();

      expect(world.restores).toEqual([]);
    });

    test("caps the stage with the limits of the fix", async () => {
      const world = setUp({ works: [FIX] });

      await world.run();

      expect(world.caps).toEqual([
        {
          budgetUsd: PRE_PR_FIX_LIMITS.capUsd,
          timeMs: PRE_PR_FIX_LIMITS.capMs,
        },
      ]);
    });

    test("caps the stage below the limit so that the reserve stays", async () => {
      const world = setUp({
        works: [FIX],
        budgetLeft: PRE_PR_FIX_LIMITS.reserveUsd + 2,
      });

      await world.run();

      expect(world.caps.map((cap) => cap.budgetUsd)).toEqual([2]);
    });

    test("names the launches with the label of the fix", async () => {
      const world = setUp({ works: [FIX] });

      await world.run();

      expect(world.prompts.map((one) => one.label)).toEqual([
        "fixing_findings",
        "fixing_findings",
      ]);
    });

    test("fixes with the build purpose and answers with the text purpose", async () => {
      const world = setUp({ works: [FIX] });

      await world.run();

      expect(world.purposes).toEqual(["work:build", "answer:text"]);
    });

    test("gives every finding to the fix, with its number and its label", async () => {
      const world = setUp({ labels: ["must", "q"], works: [FIX] });

      await world.run();

      expect(world.prompts[0]?.prompt).toContain("指摘 2(印: q)");
    });

    test("asks to answer for every finding", async () => {
      const world = setUp({ labels: ["must", "q"], works: [FIX] });

      await world.run();

      expect(world.prompts[1]?.prompt).toContain("指摘は2件あります");
    });

    test("runs the checks again", async () => {
      const world = setUp({ works: [FIX] });

      await world.run();

      expect(world.checkRuns).toEqual(["bun test"]);
    });

    test("scans only the commits of the fix", async () => {
      const world = setUp({ works: [FIX] });

      await world.run();

      expect(world.scans).toMatchObject([{ from: HEAD, to: FIXED }]);
    });

    test("reads the files that the fix changed from the verified commit", async () => {
      const world = setUp({ works: [FIX] });

      await world.run();

      // 1回目は、画面のコードを変えたかを、検証の前に読む。
      expect(world.changesFrom).toEqual([
        { from: HEAD, to: FIXED },
        { from: HEAD, to: FIXED },
      ]);
    });

    test("ignores the file that the scan excludes from the start commit", async () => {
      const world = setUp({ works: [FIX] });

      await world.run();

      expect(world.scans[0]?.ignoreFrom).toBe(START);
    });
  });

  describe("when the agent leaves a finding", () => {
    test("keeps a declined finding as declined", async () => {
      const world = setUp({
        labels: ["must", "imo"],
        works: [{ tip: FIXED }],
        answers: [[fixed(1), declined(2)]],
      });

      await world.run();

      expect(recordOf(world).findings[1]).toEqual({
        status: "declined",
        reply: "Declined 2",
      });
    });

    test("keeps the commit when only some findings are fixed", async () => {
      const world = setUp({
        labels: ["must", "imo"],
        works: [{ tip: FIXED }],
        answers: [[fixed(1), declined(2)]],
      });

      expect((await world.run())?.head).toBe(FIXED);
    });

    test("records an answer to a question", async () => {
      const world = setUp({
        labels: ["must", "q"],
        works: [{ tip: FIXED }],
        answers: [[fixed(1), answered(2)]],
      });

      await world.run();

      expect(recordOf(world).findings[1]).toEqual({
        status: "answered",
        reply: "Answered 2",
      });
    });
  });

  describe("when no finding needs a fix", () => {
    test("returns nothing when the agent only answers a question", async () => {
      const world = setUp({ labels: ["q"], answers: [[answered(1)]] });

      expect(await world.run()).toBeUndefined();
    });

    test("records the fix as not fixed without a reason", async () => {
      const world = setUp({ labels: ["q"], answers: [[answered(1)]] });

      await world.run();

      expect(recordOf(world)).toMatchObject({
        outcome: "not_fixed",
        reason: null,
        fixedHeadSha: null,
        findings: [{ status: "answered", reply: "Answered 1" }],
      });
    });

    test("does not run the checks when nothing was committed", async () => {
      const world = setUp({ labels: ["q"], answers: [[answered(1)]] });

      await world.run();

      expect(world.checkRuns).toEqual([]);
    });

    test("does not put the branch back when nothing changed", async () => {
      const world = setUp({ labels: ["q"], answers: [[answered(1)]] });

      await world.run();

      expect(world.restores).toEqual([]);
    });

    test("records a finding that the agent declined", async () => {
      const world = setUp({ answers: [[declined(1)]] });

      await world.run();

      expect(recordOf(world).findings).toEqual([
        { status: "declined", reply: "Declined 1" },
      ]);
    });
  });

  describe("when the agent says that it fixed a finding but did not commit", () => {
    test("returns nothing", async () => {
      const world = setUp();

      expect(await world.run()).toBeUndefined();
    });

    test("records the reason as not committed", async () => {
      const world = setUp();

      await world.run();

      expect(recordOf(world)).toMatchObject({
        outcome: "not_fixed",
        reason: "not_committed",
      });
    });

    test("records the claimed fix as unfixed", async () => {
      const world = setUp();

      await world.run();

      expect(recordOf(world).findings).toEqual([{ status: "unfixed" }]);
    });

    test("keeps a declined finding as declined", async () => {
      const world = setUp({
        labels: ["must", "imo"],
        answers: [[fixed(1), declined(2)]],
      });

      await world.run();

      expect(recordOf(world).findings[1]).toEqual({
        status: "declined",
        reply: "Declined 2",
      });
    });

    test("puts back the changes that were left uncommitted", async () => {
      const world = setUp({ works: [{ dirty: true }] });

      await world.run();

      expect(world.restores).toEqual([{ branch: BRANCH, sha: HEAD }]);
    });
  });

  describe("when the verification of the fix does not pass", () => {
    const FIX = { tip: FIXED };

    test("lets the agent fix once, then keeps the commit that passes", async () => {
      const world = setUp({
        works: [FIX, { tip: FIXED_AGAIN }],
        checks: [false, true],
      });

      expect((await world.run())?.head).toBe(FIXED_AGAIN);
    });

    test("names the fix of the verification with the label of the fix", async () => {
      const world = setUp({
        works: [FIX, { tip: FIXED_AGAIN }],
        checks: [false, true],
      });

      await world.run();

      expect(world.prompts.map((one) => one.label)).toEqual([
        "fixing_findings",
        "fixing_findings",
        "fixing_findings",
      ]);
    });

    test("asks the same session for the fix of the verification", async () => {
      const world = setUp({
        works: [FIX, { tip: FIXED_AGAIN }],
        checks: [false, true],
      });

      await world.run();

      expect(world.events).toEqual(["fix", "answer", "reverify"]);
    });

    test("scans the commits of both fixes", async () => {
      const world = setUp({
        works: [FIX, { tip: FIXED_AGAIN }],
        checks: [false, true],
      });

      await world.run();

      expect(world.scans).toMatchObject([{ from: HEAD, to: FIXED_AGAIN }]);
    });

    test("puts the branch back to the verified commit when it does not pass the second time", async () => {
      const world = setUp({
        works: [FIX, { tip: FIXED_AGAIN }],
        checks: [false, false],
      });

      await world.run();

      expect(world.restores).toEqual([{ branch: BRANCH, sha: HEAD }]);
    });

    test("returns nothing when it does not pass the second time", async () => {
      const world = setUp({
        works: [FIX, { tip: FIXED_AGAIN }],
        checks: [false, false],
      });

      expect(await world.run()).toBeUndefined();
    });

    test("records that it tried to fix but the checks did not pass", async () => {
      const world = setUp({
        works: [FIX, { tip: FIXED_AGAIN }],
        checks: [false, false],
      });

      await world.run();

      expect(recordOf(world)).toMatchObject({
        outcome: "not_fixed",
        reason: "verification_failed",
        fixedHeadSha: null,
      });
    });

    test("records the claimed fix as unfixed", async () => {
      const world = setUp({
        works: [FIX, { tip: FIXED_AGAIN }],
        checks: [false, false],
      });

      await world.run();

      expect(recordOf(world).findings).toEqual([{ status: "unfixed" }]);
    });

    test("keeps the declined finding and the answered question", async () => {
      const world = setUp({
        labels: ["must", "imo", "q"],
        works: [FIX, { tip: FIXED_AGAIN }],
        answers: [[fixed(1), declined(2), answered(3)]],
        checks: [false, false],
      });

      await world.run();

      expect(recordOf(world).findings.map((one) => one.status)).toEqual([
        "unfixed",
        "declined",
        "answered",
      ]);
    });

    test("lets the agent fix only once", async () => {
      const world = setUp({
        works: [FIX, { tip: FIXED_AGAIN }, { tip: "9".repeat(40) }],
        checks: [false, false, true],
      });

      await world.run();

      expect(world.events.filter((event) => event === "reverify")).toHaveLength(
        1,
      );
    });

    test("does not write the phase or the failed check of the run", async () => {
      const world = setUp({
        works: [FIX, { tip: FIXED_AGAIN }],
        checks: [false, true],
      });

      await world.run();

      expect(world.updates).toEqual([]);
    });

    test("lets the agent fix a commit without the trailer, and keeps the commit that has it", async () => {
      const world = setUp({
        works: [FIX, { tip: FIXED_AGAIN }],
        unsigned: [FIXED],
      });

      expect((await world.run())?.head).toBe(FIXED_AGAIN);
    });

    test("puts the branch back when the commit still has no trailer after the fix", async () => {
      const world = setUp({
        works: [FIX, { tip: FIXED_AGAIN }],
        unsigned: [FIXED, FIXED_AGAIN],
      });

      await world.run();

      expect(recordOf(world).reason).toBe("verification_failed");
    });
  });

  describe("when the fix changes what it must not", () => {
    const FIX = { tip: FIXED };

    test("puts the branch back when the fix changed a CI file", async () => {
      const world = setUp({
        works: [FIX],
        changed: ["src/a.ts", ".github/workflows/ci.yml"],
      });

      await world.run();

      expect(world.restores).toEqual([{ branch: BRANCH, sha: HEAD }]);
    });

    test("records the reason as the CI files", async () => {
      const world = setUp({
        works: [FIX],
        changed: [".github/workflows/ci.yml"],
      });

      await world.run();

      expect(recordOf(world)).toMatchObject({
        outcome: "not_fixed",
        reason: "ci_files",
      });
    });

    test("returns nothing when the fix changed a CI file", async () => {
      const world = setUp({
        works: [FIX],
        changed: [".github/workflows/ci.yml"],
      });

      expect(await world.run()).toBeUndefined();
    });

    test("puts the branch back when a secret was found in the commits of the fix", async () => {
      const world = setUp({ works: [FIX], scan: "found" });

      await world.run();

      expect(world.restores).toEqual([{ branch: BRANCH, sha: HEAD }]);
    });

    test("records the reason as a leak when a secret was found", async () => {
      const world = setUp({ works: [FIX], scan: "found" });

      await world.run();

      expect(recordOf(world)).toMatchObject({
        outcome: "not_fixed",
        reason: "leak",
      });
    });

    test("does not write what was found in the record", async () => {
      const world = setUp({ works: [FIX], scan: "found" });

      await world.run();

      expect(JSON.stringify(world.reviews.fixRows())).not.toContain(FIXED);
    });

    test("puts the branch back when the commits could not be scanned", async () => {
      const world = setUp({ works: [FIX], scan: "failed" });

      await world.run();

      expect(recordOf(world)).toMatchObject({
        outcome: "not_fixed",
        reason: "leak",
      });
    });

    test("puts the branch back when the branch left the run branch", async () => {
      const world = setUp({ works: [{ tip: FIXED, away: true }] });

      await world.run();

      expect(recordOf(world)).toMatchObject({ reason: "branch_moved" });
    });

    test("restores the branch of the run when the branch moved", async () => {
      const world = setUp({ works: [{ tip: FIXED, away: true }] });

      await world.run();

      expect(world.restores).toEqual([{ branch: BRANCH, sha: HEAD }]);
    });

    test("puts the branch back when the history was rewritten", async () => {
      const world = setUp({ works: [{ tip: FIXED, rewritten: true }] });

      await world.run();

      expect(recordOf(world)).toMatchObject({ reason: "branch_moved" });
    });

    test("puts the branch back when the history could not be read", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        ancestorThrows: new Error("git is gone"),
      });

      await world.run();

      expect(recordOf(world)).toMatchObject({ reason: "branch_moved" });
    });

    test("logs the failure to read the history", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        ancestorThrows: new Error("git is gone"),
      });

      await world.run();

      expect(world.logged.join("\n")).toContain(
        "Failed to read the history of the branch of run",
      );
    });

    test("puts the branch back when the files of the fix could not be read", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        changesThrows: new Error("git is gone"),
      });

      await world.run();

      expect(recordOf(world)).toMatchObject({
        reason: "verification_failed",
      });
    });

    test("logs the failure to check the commits of the fix", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        changesThrows: new Error("git is gone"),
      });

      await world.run();

      expect(world.logged.join("\n")).toContain(
        "Failed to check the commits of the fix of the review findings",
      );
    });

    test("puts the branch back when the branch has no head any more", async () => {
      const world = setUp({ works: [{ tip: FIXED, lost: true }] });

      await world.run();

      expect(recordOf(world)).toMatchObject({ reason: "branch_moved" });
    });

    test("does not run the checks of a branch that moved", async () => {
      const world = setUp({ works: [{ tip: FIXED, rewritten: true }] });

      await world.run();

      expect(world.checkRuns).toEqual([]);
    });
  });

  describe("when the answer is not in the form", () => {
    test("asks once more and uses the second answer", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        answers: ["bad", [fixed(1)]],
      });

      expect((await world.run())?.head).toBe(FIXED);
    });

    test("says that the first answer was not in the form when it asks again", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        answers: ["bad", [fixed(1)]],
      });

      await world.run();

      expect(world.prompts[2]?.prompt).toContain("前の答えは、決まった形");
    });

    test("puts the branch back when neither answer is in the form", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        answers: ["bad", "bad"],
      });

      await world.run();

      expect(world.restores).toEqual([{ branch: BRANCH, sha: HEAD }]);
    });

    test("records the reason as no answer", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        answers: ["bad", "bad"],
      });

      await world.run();

      expect(recordOf(world)).toMatchObject({
        outcome: "not_fixed",
        reason: "no_answer",
      });
    });

    test("records every finding as unfixed", async () => {
      const world = setUp({
        labels: ["must", "q"],
        works: [{ tip: FIXED }],
        answers: ["bad", "bad"],
      });

      await world.run();

      expect(recordOf(world).findings).toEqual([
        { status: "unfixed" },
        { status: "unfixed" },
      ]);
    });

    test("asks only twice", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        answers: ["bad", "bad", [fixed(1)]],
      });

      await world.run();

      expect(world.events.filter((event) => event === "answer")).toHaveLength(
        2,
      );
    });

    test("does not run the checks of a commit it cannot describe", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        answers: ["bad", "bad"],
      });

      await world.run();

      expect(world.checkRuns).toEqual([]);
    });
  });

  describe("when the agent or a limit stops the fix", () => {
    // VM の失敗を検証の失敗と記録すると、流していない検証が落ちたことになる。
    test.each(["agent_error", "sandbox_failed"] as const)(
      "records %s as a failure of the agent and goes on",
      async (kind) => {
        const world = setUp({
          works: [{ throws: new RunFailure(kind, "boom") }],
        });

        await world.run();

        expect(recordOf(world)).toMatchObject({
          outcome: "not_fixed",
          reason: "agent_error",
        });
      },
    );

    test("returns nothing after a failure of the agent", async () => {
      const world = setUp({
        works: [{ throws: new RunFailure("agent_error", "boom") }],
      });

      expect(await world.run()).toBeUndefined();
    });

    test("puts the branch back after a failure of the agent that left a commit", async () => {
      const world = setUp({
        works: [{ tip: FIXED, throws: new RunFailure("agent_error", "boom") }],
      });

      await world.run();

      expect(world.restores).toEqual([{ branch: BRANCH, sha: HEAD }]);
    });

    test("puts the branch back after a failure of the agent that left changes", async () => {
      const world = setUp({
        works: [{ dirty: true }],
        answerThrows: new RunFailure("agent_error", "boom"),
      });

      await world.run();

      expect(world.restores).toEqual([{ branch: BRANCH, sha: HEAD }]);
    });

    test("records the budget of the stage as used up", async () => {
      const world = setUp({
        works: [
          { throws: new SessionCapReached("fix_findings", "budget", "cap") },
        ],
      });

      await world.run();

      expect(recordOf(world).reason).toBe("budget_cap");
    });

    test("records the time of the stage as used up", async () => {
      const world = setUp({
        works: [
          { throws: new SessionCapReached("fix_findings", "time", "cap") },
        ],
      });

      await world.run();

      expect(recordOf(world).reason).toBe("time_cap");
    });

    test("records the limit of the run as used up", async () => {
      const world = setUp({
        works: [{ throws: new RunFailure("budget_exceeded", "limit") }],
      });

      await world.run();

      expect(recordOf(world).reason).toBe("run_budget");
    });

    test("records the time limit of the run as used up", async () => {
      const world = setUp({
        works: [{ throws: new RunFailure("time_exceeded", "limit") }],
      });

      await world.run();

      expect(recordOf(world).reason).toBe("run_time");
    });

    test("records the cap that stopped the answer", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        answerThrows: new SessionCapReached("fix_findings", "budget", "cap"),
      });

      await world.run();

      expect(recordOf(world).reason).toBe("budget_cap");
    });

    test("records every finding as unfixed when no answer was given", async () => {
      const world = setUp({
        works: [
          { throws: new SessionCapReached("fix_findings", "budget", "cap") },
        ],
      });

      await world.run();

      expect(recordOf(world).findings).toEqual([{ status: "unfixed" }]);
    });

    test("keeps the answers when the cap stopped the verification after them", async () => {
      const world = setUp({
        labels: ["must", "imo"],
        works: [
          { tip: FIXED },
          { throws: new SessionCapReached("fix_findings", "budget", "cap") },
        ],
        answers: [[fixed(1), declined(2)]],
        checks: [false],
      });

      await world.run();

      expect(recordOf(world).findings.map((one) => one.status)).toEqual([
        "unfixed",
        "declined",
      ]);
    });

    test("puts the branch back when the cap stopped the verification", async () => {
      const world = setUp({
        works: [
          { tip: FIXED },
          { throws: new SessionCapReached("fix_findings", "time", "cap") },
        ],
        checks: [false],
      });

      await world.run();

      expect(world.restores).toEqual([{ branch: BRANCH, sha: HEAD }]);
    });
  });

  describe("when the run fixed before an interruption", () => {
    const LIMIT = { capUsd: 6, capMs: 10 * MS_PER_MINUTE };

    test("caps the stage at what is left of its limit, not at a new limit", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        fixSpent: { costUsd: 3, activeMs: 4 * MS_PER_MINUTE },
      });

      await world.run();

      expect(world.caps).toEqual([
        {
          budgetUsd: PRE_PR_FIX_LIMITS.capUsd - 3,
          timeMs: PRE_PR_FIX_LIMITS.capMs - 4 * MS_PER_MINUTE,
        },
      ]);
    });

    test("does not take off twice what the run already lost to the first fix", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        limit: LIMIT,
        fixSpent: { costUsd: 3, activeMs: 4 * MS_PER_MINUTE },
        budgetLeft: 5,
      });

      await world.run();

      expect(world.caps).toEqual([{ budgetUsd: 3, timeMs: 6 * MS_PER_MINUTE }]);
    });

    test.each([
      ["budget_cap", { costUsd: 6, activeMs: 0 }],
      ["time_cap", { costUsd: 0, activeMs: 10 * MS_PER_MINUTE }],
    ] as const)(
      "does not ask the agent when the limit is used up (%s)",
      async (reason, fixSpent) => {
        const world = setUp({ limit: LIMIT, fixSpent });

        await world.run();

        expect([world.events, recordOf(world).reason]).toEqual([[], reason]);
      },
    );

    test("records what the interrupted fix used with what the next fix used", async () => {
      const world = setUp({
        works: [{ tip: FIXED, spend: { costUsd: 0.4, activeMs: 5000 } }],
        fixSpent: { costUsd: 1, activeMs: 2000 },
      });

      await world.run();

      expect(recordOf(world)).toMatchObject({ costUsd: 1.4, activeMs: 7000 });
    });

    test("counts the time of the checks after the fix as time of the fix", async () => {
      const world = setUp({
        works: [{ tip: FIXED, spend: { costUsd: 0.4, activeMs: 5000 } }],
        checkMs: 3000,
      });

      await world.run();

      expect(recordOf(world).activeMs).toBe(8000);
    });

    test("leaves out what a finished fix of another commit recorded", async () => {
      const world = setUp({
        works: [{ tip: FIXED, spend: { costUsd: 0.5, activeMs: 5000 } }],
        fixSpent: { costUsd: 1, activeMs: 2000 },
        fixes: [
          {
            runId: "run-1",
            headSha: START,
            createdAt: NOW,
            state: "finished",
            outcome: "not_fixed",
            reason: "agent_error",
            fixedHeadSha: null,
            findings: [{ status: "unfixed" }],
            costUsd: 1,
            activeMs: 2000,
          },
        ],
      });

      await world.run();

      expect(
        world.reviews
          .fixRows()
          .flatMap((fix) => ("costUsd" in fix ? [fix.costUsd] : [])),
      ).toEqual([1, 0.5]);
    });
  });

  describe("when the run is short of the budget or the time", () => {
    test("does not ask the agent when the budget is short", async () => {
      const world = setUp({
        budgetLeft:
          PRE_PR_FIX_LIMITS.leastUsd + PRE_PR_FIX_LIMITS.reserveUsd - 0.01,
      });

      await world.run();

      expect(world.events).toEqual([]);
    });

    test("records the budget as short with every finding unfixed", async () => {
      const world = setUp({
        labels: ["must", "q"],
        budgetLeft: 0.5,
      });

      await world.run();

      expect(recordOf(world)).toMatchObject({
        outcome: "not_fixed",
        reason: "budget_short",
        findings: [{ status: "unfixed" }, { status: "unfixed" }],
        costUsd: 0,
        activeMs: 0,
      });
    });

    test("records the time as short", async () => {
      const world = setUp({
        timeLeft: PRE_PR_FIX_LIMITS.capMs + PRE_PR_FIX_LIMITS.reserveMs - 1,
      });

      await world.run();

      expect(recordOf(world).reason).toBe("time_short");
    });

    test("starts when the budget covers the least and the reserve exactly", async () => {
      const world = setUp({
        budgetLeft: PRE_PR_FIX_LIMITS.leastUsd + PRE_PR_FIX_LIMITS.reserveUsd,
        works: [{ tip: FIXED }],
      });

      expect((await world.run())?.head).toBe(FIXED);
    });

    test("reads a used up budget as short", async () => {
      const world = setUp({
        budgetLeft: new RunFailure("budget_exceeded", "used up"),
      });

      await world.run();

      expect(recordOf(world).reason).toBe("budget_short");
    });

    test("lets a failure that is not a limit of the run through when it reads the budget", async () => {
      const failure = new Error("the database is gone");
      const world = setUp({ budgetLeft: failure });

      expect(await thrown(world.run())).toBe(failure);
    });

    test("does not touch the branch when the budget is short", async () => {
      const world = setUp({ budgetLeft: 0, startsDirty: true });

      await world.run();

      expect(world.restores).toEqual([]);
    });
  });

  describe("when the run is stopped or paused", () => {
    test("lets a stop of the user through", async () => {
      const world = setUp({ works: [{ throws: new RunStopped() }] });

      expect(await thrown(world.run())).toBeInstanceOf(RunStopped);
    });

    test("lets a stop during the verification of the fix through", async () => {
      const world = setUp({
        works: [{ tip: FIXED }, { throws: new RunStopped() }],
        checks: [false],
      });

      expect(await thrown(world.run())).toBeInstanceOf(RunStopped);
    });

    test("lets the limit of the usage through", async () => {
      const world = setUp({ works: [{ throws: new UsageLimitReached(null) }] });

      expect(await thrown(world.run())).toBeInstanceOf(UsageLimitReached);
    });

    test("leaves the record started when the run stopped during the fix", async () => {
      const world = setUp({ works: [{ throws: new RunStopped() }] });

      await thrown(world.run());

      expect(world.reviews.fixRows()).toEqual([
        { runId: "run-1", headSha: HEAD, createdAt: NOW, state: "started" },
      ]);
    });

    test("does not put the branch back when the run stopped", async () => {
      const world = setUp({
        works: [{ tip: FIXED, throws: new RunStopped() }],
      });

      await thrown(world.run());

      expect(world.restores).toEqual([]);
    });

    test("lets a stop during the answer through", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        answerThrows: new RunStopped(),
      });

      expect(await thrown(world.run())).toBeInstanceOf(RunStopped);
    });

    test("leaves the record started when the usage limit stopped the answer", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        answerThrows: new UsageLimitReached(null),
      });

      await thrown(world.run());

      expect(world.reviews.fixRows()[0]?.state).toBe("started");
    });
  });

  describe("when the branch cannot be put back", () => {
    test("fails the run, because the state of the branch is not known", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        answers: ["bad", "bad"],
        restoreThrows: new Error("git refused"),
      });

      expect(await thrown(world.run())).toMatchObject({
        kind: "publish_failed",
      });
    });

    test("does not say that it was fixed", async () => {
      const world = setUp({
        works: [{ tip: FIXED }],
        answers: ["bad", "bad"],
        restoreThrows: new Error("git refused"),
      });

      await thrown(world.run());

      expect(world.reviews.fixRows()[0]?.state).toBe("started");
    });
  });

  describe("when the work tree is not at the verified commit", () => {
    test("does not fix", async () => {
      const world = setUp({ startsAt: FIXED });

      await world.run();

      expect(world.events).toEqual([]);
    });

    test("writes no record", async () => {
      const world = setUp({ startsDirty: true });

      await world.run();

      expect(world.reviews.fixRows()).toEqual([]);
    });
  });

  describe("after the fix", () => {
    test("does not fix the same head a second time", async () => {
      const world = setUp({ works: [{ tip: FIXED }] });
      await world.run();
      const asked = world.events.length;

      await world.run();

      expect(world.events).toHaveLength(asked);
    });
  });
});

describe("settleInterruptedFix", () => {
  const STARTED: PrePrReviewFix = {
    runId: "run-1",
    headSha: HEAD,
    createdAt: NOW,
    state: "started",
  };

  test("does nothing when there is no started record", async () => {
    const world = setUp({ startsAt: FIXED });

    await world.settle();

    expect(world.restores).toEqual([]);
  });

  test("drops the started record when nothing was left in the work tree", async () => {
    const world = setUp({ fixes: [STARTED] });

    await world.settle();

    expect(world.reviews.fixRows()).toEqual([]);
  });

  test("does not put the branch back when nothing was left", async () => {
    const world = setUp({ fixes: [STARTED] });

    await world.settle();

    expect(world.restores).toEqual([]);
  });

  test("puts the branch back to the reviewed commit when a commit was left", async () => {
    const world = setUp({ fixes: [STARTED], startsAt: FIXED });

    await world.settle();

    expect(world.restores).toEqual([{ branch: BRANCH, sha: HEAD }]);
  });

  test("puts the branch back when changes were left uncommitted", async () => {
    const world = setUp({ fixes: [STARTED], startsDirty: true });

    await world.settle();

    expect(world.restores).toEqual([{ branch: BRANCH, sha: HEAD }]);
  });

  test("records the fix as interrupted, with every finding unfixed", async () => {
    const world = setUp({
      labels: ["must", "q"],
      fixes: [STARTED],
      startsAt: FIXED,
    });

    await world.settle();

    expect(recordOf(world)).toMatchObject({
      outcome: "not_fixed",
      reason: "interrupted",
      fixedHeadSha: null,
      findings: [{ status: "unfixed" }, { status: "unfixed" }],
    });
  });

  test("records no finding when the review of the record is gone", async () => {
    const world = setUp({ fixes: [STARTED], startsAt: FIXED, reviews: [] });

    await world.settle();

    expect(recordOf(world).findings).toEqual([]);
  });

  test("keeps the time that the fix started", async () => {
    const world = setUp({ fixes: [STARTED], startsAt: FIXED });

    await world.settle();

    expect(recordOf(world).createdAt).toEqual(NOW);
  });

  test("does not touch a finished record", async () => {
    const finished: PrePrReviewFix = {
      runId: "run-1",
      headSha: HEAD,
      createdAt: NOW,
      state: "finished",
      outcome: "fixed",
      reason: null,
      fixedHeadSha: FIXED,
      findings: [{ status: "fixed", reply: "r" }],
      costUsd: 0,
      activeMs: 0,
    };
    const world = setUp({ fixes: [finished], startsAt: FIXED });

    await world.settle();

    expect(world.reviews.fixRows()).toEqual([finished]);
  });

  test("lets the fix go on again when nothing was left", async () => {
    const world = setUp({
      fixes: [STARTED],
      works: [{ tip: FIXED }],
    });

    expect((await world.run())?.head).toBe(FIXED);
  });

  test("does not fix a second time when a commit was left", async () => {
    const world = setUp({ fixes: [STARTED], startsAt: FIXED });

    expect(await world.run({ ...VERIFIED, head: FIXED })).toBeUndefined();
  });

  test("does not ask the agent again when a commit was left", async () => {
    const world = setUp({ fixes: [STARTED], startsAt: FIXED });

    await world.run();

    expect(world.events).toEqual(["restore"]);
  });

  test("fails the run when the branch cannot be put back", async () => {
    const world = setUp({
      fixes: [STARTED],
      startsAt: FIXED,
      restoreThrows: new Error("git refused"),
    });

    expect(await thrown(world.settle())).toMatchObject({
      kind: "publish_failed",
    });
  });
});
