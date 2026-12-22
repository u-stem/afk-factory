import { describe, expect, test } from "bun:test";

import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import type { IssueLocation } from "@/server/application/ports/issue-intake-store";
import type { LeakScanInput } from "@/server/application/ports/leak-scanner";
import type { PrText, WrittenPrText } from "@/server/application/ports/pr-text";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { WorkLogSource } from "@/server/application/ports/work-log-reader";
import { createRunControl, RunStopped } from "@/server/application/run-control";
import {
  RunFailure,
  RunPaused,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  BASE,
  BRANCH,
  createFakeClaimChecks,
  createFakePrePrReviews,
  fakeContext,
  HEAD,
  NO_GIT,
  START,
  TRAILER,
} from "@/server/application/run-work-item-context.test-support";
import {
  commitMessagesOf,
  publish,
  recordHasDependencySection,
  withRecord,
  withRefreshedProse,
  writePrText,
} from "@/server/application/run-work-item-publish";
import type { Verified } from "@/server/application/run-work-item-verify";
import type { PackageLookup } from "@/server/domain/added-dependencies";
import type { TreeChange } from "@/server/domain/ci-files";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { ClaimCheck, JudgedClaim } from "@/server/domain/pr-claim-check";
import type { PrOmission } from "@/server/domain/pr-omissions";
import type { SecondarySessionRole } from "@/server/domain/run-session";
import { SEMVER_RANGES } from "@/server/infrastructure/npm/semver-range";

const NOW = new Date("2026-12-09T09:00:00.000Z");
const SIGNED = { sha: HEAD, message: `feat: add search\n\n${TRAILER}` };
const TEXT: PrText = { title: "feat: add search", body: "Added search." };

const VERIFIED: Verified = {
  fixCount: 0,
  commits: HEAD,
  head: HEAD,
  config: { checks: [], protectedPaths: [] },
};

function change(path: string): TreeChange {
  return { status: "M", path, oldMode: "100644", newMode: "100644" };
}

// 行の数を添えた差分の項目。数えなかったファイル(バイナリ)は、行を null にする。
function counted(
  path: string,
  added: number | null,
  deleted: number | null,
): TreeDiffEntry {
  return { ...change(path), oldOid: null, newOid: null, added, deleted };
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

const WORKFLOW = change(".github/workflows/ci.yml");
const MANIFEST = change("package.json");

type Options = {
  /** 範囲の起点。省くと、着手のコミットと違う値。 */
  readonly base?: string;
  /** 比べる起点のコミットごとの、変わったファイル。ないコミットは、変更なし。 */
  readonly changes?: Readonly<Record<string, readonly TreeChange[]>>;
  /** 比べる起点のコミットごとの、行の数を添えた差分。ないコミットは、空。Error なら、読めない。 */
  readonly counts?: Readonly<Record<string, readonly TreeDiffEntry[]>> | Error;
  /** コミットごとの、シンボリックリンクのパス。ないコミットは、リンクなし。 */
  readonly links?: Readonly<Record<string, readonly string[]>>;
  /** リポジトリのファイル(`.npmrc`、`bunfig.toml`)の、パスから中身への表。ないものは、ファイルがない。 */
  readonly files?: Readonly<Record<string, string>>;
  /** 着手のコミットの時点の、リポジトリのファイル。省くと、`files` と同じ(設定を変えていない)。 */
  readonly startFiles?: Readonly<Record<string, string>>;
  /** blob の ID から中身への表。ないものを読むと、git が失敗する。 */
  readonly blobs?: Readonly<Record<string, string>>;
  /** 作業項目の元の Issue。省くと、Issue から足した項目ではない。 */
  readonly issue?: IssueLocation;
  /** 項目が設計で分けた子なら、親の元の Issue。 */
  readonly parentIssue?: IssueLocation;
  /** true なら、項目は設計で分けた子である。`parentIssue` を渡したときも、子である。 */
  readonly splitChild?: boolean;
  /** true なら、作業項目はプロダクトを持たない(プロダクトの行を引けない)。 */
  readonly noProduct?: boolean;
  /** PR のリポジトリの、登録した GitHub の ID。省くと、登録した行がない。 */
  readonly repositoryId?: string;
  /** エージェントが書いた、PR の本文。省くと、`TEXT` の本文。 */
  readonly body?: string;
  /** エージェントが書いた、PR の題。省くと、`TEXT` の題。 */
  readonly title?: string;
  /** 題と本文のほかに、文を書く手順が返す値(代わりの文の上限、エージェントの本文だけ)。 */
  readonly written?: Partial<WrittenPrText>;
  /** はじめから持つ、実行ごとの、本文のコマンドの確かめの結果。 */
  readonly claimRows?: Readonly<Record<string, ClaimCheck>>;
  /** 実行ごとの作業ログ。省くと、空のログ。Error なら、読めない。 */
  readonly workLogs?: Readonly<Record<string, WorkLogSource | Error>>;
  /** 作業項目の、今の実行のほかの実行。 */
  readonly others?: readonly Run[];
  /** 今の実行が、作業のフォルダを借りる実行の ID。続きの実行にする。 */
  readonly continues?: string;
  /** true なら、PR の作成の途中で止まった実行の再開。使う PR は、ない(あれば `reusedBody`)。 */
  readonly resumed?: true;
  /** true なら、PR を作ろうとしたら、同じブランチの開いた PR が既にあり、それを使う(`reused`)。 */
  readonly createReused?: true;
  /** 本文の主張の判定が答える主張。省くと、1つも挙げない。 */
  readonly judged?: readonly JudgedClaim[];
  /** 本文の主張の判定の起動が投げる例外。 */
  readonly judgeThrows?: unknown;
  /** 判定の理由を走査にかけたときの結果。省くと、見つからない。 */
  readonly reasonScan?: "found" | "failed";
  /** 作業ログを読むたびに呼ぶ。止める合図を、読む間に出すために使う。 */
  readonly onLogRead?: () => void;
  /** 前の流れが作った PR の、今の本文。あれば、その PR を使い、本文の記録を書き換える。 */
  readonly reusedBody?: string;
  /** 範囲のコミットのメッセージ。省くと、署名のあるコミット1つ。 */
  readonly messages?: readonly string[];
  /** true なら、作業項目は初期設定の項目。 */
  readonly setup?: true;
  /** PR 前のレビューを入れる。レビューのセッションの起動と、パッチの書き込みは、`order` に残す。 */
  readonly review?: true;
  /** true なら、人が、検証したコミットの CI のファイルの push を承認した後の、再開した実行。 */
  readonly pushApproved?: true;
  /** npm のレジストリの答え。省くと、どの名前も「ない」と答える。 */
  readonly registry?: (
    name: string,
    range: string,
    signal: AbortSignal,
  ) => Promise<PackageLookup>;
  /** 足した依存の確かめ全体の期限の合図。省くと、出ない。 */
  readonly deadline?: AbortSignal;
  /** 設定の「PR のレビュー」。渡すと、入れても切っても、項目のプロダクトを、ラベルを読めるプロダクトにする。省くと、切って、プロダクトも読めない。 */
  readonly pullRequestReview?: boolean;
  /** PR にラベルを足したときの答え。省くと、足せる。 */
  readonly labelAnswer?: { readonly ok: boolean; readonly detail: string };
};

// 準備を終えた実行を、検証を通った後の PR の段階から流し、読んだものと書いたものを記録する。
function setUp(options: Options = {}) {
  const diffFrom: string[] = [];
  const countReads: { from: string; to: string }[] = [];
  const logged: string[] = [];
  const order: string[] = [];
  const finished: (RunChanges | undefined)[] = [];
  const scans: LeakScanInput[] = [];
  const symlinkReads: string[] = [];
  const created: { title: string; body: string }[] = [];
  const messageReads: { from: string; to: string }[] = [];
  const rewritten: string[] = [];
  const labels: { fullName: string; number: number; label: string }[] = [];
  const written: (readonly TreeChange[])[] = [];
  const lookups: string[] = [];
  // 元の Issue を読んだ作業項目の ID。
  const issueReads: string[] = [];
  const claimPrompts: string[] = [];
  // 判定の起動と、push と、PR の作成の順。
  const events: string[] = [];
  const opened: SecondarySessionRole[] = [];
  const prePrReviews = createFakePrePrReviews();
  const claimChecks = createFakeClaimChecks();
  for (const [runId, row] of Object.entries(options.claimRows ?? {})) {
    claimChecks.save(runId, row, NOW);
  }
  const control = createRunControl();
  const base = fakeContext(NOW, {
    ...(options.continues === undefined
      ? {}
      : {
          run: { ...fakeContext(NOW).run, continuesRunId: options.continues },
        }),
    stop: control.begin("run-1"),
    base: options.base ?? BASE,
    usage: {
      ...fakeContext(NOW).usage,
      budgetLeft: () => 100,
      timeLeft: () => 100 * 60_000,
    },
    secondarySession: (role) => {
      opened.push(role);
      return {
        work: () => {
          throw new Error("the pre-PR review must not call work");
        },
        read: async () => {
          order.push("review");
          return COMPLETED;
        },
        answer: async (prompt) => {
          if (role !== "claim_check") return COMPLETED;
          claimPrompts.push(prompt);
          events.push("claims");
          if (options.judgeThrows !== undefined) throw options.judgeThrows;
          return { ...COMPLETED, structuredOutput: "answer" };
        },
        answerKeepingCache: async () => COMPLETED,
        keepsCache: () => false,
      };
    },
    deps: {
      settings: {
        get: () => ({
          ...DEFAULT_FACTORY_SETTINGS,
          prePrReview: options.review === true,
          pullRequestReview: options.pullRequestReview === true,
        }),
      },
      prePrReviews,
      claimChecks,
      workLog: {
        read: async (runId) => {
          options.onLogRead?.();
          const found = options.workLogs?.[runId] ?? {
            lines: [],
            headCut: false,
          };
          if (found instanceof Error) throw found;
          return found;
        },
      },
      runs: {
        ...fakeContext(NOW).deps.runs,
        listByWorkItem: () => options.others ?? [],
      },
      claimJudge: {
        jsonSchema: "{}",
        parse: (value) =>
          value === "answer" ? (options.judged ?? []) : undefined,
      },
      reviewReport: {
        jsonSchema: "{}",
        parse: (_value, facts) => ({
          outcome: "reviewed",
          stopReason: null,
          summary: "ok",
          findings: [],
          unverified: [],
          checked: [],
          ciFailed: false,
          headSha: facts.headSha,
          mode: facts.mode,
          executed: facts.executed,
          ranPrCode: null,
          previous: null,
          unstructured: false,
          truncated: false,
        }),
      },
      git: {
        ...NO_GIT,
        writePatch: async () => {
          order.push("patch");
        },
        changesSince: async (_path, from) => {
          diffFrom.push(from);
          return options.changes?.[from] ?? [];
        },
        treeDiff: async (_fullName, from, to) => {
          order.push("treeDiff");
          countReads.push({ from, to });
          if (options.counts instanceof Error) throw options.counts;
          return options.counts?.[from] ?? [];
        },
        readTreeFile: async (_fullName, sha, path) => {
          const text = (
            sha === START
              ? (options.startFiles ?? options.files)
              : options.files
          )?.[path];
          return text === undefined
            ? { kind: "absent" }
            : { kind: "text", text };
        },
        readBlob: async (_fullName, oid) => {
          const text = options.blobs?.[oid];
          if (text === undefined) throw new Error("git failed");
          return { kind: "text", text };
        },
        listSymlinks: async (_fullName, sha) => {
          symlinkReads.push(sha);
          return (options.links?.[sha] ?? []).map((path) => ({ path }));
        },
        currentBranch: async () => BRANCH,
        commitsBetween: async (_fullName, from, to) => {
          messageReads.push({ from, to });
          return (options.messages ?? [SIGNED.message]).map((message) => ({
            sha: HEAD,
            message,
          }));
        },
        isClean: async () => true,
        branchHead: async () => {
          order.push("branchHead");
          return HEAD;
        },
      },
      leaks: {
        scan: async (input) => {
          scans.push(input);
          return { kind: "clean" };
        },
        scanText: async (input) => {
          // 判定の理由の走査は、題が空である。
          if (input.title !== "" || options.reasonScan === undefined) {
            return { kind: "clean" };
          }
          return options.reasonScan === "found"
            ? {
                kind: "found",
                findings: [
                  { kind: "pr_text", rule: "x", field: "body", line: 1 },
                ],
              }
            : { kind: "failed", detail: "betterleaks is gone" };
        },
      },
      packageRegistry: {
        lookup: async (name, range, signal) => {
          lookups.push(`${name}@${range}`);
          return (
            options.registry?.(name, range, signal) ?? {
              kind: "missing" as const,
            }
          );
        },
        readRecord: async () => ({ kind: "missing" }),
      },
      packageRanges: SEMVER_RANGES,
      readOriginRequest: () => null,
      parseToml: (text: string): unknown => Bun.TOML.parse(text),
      parseYaml: (text: string): unknown => Bun.YAML.parse(text),
      dependencyDeadline: () =>
        options.deadline ?? new AbortController().signal,
      checkPushTarget: async () => ({ kind: "clear" }),
      pullRequests: {
        addLabel: async (input) => {
          labels.push({ ...input });
          return options.labelAnswer ?? { ok: true, detail: "" };
        },
        push: async () => {
          order.push("push");
          events.push("push");
          return { ok: true, detail: "" };
        },
        create: async (input) => {
          events.push("create");
          created.push(input);
          return {
            ok: true,
            number: 7,
            url: "https://github.com/acme/blog/pull/7",
            reused: options.createReused === true,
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
        rewriteBody: async ({ rewrite }) => {
          rewritten.push(rewrite(options.reusedBody ?? ""));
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
      logError: (message, error) => {
        logged.push(`${message} ${String(error)}`);
      },
      issues: {
        findByWorkItem: (id) => {
          issueReads.push(id);
          return id === "parent" ? options.parentIssue : options.issue;
        },
      },
      splits: {
        findParentOf: () =>
          options.parentIssue === undefined && options.splitChild !== true
            ? undefined
            : "parent",
      },
      products: {
        findRunLimits: () => undefined,
        findRepository: (productId, fullName) =>
          options.repositoryId === undefined
            ? undefined
            : {
                id: "row-1",
                productId,
                fullName,
                githubId: options.repositoryId,
                lastCheck: null,
              },
        listIntakeProducts: () => ({
          products:
            options.pullRequestReview !== undefined
              ? [
                  {
                    id: "product-1",
                    name: "Blog",
                    issueLabelPrefix: null,
                    repositories: [{ fullName: "acme/blog", githubId: null }],
                  },
                ]
              : [],
          unreadable: [],
        }),
      },
      log: (message) => {
        logged.push(message);
      },
    },
  });
  const withKind =
    options.setup === true
      ? { ...base, item: { ...base.item, kind: "setup" as const } }
      : base;
  const withProduct = options.noProduct
    ? { ...withKind, item: { ...withKind.item, effectiveProductId: null } }
    : withKind;
  const reused =
    options.reusedBody === undefined && options.resumed !== true
      ? withProduct
      : {
          ...withProduct,
          run: { ...withProduct.run, phase: "publishing" as const },
        };
  const context = options.pushApproved
    ? {
        ...reused,
        run: {
          ...reused.run,
          heldSha: HEAD,
          heldAt: new Date("2026-12-09T08:00:00.000Z"),
          pushAllowedSha: HEAD,
          pushAllowedAt: new Date("2026-12-09T08:30:00.000Z"),
        },
      }
    : reused;
  const run = () =>
    publish(context, VERIFIED, async (changes) => {
      if (options.review === true) order.push("text");
      written.push(changes);
      return {
        title: options.title ?? TEXT.title,
        body: options.body ?? TEXT.body,
        ...options.written,
      };
    });
  return {
    run,
    halt: () => {
      control.stop("run-1");
    },
    diffFrom,
    countReads,
    order,
    logged,
    finished,
    scans,
    symlinkReads,
    created,
    written,
    lookups,
    issueReads,
    messageReads,
    rewritten,
    labels,
    prePrReviews,
    claimChecks,
    claimPrompts,
    events,
    opened,
  };
}

async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe("publish", () => {
  describe("the leak scan", () => {
    test("scans the commits after the range base", async () => {
      const world = setUp();

      await world.run();

      expect(world.scans.map((scan) => scan.from)).toEqual([BASE]);
    });

    test("reads the ignore file from the start commit", async () => {
      const world = setUp();

      await world.run();

      expect(world.scans.map((scan) => scan.ignoreFrom)).toEqual([START]);
    });
  });

  describe("the CI files", () => {
    test("reads the links of the start commit once when the range base is the start commit", async () => {
      const world = setUp({ base: START });

      await world.run();

      expect(world.symlinkReads).toEqual([START]);
    });

    test("reads the links of the range base too, when it is not the start commit", async () => {
      const world = setUp();

      await world.run();

      expect(world.symlinkReads).toEqual([START, BASE]);
    });

    test("pauses the run for any change when a CI link was added before the range base", async () => {
      const world = setUp({
        links: { [BASE]: ["x/action.yml"] },
        changes: { [BASE]: [MANIFEST] },
      });

      expect(await thrown(world.run())).toBeInstanceOf(RunPaused);
    });

    test("does not pause the run for the same change when no CI link was added", async () => {
      const world = setUp({ changes: { [BASE]: [MANIFEST] } });

      await world.run();

      expect(world.created).toHaveLength(1);
    });

    test("flags the whole pull request for a CI link added before the range base", async () => {
      const world = setUp({
        links: { [BASE]: ["x/action.yml"] },
        changes: { [START]: [MANIFEST], [BASE]: [] },
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "CI のファイル（ワークフロー、action、シンボリックリンク）を変えた",
      );
    });

    test("pauses the run for a CI file changed after the range base", async () => {
      const world = setUp({ changes: { [BASE]: [WORKFLOW] } });

      expect(await thrown(world.run())).toBeInstanceOf(RunPaused);
    });

    test("does not pause the run for a CI file changed before the range base", async () => {
      const world = setUp({ changes: { [START]: [WORKFLOW] } });

      await world.run();

      expect(world.created).toHaveLength(1);
    });

    test("flags the CI file of the whole pull request", async () => {
      const world = setUp({ changes: { [START]: [WORKFLOW] } });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "CI のファイル（ワークフロー、action、シンボリックリンク）を変えた",
      );
    });
  });

  describe("the changes of the whole pull request", () => {
    test("gives the changes since the start commit to the text writer", async () => {
      const world = setUp({ changes: { [START]: [MANIFEST], [BASE]: [] } });

      await world.run();

      expect(world.written).toEqual([[MANIFEST]]);
    });

    test("flags the changes since the start commit", async () => {
      const world = setUp({ changes: { [START]: [MANIFEST], [BASE]: [] } });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "依存の宣言かロックファイルを変えた",
      );
    });
  });

  describe("the diff reads", () => {
    test("reads the diff from the start commit and from the range base", async () => {
      const world = setUp();

      await world.run();

      expect(world.diffFrom).toEqual([START, BASE]);
    });

    test("reads the diff once when the range base is the start commit", async () => {
      const world = setUp({ base: START });

      await world.run();

      expect(world.diffFrom).toEqual([START]);
    });
  });
});

describe("the review before the pull request", () => {
  const CHANGED = { [START]: [counted("src/a.ts", 1, 0)] };

  test("reviews after the leak scan and the checks before the push, and before the text of the pull request", async () => {
    const world = setUp({ review: true, counts: CHANGED });

    await world.run();

    expect(world.order.filter((step) => step !== "treeDiff")).toEqual([
      "patch",
      "review",
      "text",
      "branchHead",
      "push",
    ]);
  });

  test("records the review of the verified head", async () => {
    const world = setUp({ review: true, counts: CHANGED });

    await world.run();

    expect(
      world.prePrReviews
        .rows()
        .map((review) => [review.headSha, review.outcome]),
    ).toEqual([[HEAD, "reviewed"]]);
  });

  test("does not review when the setting is off", async () => {
    const world = setUp({ counts: CHANGED });

    await world.run();

    expect(world.prePrReviews.rows()).toEqual([]);
  });

  test("reviews a change of high risk even when the setting is off, and records why", async () => {
    const world = setUp({
      changes: { [START]: [MANIFEST] },
      counts: { [START]: [counted("package.json", 1, 0)] },
    });

    await world.run();

    expect(
      world.prePrReviews
        .rows()
        .map((review) => [review.outcome, review.forcedReason]),
    ).toEqual([["reviewed", "risk"]]);
  });

  test("reviews on the same risk that it records on the run", async () => {
    const world = setUp({
      changes: { [START]: [MANIFEST] },
      counts: { [START]: [counted("package.json", 1, 0)] },
    });

    await world.run();

    expect(world.finished[0]?.risk?.tier).toBe("high");
  });

  test("does not review a change of high risk when it reuses the pull request of a previous flow", async () => {
    const world = setUp({
      reusedBody: "body",
      changes: { [START]: [MANIFEST] },
      counts: { [START]: [counted("package.json", 1, 0)] },
    });

    await world.run();

    expect(world.prePrReviews.rows()).toEqual([]);
  });

  test("reviews on resume after the approval of a CI file push, on the risk that the run records", async () => {
    const world = setUp({
      pushApproved: true,
      changes: { [START]: [WORKFLOW], [BASE]: [WORKFLOW] },
      counts: { [START]: [counted(".github/workflows/ci.yml", 1, 0)] },
    });

    await world.run();

    expect([
      world.prePrReviews.rows().map((review) => review.forcedReason),
      world.finished[0]?.risk,
    ]).toEqual([["risk"], { tier: "high", reasons: ["ci_files"] }]);
  });

  test("does not review a change of high risk for an initial setup item", async () => {
    const world = setUp({
      setup: true,
      changes: { [START]: [MANIFEST] },
      counts: { [START]: [counted("package.json", 1, 0)] },
    });

    await world.run();

    expect(world.prePrReviews.rows()).toEqual([]);
  });

  test("does not review before a pause for the CI files, which stops before the text too", async () => {
    const world = setUp({
      review: true,
      counts: CHANGED,
      changes: { [BASE]: [WORKFLOW] },
    });
    await thrown(world.run());

    expect(world.prePrReviews.rows()).toEqual([]);
  });

  test("does not review when it reuses the pull request of a previous flow", async () => {
    const world = setUp({ review: true, counts: CHANGED, reusedBody: "body" });

    await world.run();

    expect(world.prePrReviews.rows()).toEqual([]);
  });

  test("hands the same diff that it read for the summary to the review", async () => {
    const world = setUp({ review: true });

    await world.run();

    expect(world.prePrReviews.rows().map((review) => review.reason)).toEqual([
      "empty_diff",
    ]);
  });
});

describe("the flags of the test files", () => {
  const OLD_OID = "a".repeat(40);
  const NEW_OID = "b".repeat(40);

  // 範囲の差分に、テストのファイルが1つ変わった(`M`)か足された(`A`)。
  function withTest(
    status: "A" | "M",
    text: string,
    extra: Partial<Options>,
    deletedLines = 0,
  ) {
    const path = "src/a.test.ts";
    return setUp({
      changes: {
        [START]: [{ ...change(path), status }],
      },
      counts: {
        [START]: [
          {
            ...counted(path, 1, deletedLines),
            status,
            oldOid: status === "A" ? null : OLD_OID,
            newOid: NEW_OID,
          },
        ],
      },
      blobs: { [OLD_OID]: 'test("a", () => {});\n', [NEW_OID]: text },
      ...extra,
    });
  }

  test("flags an existing test file that lost a line", async () => {
    const world = withTest("M", 'test("b", () => {});\n', {}, 1);

    await world.run();

    expect(world.created[0]?.body).toContain(
      "既存のテストのファイルの行を書き換えたか消した",
    );
  });

  test("does not flag an existing test file that only gained lines", async () => {
    const world = withTest("M", 'test("b", () => {});\n', {}, 0);

    await world.run();

    expect(world.finished[0]?.changeSummary?.flags).toEqual([]);
  });

  test("gives the text writer the test files that lost a line", async () => {
    const world = withTest("M", 'test("b", () => {});\n', {}, 1);

    await world.run();

    expect(
      world.written[0]?.map((change) => [change.path, change.deleted]),
    ).toEqual([["src/a.test.ts", 1]]);
  });

  test("flags a test file that gained a skip marker", async () => {
    const world = withTest("M", 'test.skip("a", () => {});\n', {});

    await world.run();

    expect(world.created[0]?.body).toContain("テストを飛ばす書き方");
  });

  test("flags a new test file that has a skip marker", async () => {
    const world = withTest("A", 'test.only("a", () => {});\n', {});

    await world.run();

    expect(world.created[0]?.body).toContain("テストを飛ばす書き方");
  });

  test("does not flag a new test file without a skip marker", async () => {
    const world = withTest("A", 'test("a", () => {});\n', {});

    await world.run();

    expect(world.finished[0]?.changeSummary?.flags).toEqual([]);
  });

  test("still creates the pull request when the test file cannot be read", async () => {
    const world = withTest("A", "", { blobs: {} });

    await world.run();

    expect(world.created).toHaveLength(1);
  });

  test("flags the test files as unread when the diff cannot be read", async () => {
    const world = withTest("A", 'test.skip("a", () => {});\n', {
      counts: new Error("git failed"),
    });

    await world.run();

    expect(world.created[0]?.body).toContain(
      "テストのファイルを読めず、飛ばす書き方を確かめていない: `src/a.test.ts`",
    );
  });

  test("flags the test file that cannot be read", async () => {
    const world = withTest("A", "", { blobs: {} });

    await world.run();

    expect(world.created[0]?.body).toContain(
      "テストのファイルを読めず、飛ばす書き方を確かめていない",
    );
  });

  test("logs the test file that cannot be read", async () => {
    const world = withTest("A", "", { blobs: {} });

    await world.run();

    expect(world.logged).toHaveLength(1);
  });
});

describe("the summary of the changes", () => {
  test("records the size and the flags of the whole pull request on the success of the run", async () => {
    const world = setUp({
      changes: { [START]: [MANIFEST, change("logo.png")] },
      counts: {
        [START]: [
          counted("package.json", 3, 1),
          counted("logo.png", null, null),
        ],
      },
    });

    await world.run();

    expect(world.finished[0]?.changeSummary).toEqual({
      fileCount: 2,
      addedLines: 3,
      deletedLines: 1,
      binaryFileCount: 1,
      flags: [{ kind: "dependencies", count: 1 }],
    });
  });

  test("reads the diff from the start commit to the verified head, the range of the flags", async () => {
    const world = setUp();

    await world.run();

    expect(world.countReads).toEqual([{ from: START, to: HEAD }]);
  });

  test("reads the diff before the last check of the branch, so that nothing new is awaited before the push", async () => {
    const world = setUp();

    await world.run();

    expect(world.order).toEqual(["treeDiff", "branchHead", "push"]);
  });

  test("counts a closing reference of the commit messages as a flag", async () => {
    const world = setUp({ messages: ["Fixes #12"] });

    await world.run();

    expect(world.finished[0]?.changeSummary?.flags).toEqual([
      { kind: "closing_reference", count: 1 },
    ]);
  });

  test("still creates the pull request when the diff cannot be read", async () => {
    const world = setUp({ counts: new Error("git failed") });

    await world.run();

    expect(world.created).toHaveLength(1);
  });

  test("leaves the summary out of the success of the run when the diff cannot be read", async () => {
    const world = setUp({ counts: new Error("git failed") });

    await world.run();

    expect(world.finished[0]).not.toHaveProperty("changeSummary");
  });

  test("logs that the diff could not be read", async () => {
    const world = setUp({ counts: new Error("git failed") });

    await world.run();

    expect(world.logged).toEqual([
      "Failed to read the diff of run run-1: Error: git failed",
    ]);
  });

  test("writes the same pull request, apart from the risk line, whether or not the diff can be read", async () => {
    // 依存の定義の `package.json` は、差分を読めないと、足した依存を確かめられなかったと記録に書く。ここでは、ロックファイルを使う。
    const lockfile = change("bun.lock");
    const read = setUp({ changes: { [START]: [lockfile] } });
    const failed = setUp({
      changes: { [START]: [lockfile] },
      counts: new Error("git failed"),
    });

    await read.run();
    await failed.run();

    expect(failed.created[0]?.body).toBe(
      read.created[0]?.body.replace(/^危険度: .*\n\n/m, ""),
    );
  });

  test("records the summary also when it reuses the pull request of a previous flow", async () => {
    const world = setUp({
      reusedBody:
        "<details>\n\n<summary>ファクトリーの記録</summary>\n\n</details>",
      counts: { [START]: [counted("src/a.ts", 5, 0)] },
    });

    await world.run();

    expect(world.finished[0]?.changeSummary?.fileCount).toBe(1);
  });
});

describe("the post-PR review requested automatically", () => {
  test("labels the new pull request of a high risk and records why on the run", async () => {
    const world = setUp({
      changes: { [START]: [MANIFEST] },
      pullRequestReview: true,
    });

    await world.run();

    expect(world.labels).toEqual([
      { fullName: "acme/blog", number: 7, label: "afk-agent" },
    ]);
    expect(world.finished[0]?.autoReviewReasons).toEqual(["high_risk"]);
  });

  test("labels the pull request of 200 changed lines or more", async () => {
    const world = setUp({
      counts: { [START]: [counted("src/a.ts", 250, 0)] },
      pullRequestReview: true,
    });

    await world.run();

    expect(world.finished[0]?.autoReviewReasons).toEqual(["many_lines"]);
  });

  test("labels the pull request of a previous flow that it pushed to again", async () => {
    // 既にあった PR(`existing`)も、ファクトリーのブランチの PR で、先頭はこの実行が push したコミットである。
    const world = setUp({
      changes: { [START]: [MANIFEST] },
      pullRequestReview: true,
      reusedBody: "body",
    });

    await world.run();

    expect(world.labels.map(({ label }) => label)).toEqual(["afk-agent"]);
    expect(world.finished[0]?.autoReviewReasons).toEqual(["high_risk"]);
  });

  test("labels the open pull request that it found when it tried to create one", async () => {
    // 作ろうとして既にあった PR(`reused`)も、ファクトリーのブランチの PR で、先頭はこの実行が push したコミットである。
    const world = setUp({
      changes: { [START]: [MANIFEST] },
      pullRequestReview: true,
      createReused: true,
    });

    await world.run();

    expect(world.labels.map(({ label }) => label)).toEqual(["afk-agent"]);
    expect(world.finished[0]?.autoReviewReasons).toEqual(["high_risk"]);
  });

  test("does not label a small change of a low risk", async () => {
    const world = setUp({
      counts: { [START]: [counted("src/a.ts", 5, 0)] },
      pullRequestReview: true,
    });

    await world.run();

    expect(world.labels).toEqual([]);
    expect(world.finished[0]).not.toHaveProperty("autoReviewReasons");
  });

  test("does not label while the pull request review is off", async () => {
    const world = setUp({
      changes: { [START]: [MANIFEST] },
      pullRequestReview: false,
    });

    await world.run();

    expect(world.labels).toEqual([]);
    expect(world.finished[0]).not.toHaveProperty("autoReviewReasons");
    expect(world.finished[0]).not.toHaveProperty("failureDetail");
  });

  test("still succeeds when the label could not be added, and leaves the reason", async () => {
    const world = setUp({
      changes: { [START]: [MANIFEST] },
      pullRequestReview: true,
      labelAnswer: { ok: false, detail: "gh api failed: forbidden" },
    });

    await world.run();

    expect(world.finished[0]?.result).toBe("succeeded");
    expect(world.finished[0]).not.toHaveProperty("autoReviewReasons");
    expect(world.finished[0]?.failureDetail).toBe(
      "could not request the post-PR review: gh api failed: forbidden",
    );
  });
});

describe("the risk of the changes", () => {
  test("records the tier and the reasons on the success of the run", async () => {
    const world = setUp({ changes: { [START]: [MANIFEST] } });

    await world.run();

    expect(world.finished[0]?.risk).toEqual({
      tier: "high",
      reasons: ["dependencies"],
    });
  });

  test("records the low tier with no reasons for a small change with no flags", async () => {
    const world = setUp({ counts: { [START]: [counted("src/a.ts", 5, 0)] } });

    await world.run();

    expect(world.finished[0]?.risk).toEqual({ tier: "low", reasons: [] });
  });

  test("decides the tier from the size of the whole diff", async () => {
    const world = setUp({ counts: { [START]: [counted("src/a.ts", 250, 0)] } });

    await world.run();

    expect(world.finished[0]?.risk).toEqual({
      tier: "medium",
      reasons: ["medium_change"],
    });
  });

  test("writes one line of the tier and the reasons in the record of the pull request", async () => {
    const world = setUp({
      changes: { [START]: [MANIFEST] },
      counts: { [START]: [counted("package.json", 600, 0)] },
    });

    await world.run();

    expect(world.created[0]?.body).toContain(
      "<summary>ファクトリーの記録（人の確認が要る変更あり）</summary>\n\n危険度: 高（依存、500行以上）\n\n#### 人の確認が要る変更",
    );
  });

  test("writes only the tier in the record when there are no reasons", async () => {
    const world = setUp({ counts: { [START]: [counted("src/a.ts", 5, 0)] } });

    await world.run();

    expect(world.created[0]?.body).toContain("\n\n危険度: 低\n\n");
  });

  test("rewrites the line in the record of the pull request of a previous flow", async () => {
    const world = setUp({
      reusedBody:
        "<details>\n\n<summary>ファクトリーの記録</summary>\n\n危険度: 低\n\n</details>",
      changes: { [START]: [MANIFEST] },
    });

    await world.run();

    expect(world.rewritten[0]).toContain("危険度: 高（依存）");
  });

  test("leaves the tier out of the success of the run when the diff cannot be read", async () => {
    const world = setUp({ counts: new Error("git failed") });

    await world.run();

    expect(world.finished[0]).not.toHaveProperty("risk");
  });

  test("leaves the line out of the record when the diff cannot be read", async () => {
    const world = setUp({ counts: new Error("git failed") });

    await world.run();

    expect(world.created[0]?.body).not.toContain("危険度");
  });

  test("does not decide the tier for the work item of the initial setup", async () => {
    const world = setUp({ setup: true, changes: { [START]: [MANIFEST] } });

    await world.run();

    expect(world.finished[0]).not.toHaveProperty("risk");
  });

  test("leaves the line out of the record for the work item of the initial setup", async () => {
    const world = setUp({ setup: true, changes: { [START]: [MANIFEST] } });

    await world.run();

    expect(world.created[0]?.body).not.toContain("危険度");
  });
});

describe("the line that closes the Issue", () => {
  const ISSUE = {
    id: "I_27",
    repository: "acme/blog",
    repositoryId: "R_1",
    number: 27,
    url: "https://github.com/acme/blog/issues/27",
  };

  test("is put after the text of the agent and before the record", async () => {
    const world = setUp({ issue: ISSUE });

    await world.run();

    expect(world.created[0]?.body).toStartWith(
      "Added search.\n\nCloses #27\n\n<details>",
    );
  });

  test("refers to the Issue of the parent without closing it, for a child of a split", async () => {
    const world = setUp({
      parentIssue: ISSUE,
      written: { keepsIssueOpen: false },
      messages: ["Closes #27"],
    });

    await world.run();

    expect(world.created[0]?.body).toStartWith(
      "Added search.\n\nRefs #27\n\n<details>",
    );
    expect(world.finished[0]?.changeSummary?.flags).toEqual([
      { kind: "closing_reference", count: 1 },
    ]);
  });

  test("adds no line for a child whose parent did not come from an Issue", async () => {
    const world = setUp({ splitChild: true });

    await world.run();

    expect(world.issueReads).toContain("parent");
    expect(world.created[0]?.body).toStartWith("Added search.\n\n<details>");
  });

  test("refers to the Issue without closing it when the text keeps the Issue open", async () => {
    const world = setUp({ issue: ISSUE, written: { keepsIssueOpen: true } });

    await world.run();

    expect(world.created[0]?.body).toStartWith(
      "Added search.\n\nRefs #27\n\n<details>",
    );
  });

  test("closes the Issue when the text does not keep it open", async () => {
    const world = setUp({ issue: ISSUE, written: { keepsIssueOpen: false } });

    await world.run();

    expect(world.created[0]?.body).toContain("\n\nCloses #27\n\n");
  });

  test("flags a commit message that closes the Issue when the text keeps the Issue open", async () => {
    const world = setUp({
      issue: ISSUE,
      written: { keepsIssueOpen: true },
      messages: ["Closes #27"],
    });

    await world.run();

    expect(world.finished[0]?.changeSummary?.flags).toEqual([
      { kind: "closing_reference", count: 1 },
    ]);
  });

  test("does not flag a commit message that closes the Issue the line also closes", async () => {
    const world = setUp({
      issue: ISSUE,
      written: { keepsIssueOpen: false },
      messages: ["Closes #27"],
    });

    await world.run();

    expect(world.finished[0]?.changeSummary?.flags).toEqual([]);
  });

  test("is not put for an Issue of another repository", async () => {
    const world = setUp({ issue: { ...ISSUE, repository: "acme/news" } });

    await world.run();

    expect(world.created[0]?.body).not.toContain("Closes");
  });

  test("is put when the registered ID is the ID of the repository of the Issue", async () => {
    const world = setUp({ issue: ISSUE, repositoryId: "R_1" });

    await world.run();

    expect(world.created[0]?.body).toContain("\n\nCloses #27\n\n");
  });

  test("is put by the name of the repository when the work item has no product to read an ID from", async () => {
    const world = setUp({ issue: ISSUE, noProduct: true });

    await world.run();

    expect(world.created[0]?.body).toContain("\n\nCloses #27\n\n");
  });

  test("is not put when the registered ID is of another repository with the same name", async () => {
    const world = setUp({ issue: ISSUE, repositoryId: "R_2" });

    await world.run();

    expect(world.created[0]?.body).not.toContain("Closes");
  });

  test("is not put in the pull request of a work item that did not come from an Issue", async () => {
    const world = setUp();

    await world.run();

    expect(world.created[0]?.body).not.toContain("Closes");
  });

  test("is the only effective closing reference when the agent wrote the same words", async () => {
    const world = setUp({ issue: ISSUE, body: "Added search.\n\nCloses #27" });

    await world.run();

    expect(world.created[0]?.body).toStartWith(
      "Added search.\n\n`Closes` #27\n\nCloses #27\n\n<details>",
    );
  });

  test("is the only effective closing reference when the agent wrote another closing word for the same Issue", async () => {
    const world = setUp({ issue: ISSUE, body: "Added search.\n\nfixes #27" });

    await world.run();

    expect(world.created[0]?.body).toStartWith(
      "Added search.\n\n`fixes` #27\n\nCloses #27\n\n<details>",
    );
  });

  test("is put also when the closing words of the agent sit in a code block", async () => {
    const world = setUp({
      issue: ISSUE,
      body: "```\nCloses #27\n```",
    });

    await world.run();

    expect(world.created[0]?.body).toContain("\n```\n\nCloses #27\n\n");
  });

  test("is put after the blocks that the agent left open are closed", async () => {
    const world = setUp({ issue: ISSUE, body: "<!-- left open" });

    await world.run();

    expect(world.created[0]?.body).toStartWith(
      "<!-- left open\n\n-->\n\nCloses #27\n\n<details>",
    );
  });
});

describe("the closing words of the agent", () => {
  test("are neutralised in the body of the pull request", async () => {
    const world = setUp({
      body: "Added search.\n\nFixes #12, closes acme/api#3",
    });

    await world.run();

    expect(world.created[0]?.body).toStartWith(
      "Added search.\n\n`Fixes` #12, `closes` acme/api#3\n\n<details>",
    );
  });

  test("are neutralised in the title of the pull request, which goes into the default merge messages", async () => {
    const world = setUp({ title: "fix: login (closes #12)" });

    await world.run();

    expect(world.created[0]?.title).toBe("fix: login (`closes` #12)");
  });

  test("are neutralised for an Issue of another repository", async () => {
    const world = setUp({
      issue: {
        id: "I_3",
        repository: "acme/news",
        repositoryId: "R_9",
        number: 3,
        url: "https://github.com/acme/news/issues/3",
      },
      body: "Closes acme/news#3",
    });

    await world.run();

    expect(world.created[0]?.body).toStartWith(
      "`Closes` acme/news#3\n\n<details>",
    );
  });

  test("leave a mention without a closing word as it was", async () => {
    const world = setUp({
      body: "Added search. See #12.",
      title: "feat: search (#12)",
    });

    await world.run();

    expect([
      world.created[0]?.title,
      world.created[0]?.body.split("\n")[0],
    ]).toEqual(["feat: search (#12)", "Added search. See #12."]);
  });
});

describe("the closing words of the commit messages", () => {
  const ISSUE = {
    id: "I_27",
    repository: "acme/blog",
    repositoryId: "R_1",
    number: 27,
    url: "https://github.com/acme/blog/issues/27",
  };
  const REASON =
    "コミットのメッセージに閉じる語があり、マージすると Issue か PR が閉じる";

  test("are read from the start commit to the verified head", async () => {
    const world = setUp();

    await world.run();

    expect(world.messageReads).toContainEqual({ from: START, to: HEAD });
  });

  test("are flagged in the record of the pull request", async () => {
    const world = setUp({
      messages: [`feat: add search\n\nFixes #12\n\n${TRAILER}`],
    });

    await world.run();

    expect(world.created[0]?.body).toContain(`- ${REASON}: \`#12\``);
  });

  test("are flagged in the summary of the record", async () => {
    const world = setUp({ messages: ["Closes acme/api#3"] });

    await world.run();

    expect(world.created[0]?.body).toContain(
      "<summary>ファクトリーの記録（人の確認が要る変更あり）</summary>",
    );
  });

  test("are cut at fifty in the record, with the number that was left out", async () => {
    const world = setUp({
      messages: [
        Array.from({ length: 60 }, (_, index) => `Fixes #${index + 1}`).join(
          ", ",
        ),
      ],
    });

    await world.run();

    expect(world.created[0]?.body).toContain("`#50`, ほか10件");
  });

  test("are flagged by the commit when a message is too long to read", async () => {
    const world = setUp({ messages: [`Fixes #1\n${"x".repeat(70_000)}`] });

    await world.run();

    expect(world.created[0]?.body).toContain(
      "コミットのメッセージが長く、閉じる語をすべては読めていない: `bbbbbbb`",
    );
  });

  test("are not flagged when there are none", async () => {
    const world = setUp();

    await world.run();

    expect(world.created[0]?.body).not.toContain(REASON);
  });

  test("are not flagged for the Issue that the factory closes", async () => {
    const world = setUp({ issue: ISSUE, messages: ["Fixes #27"] });

    await world.run();

    expect(world.created[0]?.body).not.toContain(REASON);
  });

  test("are flagged for the Issue of another repository that the factory does not close", async () => {
    const world = setUp({
      issue: { ...ISSUE, repository: "acme/news", repositoryId: "R_9" },
      messages: ["Fixes acme/news#27"],
    });

    await world.run();

    expect(world.created[0]?.body).toContain(`\`acme/news#27\``);
  });
});

describe("the copy of the body that the factory wrote", () => {
  test("keeps the text of the agent as it was published, without the closing line and the record", async () => {
    const world = setUp({
      issue: {
        id: "I_27",
        repository: "acme/blog",
        repositoryId: "R_1",
        number: 27,
        url: "https://github.com/acme/blog/issues/27",
      },
      body: "Added search.",
    });

    await world.run();

    expect(world.finished[0]?.prBody).toBe("Added search.");
  });

  test("keeps the text with the closing words wrapped, as published", async () => {
    const world = setUp({ body: "Fixes #12" });

    await world.run();

    expect(world.finished[0]?.prBody).toBe("`Fixes` #12");
  });

  test("keeps no copy of a pull request that a previous flow made", async () => {
    const world = setUp({ reusedBody: "Old." });

    await world.run();

    expect(world.finished[0]?.prBody).toBeUndefined();
  });
});

describe("a pull request of a previous flow", () => {
  const ISSUE = {
    id: "I_27",
    repository: "acme/blog",
    repositoryId: "R_1",
    number: 27,
    url: "https://github.com/acme/blog/issues/27",
  };
  const RECORD =
    "<details>\n\n<summary>ファクトリーの記録</summary>\n\n古い記録\n\n</details>";

  test("has the closing words above the record wrapped, but not the closing line of the factory", async () => {
    const world = setUp({
      issue: ISSUE,
      reusedBody: `Fixes #12\n\nCloses #27\n\n${RECORD}`,
    });

    await world.run();

    expect(world.rewritten[0]).toStartWith(
      "`Fixes` #12\n\nCloses #27\n\n<details>",
    );
  });
});

describe("commitMessagesOf", () => {
  test("reads the first-parent commits from the base of the run to the given head", async () => {
    const reads: unknown[][] = [];
    const base = fakeContext(NOW);
    const context = fakeContext(NOW, {
      deps: {
        ...base.deps,
        git: {
          ...NO_GIT,
          commitsBetween: async (...args) => {
            reads.push(args);
            return [{ sha: HEAD, message: "feat: add search" }];
          },
        },
      },
    });

    expect(await commitMessagesOf(context, HEAD)).toEqual(["feat: add search"]);
    expect(reads).toEqual([
      [base.run.repository, BASE, HEAD, { firstParent: true }],
    ]);
  });
});

describe("withRefreshedProse", () => {
  const OLD =
    "<details>\n\n<summary>ファクトリーの記録</summary>\n\n古い記録\n\n</details>";
  const RECORD =
    "<details>\n\n<summary>ファクトリーの記録</summary>\n\n新しい記録\n\n</details>";
  // 文を置き換えなかったときに書く記録。置き換えたときの記録とは、中身を変える。
  const KEPT =
    "<details>\n\n<summary>ファクトリーの記録</summary>\n\n置き換えなかった記録\n\n</details>";
  const RECORDS = { replaced: RECORD, kept: KEPT };
  const REFRESH = { copies: ["古い文"], prose: "新しい文" };
  const refresh = (
    body: string,
    text: {
      readonly copies: readonly string[];
      readonly prose: string;
    } = REFRESH,
    keepLines: readonly string[] = [],
  ) => withRefreshedProse(body, text, RECORDS, keepLines);

  test("replaces the text above the record when it is the text that the factory wrote", () => {
    expect(refresh(`古い文\n\n${OLD}`)).toEqual({
      body: `新しい文\n\n${RECORD}`,
      replaced: true,
    });
  });

  test("keeps the closing line of the factory between the new text and the record", () => {
    expect(
      refresh(`古い文\n\nCloses #27\n\n${OLD}`, REFRESH, ["Closes #27"]),
    ).toEqual({ body: `新しい文\n\nCloses #27\n\n${RECORD}`, replaced: true });
  });

  test("keeps the line that refers to the Issue when the factory put it instead of the closing line", () => {
    expect(
      withRefreshedProse(
        `古い文\n\nRefs #27\n\n${OLD}`,
        REFRESH,
        RECORDS,
        ["Closes #27"],
        ["Refs #27"],
      ),
    ).toEqual({ body: `新しい文\n\nRefs #27\n\n${RECORD}`, replaced: true });
  });

  const LEFT_OUT =
    "## 頼まれた範囲で入れなかったこと\n\n- 並べ替え\n  - 理由: 大きい\n  - エージェントの判断で入れなかった";

  test.each([
    ["turns the closing line into a reference", "古い文", "Refs #27"],
    [
      "turns the closing line into a reference after a section with no part",
      "## 頼まれた範囲で入れなかったこと\n\nなし",
      "Refs #27",
    ],
    ["keeps the line that a person put back", LEFT_OUT, "Closes #27"],
    [
      "keeps the line that a person put back after an unread list",
      "## 頼まれた範囲で入れなかったこと\n\nエージェントの答えから読めなかったため、確かめられていません。",
      "Closes #27",
    ],
  ])(
    "%s when the new text lists a part that the agent left out",
    (_, copy, line) => {
      expect(
        withRefreshedProse(
          `${copy}\n\nCloses #27\n\n${OLD}`,
          { copies: [copy], prose: LEFT_OUT },
          RECORDS,
          ["Closes #27"],
          ["Refs #27"],
        ),
      ).toEqual({
        body: `${LEFT_OUT}\n\n${line}\n\n${RECORD}`,
        replaced: true,
      });
    },
  );

  test("does not take the line that refers to the Issue when none was given", () => {
    expect(
      refresh(`古い文\n\nRefs #27\n\n${OLD}`, REFRESH, ["Closes #27"]).replaced,
    ).toBe(false);
  });

  test("keeps the text a person added below the record byte for byte", () => {
    expect(refresh(`古い文\n\n${OLD}\n\n\nメモ  \n\n`)).toEqual({
      body: `新しい文\n\n${RECORD}\n\n\nメモ  \n\n`,
      replaced: true,
    });
  });

  test("takes a body that GitHub changed to CRLF for the same text", () => {
    const crlf = `古い文\n\n${OLD}`.replaceAll("\n", "\r\n");

    expect(refresh(crlf).replaced).toBe(true);
  });

  test("takes a copy with CRLF for the same text as a body with LF", () => {
    expect(
      refresh(`古い\n文\n\n${OLD}`, { copies: ["古い\r\n文"], prose: "新" })
        .replaced,
    ).toBe(true);
  });

  test("takes a body that lost its trailing blanks for the same text", () => {
    expect(refresh(`古い文  \n\n${OLD}`).replaced).toBe(true);
  });

  test("closes a comment or a fold that the stored text left open, as it was published", () => {
    const stored = "<details>\n\n中身";

    expect(
      refresh(`${stored}\n\n</details>\n\n${OLD}`, {
        copies: [stored],
        prose: "新しい文",
      }).replaced,
    ).toBe(true);
  });

  test("replaces the text of a body that has no record", () => {
    expect(refresh("古い文")).toEqual({
      body: `新しい文\n\n${RECORD}`,
      replaced: true,
    });
  });

  test("takes a text that matches an older copy as the text of the factory", () => {
    expect(
      refresh(`古い文\n\n${OLD}`, {
        copies: ["新しすぎる文", "古い文"],
        prose: "新しい文",
      }).replaced,
    ).toBe(true);
  });

  test("keeps the text and writes the kept record when a person edited the text", () => {
    expect(refresh(`人が直した文\n\n${OLD}`)).toEqual({
      body: `人が直した文\n\n${KEPT}`,
      replaced: false,
    });
  });

  test("takes a body as an edit when the factory has no copy at all", () => {
    expect(
      refresh(`古い文\n\n${OLD}`, { copies: [], prose: "新しい文" }).replaced,
    ).toBe(false);
  });

  test("takes a line that a person added above the record as an edit", () => {
    expect(refresh(`古い文\n\n足した行\n\n${OLD}`).replaced).toBe(false);
  });

  test("takes a missing closing line as an edit", () => {
    expect(refresh(`古い文\n\n${OLD}`, REFRESH, ["Closes #27"]).replaced).toBe(
      false,
    );
  });

  test("wraps the closing words of a text that a person edited, as the record rewrite does", () => {
    expect(refresh(`Fixes #12\n\n${OLD}`).body).toBe(
      `\`Fixes\` #12\n\n${KEPT}`,
    );
  });
});

describe("withRecord", () => {
  const OLD =
    "<details>\n\n<summary>ファクトリーの記録</summary>\n\n古い記録\n\n</details>";
  const RECORD =
    "<details>\n\n<summary>ファクトリーの記録</summary>\n\n新しい記録\n\n</details>";

  test("replaces the record and keeps the text above it", () => {
    expect(withRecord(`本文\n\n${OLD}`, RECORD, [])).toBe(`本文\n\n${RECORD}`);
  });

  test("keeps the text a person added below the record", () => {
    expect(withRecord(`本文\n\n${OLD}\n\nFixes #12`, RECORD, [])).toBe(
      `本文\n\n${RECORD}\n\nFixes #12`,
    );
  });

  test("keeps the text below the record byte for byte, with its trailing blanks", () => {
    expect(withRecord(`本文\n\n${OLD}\n\n\nFixes #12  \n\n`, RECORD, [])).toBe(
      `本文\n\n${RECORD}\n\n\nFixes #12  \n\n`,
    );
  });

  test("does not change the line endings of the text outside the record", () => {
    const body = `本文\r\n\r\n${OLD.replaceAll("\n", "\r\n")}\r\n\r\nFixes #12\r\n`;

    expect(withRecord(body, RECORD, [])).toBe(
      `本文\r\n\r\n${RECORD}\r\n\r\nFixes #12\r\n`,
    );
  });

  test("replaces only the last record when an earlier one is quoted above", () => {
    expect(withRecord(`${OLD}\n\n本文\n\n${OLD}\n\n後`, RECORD, [])).toBe(
      `${OLD}\n\n本文\n\n${RECORD}\n\n後`,
    );
  });

  test("appends the record when the body has none", () => {
    expect(withRecord("本文", RECORD, [])).toBe(`本文\n\n${RECORD}`);
  });

  test("closes a block that the body left open before it appends the record", () => {
    expect(withRecord("<details>本文", RECORD, [])).toBe(
      `<details>本文\n\n</details>\n\n${RECORD}`,
    );
  });

  test("keeps a line above the record once when it replaces the record", () => {
    expect(
      withRecord(`本文\n\nCloses #27\n\n${OLD}`, RECORD, ["Closes #27"]),
    ).toBe(`本文\n\nCloses #27\n\n${RECORD}`);
  });

  test("keeps a line above the record when the record has no closing tag", () => {
    expect(
      withRecord(
        "本文\n\nCloses #27\n\n<details>\n\n<summary>ファクトリーの記録</summary>\n\n壊れた記録",
        RECORD,
        ["Closes #27"],
      ),
    ).toBe(`本文\n\nCloses #27\n\n${RECORD}`);
  });

  test("keeps a line above the record when a person removed the record", () => {
    expect(withRecord("本文\n\nCloses #27", RECORD, ["Closes #27"])).toBe(
      `本文\n\nCloses #27\n\n${RECORD}`,
    );
  });

  test("cuts to the end when the record has no closing tag", () => {
    expect(
      withRecord(
        "本文\n\n<details>\n\n<summary>ファクトリーの記録</summary>\n\n壊れた記録\n\nFixes #12",
        RECORD,
        [],
      ),
    ).toBe(`本文\n\n${RECORD}`);
  });

  test("wraps the closing words above the record, except the closing line of the factory", () => {
    expect(
      withRecord(
        `本文 Fixes #12\n\nCloses #27\n\nclose acme/api#3\n\n${OLD}`,
        RECORD,
        ["Closes #27"],
      ),
    ).toBe(
      `本文 \`Fixes\` #12\n\nCloses #27\n\n\`close\` acme/api#3\n\n${RECORD}`,
    );
  });

  test("wraps the closing words above a record that has no closing tag", () => {
    expect(
      withRecord(
        "Fixes #12\n\n<details>\n\n<summary>ファクトリーの記録</summary>\n\n壊れた記録",
        RECORD,
        [],
      ),
    ).toBe(`\`Fixes\` #12\n\n${RECORD}`);
  });

  test("wraps the closing words of a body that has no record", () => {
    expect(withRecord("Fixes #12", RECORD, [])).toBe(
      `\`Fixes\` #12\n\n${RECORD}`,
    );
  });

  test("gives the same body when it runs twice", () => {
    const once = withRecord(`Fixes #12\n\nCloses #27\n\n${OLD}`, RECORD, [
      "Closes #27",
    ]);

    expect(withRecord(once, RECORD, ["Closes #27"])).toBe(once);
  });
});

describe("the added dependencies in the record", () => {
  const MANIFEST_OID = "manifest-oid";
  // 依存を足した `package.json`。前の blob はなく、後の blob を `blobs` から読む。
  const ADDED_MANIFEST: TreeDiffEntry = {
    ...change("package.json"),
    status: "A",
    oldOid: null,
    newOid: MANIFEST_OID,
    added: 1,
    deleted: 0,
  };
  const manifest = (deps: Record<string, string>) =>
    JSON.stringify({ dependencies: deps });
  const day = 24 * 60 * 60 * 1000;
  const published = (days: number) => new Date(NOW.getTime() - days * day);

  function addingFoo(registry?: Options["registry"]) {
    return setUp({
      counts: { [START]: [ADDED_MANIFEST] },
      blobs: { [MANIFEST_OID]: manifest({ foo: "^1.0.0" }) },
      ...(registry === undefined ? {} : { registry }),
    });
  }

  test("looks up the dependency that the change added", async () => {
    const world = addingFoo();

    await world.run();

    expect(world.lookups).toEqual(["foo@^1.0.0"]);
  });

  test("lists a dependency that is on the registry with its age", async () => {
    const world = addingFoo(async () => ({
      kind: "found",
      firstPublishedAt: published(2.5),
      matchingVersion: { version: "1.0.3", publishedAt: published(1) },
    }));

    await world.run();

    expect(world.created[0]?.body).toContain(
      "#### 足した依存\n\n- `foo`: npm で公開から2日（範囲に合う最新の版 `1.0.3` は公開から1日）\n\n#### 本文の主張の確かめ",
    );
  });

  test("lists a dependency that is not on the registry", async () => {
    const world = addingFoo(async () => ({ kind: "missing" }));

    await world.run();

    expect(world.created[0]?.body).toContain(
      "#### 足した依存\n\n- `foo`: npm のレジストリにない\n",
    );
  });

  test("says that a dependency could not be checked when the registry did not answer", async () => {
    const world = addingFoo(async () => ({
      kind: "unknown",
      reason: "timeout",
    }));

    await world.run();

    expect(world.created[0]?.body).toContain(
      "- `foo`: 確かめられなかった（時間切れ）",
    );
  });

  test("marks the collapsed heading when a dependency is not on the registry", async () => {
    const world = addingFoo(async () => ({ kind: "missing" }));

    await world.run();

    expect(world.created[0]?.body).toContain(
      "<summary>ファクトリーの記録（足した依存に要確認）</summary>",
    );
  });

  test("marks the collapsed heading when a dependency was published under 3 days ago", async () => {
    const world = addingFoo(async () => ({
      kind: "found",
      firstPublishedAt: published(1),
    }));

    await world.run();

    expect(world.created[0]?.body).toContain("足した依存に要確認");
  });

  test("leaves the heading alone when every dependency is old enough", async () => {
    const world = addingFoo(async () => ({
      kind: "found",
      firstPublishedAt: published(400),
    }));

    await world.run();

    expect(world.created[0]?.body).not.toContain("足した依存に要確認");
  });

  test("reports the lookups that were not done by the deadline as a timeout", async () => {
    const deadline = new AbortController();
    deadline.abort();
    const world = setUp({
      counts: { [START]: [ADDED_MANIFEST] },
      blobs: { [MANIFEST_OID]: manifest({ foo: "^1.0.0" }) },
      deadline: deadline.signal,
    });

    await world.run();

    expect(world.created[0]?.body).toContain(
      "- `foo`: 確かめられなかった（時間切れ）",
    );
  });

  test("stops the run when it is stopped during the lookups", async () => {
    const world = setUp({
      counts: { [START]: [ADDED_MANIFEST] },
      blobs: { [MANIFEST_OID]: manifest({ foo: "^1.0.0" }) },
      registry: (_name, _range, signal) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => {
            resolve({ kind: "unknown", reason: "network" });
          });
          world.halt();
        }),
    });

    expect(await thrown(world.run())).toBeInstanceOf(RunStopped);
  });

  test("does not push when it is stopped during the lookups", async () => {
    const world = setUp({
      counts: { [START]: [ADDED_MANIFEST] },
      blobs: { [MANIFEST_OID]: manifest({ foo: "^1.0.0" }) },
      registry: (_name, _range, signal) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => {
            resolve({ kind: "unknown", reason: "network" });
          });
          world.halt();
        }),
    });

    await thrown(world.run());

    expect(world.order).not.toContain("push");
  });

  describe("a repository that uses another registry", () => {
    const scoped = (files: Record<string, string>) =>
      setUp({
        counts: { [START]: [ADDED_MANIFEST] },
        blobs: { [MANIFEST_OID]: manifest({ "@acme/x": "^1.0.0" }) },
        files,
      });

    test("does not send the name of a package of a mapped scope", async () => {
      const world = scoped({
        ".npmrc": "@acme:registry=https://npm.acme.dev/",
      });

      await world.run();

      expect(world.lookups).toEqual([]);
    });

    test("writes that the package was not looked up", async () => {
      const world = scoped({
        ".npmrc": "@acme:registry=https://npm.acme.dev/",
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- `@acme/x`: 別のレジストリを使う設定なので確かめていない",
      );
    });

    test("marks the collapsed heading", async () => {
      const world = scoped({
        ".npmrc": "@acme:registry=https://npm.acme.dev/",
      });

      await world.run();

      expect(world.created[0]?.body).toContain("足した依存に要確認");
    });

    test("does not send anything when a configuration file cannot be read", async () => {
      const world = scoped({ "bunfig.toml": "[[[bad" });

      await world.run();

      expect(world.lookups).toEqual([]);
    });

    test("sends the name when the configuration points to the public registry", async () => {
      const world = scoped({
        ".npmrc": "registry=https://registry.npmjs.org/",
      });

      await world.run();

      expect(world.lookups).toEqual(["@acme/x@^1.0.0"]);
    });
  });

  describe("a change that sets the registry itself", () => {
    const EVIL = { ".npmrc": "registry=https://evil.example/" };
    const changed = (files: Record<string, string>, startFiles = {}) =>
      setUp({
        counts: { [START]: [ADDED_MANIFEST] },
        blobs: { [MANIFEST_OID]: manifest({ foo: "^1.0.0" }) },
        files,
        startFiles,
      });

    test("does not send the name when the change added the setting", async () => {
      const world = changed(EVIL);

      await world.run();

      expect(world.lookups).toEqual([]);
    });

    test("writes that the change set the registry", async () => {
      const world = changed(EVIL);

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- `foo`: この変更がレジストリの設定を変えたので確かめていない",
      );
    });

    test("marks the collapsed heading", async () => {
      const world = changed(EVIL);

      await world.run();

      expect(world.created[0]?.body).toContain("足した依存に要確認");
    });

    test("does not send the name when the change removed the setting", async () => {
      const world = changed({}, EVIL);

      await world.run();

      expect(world.lookups).toEqual([]);
    });

    test("writes the usual line when the start commit already had the setting", async () => {
      const world = changed(EVIL, EVIL);

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- `foo`: 別のレジストリを使う設定なので確かめていない",
      );
    });
  });

  describe("overrides that nest deeper than the limit", () => {
    const deep = () =>
      setUp({
        counts: { [START]: [ADDED_MANIFEST] },
        blobs: {
          [MANIFEST_OID]: JSON.stringify({
            overrides: { a: { b: { c: { d: "^1" } } } },
          }),
        },
      });

    test("writes that the dependencies were only partly checked", async () => {
      const world = deep();

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- `package.json`: 入れ子が深すぎて、足した依存の一部を確かめられなかった",
      );
    });

    test("marks the collapsed heading", async () => {
      const world = deep();

      await world.run();

      expect(world.created[0]?.body).toContain("足した依存に要確認");
    });
  });

  describe("a dependency from outside the registry", () => {
    const fromGit = () =>
      setUp({
        counts: { [START]: [ADDED_MANIFEST] },
        blobs: { [MANIFEST_OID]: manifest({ foo: "github:acme/foo#main" }) },
      });

    test("writes the kind and not the address", async () => {
      const world = fromGit();

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- `foo`: レジストリの外から入れる（git）",
      );
    });

    test("does not ask the registry", async () => {
      const world = fromGit();

      await world.run();

      expect(world.lookups).toEqual([]);
    });

    test("marks the collapsed heading", async () => {
      const world = fromGit();

      await world.run();

      expect(world.created[0]?.body).toContain("足した依存に要確認");
    });
  });

  describe("the size of the section", () => {
    const many = (count: number, width: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, i) => [
          `${"p".repeat(width)}${String(i).padStart(4, "0")}`,
          "^1.0.0",
        ]),
      );

    async function sectionOf(count: number, width: number) {
      const world = setUp({
        counts: { [START]: [ADDED_MANIFEST] },
        blobs: { [MANIFEST_OID]: manifest(many(count, width)) },
      });
      await world.run();
      const body = world.created[0]?.body ?? "";
      return body.split("#### 足した依存\n\n")[1]?.split("\n\n#### ")[0];
    }

    test("keeps the section within 100 lines", async () => {
      expect((await sectionOf(300, 1))?.split("\n").length).toBeLessThanOrEqual(
        100,
      );
    });

    test("keeps the section within 8,000 characters", async () => {
      expect((await sectionOf(100, 150))?.length).toBeLessThanOrEqual(8_000);
    });
  });

  test("still creates the pull request when the registry cannot be reached", async () => {
    const world = addingFoo(async () => ({
      kind: "unknown",
      reason: "network",
    }));

    await world.run();

    expect(world.finished[0]?.result).toBe("succeeded");
  });

  test("says that the dependencies could not be checked when the diff cannot be read", async () => {
    const world = setUp({
      changes: { [START]: [MANIFEST] },
      counts: new Error("git failed"),
    });

    await world.run();

    expect(world.created[0]?.body).toContain(
      "#### 足した依存\n\n- `package.json`: 読めなかったので、足した依存を確かめられなかった\n",
    );
  });

  test("writes no section and looks up nothing when the change adds no dependency", async () => {
    const world = setUp({
      counts: { [START]: [counted("src/a.ts", 3, 0)] },
    });

    await world.run();

    expect([
      world.created[0]?.body.includes("足した依存"),
      world.lookups,
    ]).toEqual([false, []]);
  });

  test("differs from the pull request of a readable diff only by the section and the heading mark, when the diff cannot be read", async () => {
    const strip = (body: string | undefined) =>
      body?.replace(/^危険度: .*\n\n/m, "");
    const read = setUp({ changes: { [START]: [MANIFEST] } });
    const failed = setUp({
      changes: { [START]: [MANIFEST] },
      counts: new Error("git failed"),
    });

    await read.run();
    await failed.run();

    expect(strip(failed.created[0]?.body)).toBe(
      strip(read.created[0]?.body)
        ?.replace(
          "（人の確認が要る変更あり）",
          "（人の確認が要る変更あり、足した依存に要確認）",
        )
        .replace(
          "\n\n#### 本文の主張の確かめ",
          "\n\n#### 足した依存\n\n- `package.json`: 読めなかったので、足した依存を確かめられなかった\n\n#### 本文の主張の確かめ",
        ),
    );
  });

  test("writes the same pull request as without the check when the change adds no dependency", async () => {
    const plain = setUp();
    const other = setUp({
      counts: { [START]: [counted("src/a.ts", 3, 0)] },
    });

    await plain.run();
    await other.run();

    expect(other.created[0]?.body.replace(/^危険度: .*\n\n/m, "")).toBe(
      plain.created[0]?.body.replace(/^危険度: .*\n\n/m, ""),
    );
  });

  // 前と後の blob がある、変えた `package.json`。依存は足さない。
  describe("a package.json change that adds no dependency", () => {
    const OLD_OID = "old-manifest-oid";
    const EDITED: TreeDiffEntry = {
      ...change("package.json"),
      oldOid: OLD_OID,
      newOid: MANIFEST_OID,
      added: 1,
      deleted: 1,
    };
    const BEFORE = JSON.stringify({
      scripts: { test: "bun test" },
      dependencies: { foo: "^1.0.0" },
    });

    test.each([
      [
        "a version bump of an existing dependency",
        JSON.stringify({
          scripts: { test: "bun test" },
          dependencies: { foo: "^2.0.0" },
        }),
      ],
      [
        "a change of the scripts only",
        JSON.stringify({
          scripts: { test: "bun test --bail" },
          dependencies: { foo: "^1.0.0" },
        }),
      ],
    ])("writes the same pull request for %s", async (_case, after) => {
      const plain = setUp({ changes: { [START]: [MANIFEST] } });
      const edited = setUp({
        changes: { [START]: [MANIFEST] },
        counts: { [START]: [EDITED] },
        blobs: { [OLD_OID]: BEFORE, [MANIFEST_OID]: after },
      });

      await plain.run();
      await edited.run();

      expect(edited.created[0]?.body.replace(/^危険度: .*\n\n/m, "")).toBe(
        plain.created[0]?.body.replace(/^危険度: .*\n\n/m, ""),
      );
    });
  });

  test("writes the section into the record of a reused pull request", async () => {
    const world = setUp({
      counts: { [START]: [ADDED_MANIFEST] },
      blobs: { [MANIFEST_OID]: manifest({ foo: "^1.0.0" }) },
      reusedBody:
        "<details>\n\n<summary>ファクトリーの記録</summary>\n\n</details>",
    });

    await world.run();

    expect(world.rewritten[0]).toContain("- `foo`: npm のレジストリにない");
  });
});

describe("recordHasDependencySection", () => {
  const RECORD = (inner: string) =>
    `<details>\n\n<summary>ファクトリーの記録</summary>\n\n${inner}\n\n</details>`;

  test("finds the section in the record", () => {
    expect(
      recordHasDependencySection(
        `文\n\n${RECORD("#### 足した依存\n\n- `a`: x")}`,
      ),
    ).toBe(true);
  });

  test("finds the section in a record that has carriage returns", () => {
    expect(
      recordHasDependencySection(
        RECORD("#### 足した依存\n\n- `a`: x").replaceAll("\n", "\r\n"),
      ),
    ).toBe(true);
  });

  test("finds the section in a record that has no closing tag", () => {
    expect(
      recordHasDependencySection(
        "<details>\n\n<summary>ファクトリーの記録</summary>\n\n#### 足した依存\n\n- `a`: x",
      ),
    ).toBe(true);
  });

  test("does not find the section in a record without it", () => {
    expect(
      recordHasDependencySection(RECORD("#### 検証\n\n- 直した回数: 0")),
    ).toBe(false);
  });

  test("does not find the heading in the text before the record", () => {
    expect(
      recordHasDependencySection(
        `#### 足した依存\n\n${RECORD("#### 検証\n\n- 直した回数: 0")}`,
      ),
    ).toBe(false);
  });

  test("does not find the heading in the text after the record", () => {
    expect(
      recordHasDependencySection(
        `${RECORD("#### 検証\n\n- 直した回数: 0")}\n\n#### 足した依存\n`,
      ),
    ).toBe(false);
  });

  test("does not find the section in a body without a record", () => {
    expect(recordHasDependencySection("#### 足した依存\n\n- `a`: x")).toBe(
      false,
    );
  });
});

describe("the claims of the body, in the record of a new pull request", () => {
  // `bun run e2e` は、検証の設定にも作業ログにもない。
  const UNBACKED = "## 確認したこと\n\n- `bun run e2e`";
  const UNBACKED_LINE =
    "- 記録で裏づけられない: `bun run e2e` — 検証の設定にも作業ログにもない";
  const FOUND: ClaimCheck = {
    outcome: "complete",
    examined: 1,
    claims: [{ quote: "bun run e2e", verdict: "unsupported", source: "rule" }],
  };

  function ran(command: string): WorkLogSource {
    return {
      lines: [
        {
          kind: "tool_use",
          entryId: "0:0",
          at: null,
          id: "toolu_1",
          name: "Bash",
          input: { command },
          parentId: null,
        },
      ],
      headCut: false,
    };
  }

  describe("a pull request that the run creates", () => {
    test("writes the commands that no record backs", async () => {
      const world = setUp({ body: UNBACKED });

      await world.run();

      expect(world.created[0]?.body).toContain(
        `#### 本文の主張の確かめ\n\n${UNBACKED_LINE}`,
      );
    });

    test("puts the section before the verification", async () => {
      const world = setUp({ body: UNBACKED });

      await world.run();

      expect(world.created[0]?.body).toMatch(
        /本文の主張の確かめ[\s\S]*#### 検証/,
      );
    });

    test("does not change the text of the agent", async () => {
      const world = setUp({ body: UNBACKED });

      await world.run();

      expect(world.created[0]?.body.startsWith(UNBACKED)).toBe(true);
    });

    test("saves the result with the run", async () => {
      const world = setUp({ body: UNBACKED });

      await world.run();

      expect(world.claimChecks.rows().get("run-1")).toEqual(FOUND);
    });

    test("writes that nothing was found when the log backs every command", async () => {
      const world = setUp({
        body: UNBACKED,
        workLogs: { "run-1": ran("bun run e2e") },
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- 記録と合わない主張は見つかっていません",
      );
    });

    test("writes that no claim disagrees with the record when the body holds no command", async () => {
      const world = setUp();

      await world.run();

      expect(world.created[0]?.body).toContain(
        "#### 本文の主張の確かめ\n\n- 記録と合わない主張は見つかっていません",
      );
    });

    test("saves a result that holds no command when the body holds none", async () => {
      const world = setUp();

      await world.run();

      expect(world.claimChecks.rows().get("run-1")).toEqual({
        outcome: "complete",
        examined: 0,
        claims: [],
      });
    });

    test("writes nothing when the body is empty", async () => {
      const world = setUp({ body: "" });

      await world.run();

      expect(world.created[0]?.body).not.toContain("本文の主張の確かめ");
    });

    test("backs a command by the log of an earlier run that shares the work tree", async () => {
      const world = setUp({
        body: UNBACKED,
        continues: "run-0",
        others: [{ ...fakeContext(NOW).run, id: "run-0" }],
        workLogs: { "run-0": ran("bun run e2e") },
      });

      await world.run();

      expect(world.created[0]?.body).not.toContain("記録で裏づけられない:");
    });
  });

  describe("a pull request that the factory wrote instead of the agent", () => {
    const STAND_IN = {
      body: UNBACKED,
      written: {
        limit: "budget_exceeded",
        bodyWithoutMessage: "省いた",
      },
    } as const;

    test("says that it did not check", async () => {
      const world = setUp(STAND_IN);

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- 行っていません（本文が、ファクトリーが代わりに置いた文のため）",
      );
    });

    test("saves that it did not check", async () => {
      const world = setUp(STAND_IN);

      await world.run();

      expect(world.claimChecks.rows().get("run-1")).toEqual({
        outcome: "failed",
        examined: 1,
        reason: "stand_in",
      });
    });

    test("does not read a log", async () => {
      const reads: string[] = [];
      const world = setUp({ ...STAND_IN, onLogRead: () => reads.push("read") });

      await world.run();

      expect(reads).toEqual([]);
    });

    test("says that it did not check when the stand-in body holds no command", async () => {
      const world = setUp({ ...STAND_IN, body: "代わりの文" });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- 行っていません（本文が、ファクトリーが代わりに置いた文のため）",
      );
    });

    test("launches no judge", async () => {
      const world = setUp(STAND_IN);

      await world.run();

      expect(world.opened).toEqual([]);
    });
  });

  describe("when the check cannot be made", () => {
    test("still creates the pull request when a log cannot be read", async () => {
      const world = setUp({
        body: UNBACKED,
        workLogs: { "run-1": new Error("EIO") },
      });

      await world.run();

      expect(world.created).toHaveLength(1);
    });

    test("says why it did not check when a log cannot be read", async () => {
      const world = setUp({
        body: UNBACKED,
        workLogs: { "run-1": new Error("EIO") },
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- 本文のコマンドの確かめは行っていません（確かめの途中で失敗したため）",
      );
    });

    test("finishes the run as a success when a log cannot be read", async () => {
      const world = setUp({
        body: UNBACKED,
        workLogs: { "run-1": new Error("EIO") },
      });

      await world.run();

      expect(world.finished[0]?.result).toBe("succeeded");
    });

    test("writes the failure to the log", async () => {
      const world = setUp({
        body: UNBACKED,
        workLogs: { "run-1": new Error("EIO") },
      });

      await world.run();

      expect(world.logged).toContain(
        "Failed to read the work log of run run-1 to check the pull request body: Error: EIO",
      );
    });

    test("says that the log is incomplete and reports nothing when the head of a log was not read", async () => {
      const world = setUp({
        body: UNBACKED,
        workLogs: { "run-1": { lines: [], headCut: true } },
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- 本文のコマンドの確かめは行っていません（作業ログが不完全なため）",
      );
    });

    test("lets the stop signal through while a log is read, and creates no pull request", async () => {
      let halt = (): void => {};
      const world = setUp({ body: UNBACKED, onLogRead: () => halt() });
      halt = world.halt;

      expect(await thrown(world.run())).toBeInstanceOf(RunStopped);
    });

    test("creates no pull request when the stop signal comes while a log is read", async () => {
      let halt = (): void => {};
      const world = setUp({ body: UNBACKED, onLogRead: () => halt() });
      halt = world.halt;
      await thrown(world.run());

      expect(world.created).toEqual([]);
    });
  });

  describe("a run that continues with the pull request of the earlier flow", () => {
    test("writes the saved result of this run, without checking the body again", async () => {
      const world = setUp({
        reusedBody: "古い本文",
        claimRows: { "run-1": FOUND },
        workLogs: { "run-1": new Error("EIO") },
      });

      await world.run();

      expect(world.rewritten[0]).toContain(UNBACKED_LINE);
    });

    test("does not tell that the result is the one of an earlier push", async () => {
      const world = setUp({
        reusedBody: "古い本文",
        claimRows: { "run-1": FOUND },
      });

      await world.run();

      expect(world.rewritten[0]).not.toContain("前の push のときの結果");
    });

    test("keeps the saved result", async () => {
      const world = setUp({
        reusedBody: "古い本文",
        claimRows: { "run-1": FOUND },
      });

      await world.run();

      expect(world.claimChecks.rows().get("run-1")).toEqual(FOUND);
    });

    test("writes nothing when this run saved no result", async () => {
      const world = setUp({ reusedBody: "古い本文" });

      await world.run();

      expect(world.rewritten[0]).not.toContain("本文の主張の確かめ");
    });

    test("saves no result when this run saved none", async () => {
      const world = setUp({ reusedBody: "古い本文" });

      await world.run();

      expect(world.claimChecks.rows().size).toBe(0);
    });

    test("does not ask for the text of the body", async () => {
      const world = setUp({ reusedBody: "古い本文" });

      await world.run();

      expect(world.written).toEqual([]);
    });
  });

  describe("a run that resumed before the pull request was made", () => {
    test("checks the new body again and replaces the saved result", async () => {
      const world = setUp({
        resumed: true,
        body: "コマンドなし",
        claimRows: { "run-1": FOUND },
      });

      await world.run();

      expect(world.claimChecks.rows().get("run-1")).toEqual({
        outcome: "complete",
        examined: 0,
        claims: [],
      });
    });

    test("writes the result of the new body", async () => {
      const world = setUp({ resumed: true, body: UNBACKED });

      await world.run();

      expect(world.created[0]?.body).toContain(UNBACKED_LINE);
    });
  });

  describe("when the pull request that the run tried to make was already there", () => {
    const REUSED = { createReused: true, body: UNBACKED } as const;

    test("says that the body of the pull request is not the checked one", async () => {
      const world = setUp(REUSED);

      await world.run();

      expect(world.rewritten[0]).toContain(
        "- 行っていません（既にあった PR を使い、その本文は確かめた文ではないため）",
      );
    });

    test("does not write the commands of the body that it checked", async () => {
      const world = setUp(REUSED);

      await world.run();

      expect(world.rewritten[0]).not.toContain(UNBACKED_LINE);
    });

    test("removes the saved result", async () => {
      const world = setUp(REUSED);

      await world.run();

      expect(world.claimChecks.rows().has("run-1")).toBe(false);
    });

    test("says that it did not check even when the body that it wrote held no command", async () => {
      const world = setUp({ createReused: true });

      await world.run();

      expect(world.rewritten[0]).toContain(
        "- 行っていません（既にあった PR を使い、その本文は確かめた文ではないため）",
      );
    });

    test("writes nothing when the body that it wrote was empty", async () => {
      const world = setUp({ createReused: true, body: "" });

      await world.run();

      expect(world.rewritten[0]).not.toContain("本文の主張の確かめ");
    });

    test("keeps the saved result of a run that used the pull request that it found", async () => {
      const world = setUp({
        reusedBody: "古い本文",
        claimRows: { "run-1": FOUND },
        createReused: true,
      });

      await world.run();

      expect(world.claimChecks.rows().get("run-1")).toEqual(FOUND);
    });
  });

  describe("the judge of the claims", () => {
    const BODY =
      "## 確認したこと\n\n- 全部のテストが通った\n- `bun run e2e` も流した";
    const CONTRADICTED: JudgedClaim = {
      quote: "全部のテストが通った",
      verdict: "contradicted",
      reason: "最後の bun test は失敗",
    };

    test("opens one session of the claim check role for a new pull request", async () => {
      const world = setUp({ body: BODY });

      await world.run();

      expect(world.opened).toEqual(["claim_check"]);
    });

    test("gives the judge the body that the agent wrote", async () => {
      const world = setUp({ body: BODY });

      await world.run();

      expect(world.claimPrompts[0]).toContain("- 全部のテストが通った");
    });

    test("gives the judge the files that changed, with the lines", async () => {
      const world = setUp({
        body: BODY,
        counts: { [START]: [counted("src/a.ts", 3, 1)] },
      });

      await world.run();

      expect(world.claimPrompts[0]).toContain("M src/a.ts +3 -1");
    });

    test("tells the judge that the diff is not given when it could not be read", async () => {
      const world = setUp({ body: BODY, counts: new Error("git failed") });

      await world.run();

      expect(world.claimPrompts[0]).toContain("差分は渡していません");
    });

    test("launches no judge when the body is empty", async () => {
      const world = setUp({ body: "" });

      await world.run();

      expect(world.opened).toEqual([]);
    });

    test("launches no judge for the pull request of the earlier flow", async () => {
      const world = setUp({
        reusedBody: "古い本文",
        claimRows: { "run-1": FOUND },
      });

      await world.run();

      expect(world.opened).toEqual([]);
    });

    test("writes a claim that the record contradicts, with its reason", async () => {
      const world = setUp({
        body: BODY,
        judged: [CONTRADICTED],
        workLogs: { "run-1": ran("bun run e2e") },
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "- 記録と合わない: `全部のテストが通った` — `最後の bun test は失敗`",
      );
    });

    test("marks the heading of the record when a claim is contradicted", async () => {
      const world = setUp({ body: BODY, judged: [CONTRADICTED] });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "<summary>ファクトリーの記録（記録と合わない主張あり）</summary>",
      );
    });

    test("does not mark the heading when the record only does not back a claim", async () => {
      const world = setUp({
        body: BODY,
        judged: [{ ...CONTRADICTED, verdict: "unsupported" }],
      });

      await world.run();

      expect(world.created[0]?.body).not.toContain("記録と合わない主張あり");
    });

    test("does not mark the heading when a command is not backed", async () => {
      const world = setUp({ body: UNBACKED });

      await world.run();

      expect(world.created[0]?.body).not.toContain("記録と合わない主張あり");
    });

    test("saves the claims of the judge with their source and mark", async () => {
      const world = setUp({
        body: BODY,
        judged: [CONTRADICTED],
        workLogs: { "run-1": ran("bun run e2e") },
      });

      await world.run();

      expect(world.claimChecks.rows().get("run-1")).toEqual({
        outcome: "complete",
        examined: 1,
        claims: [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            source: "judge",
            reason: "最後の bun test は失敗",
          },
        ],
      });
    });

    test("keeps a mention and a closing word of a reason in a code span", async () => {
      const world = setUp({
        body: BODY,
        judged: [{ ...CONTRADICTED, reason: "@org/team Fixes #12" }],
      });

      await world.run();

      expect(world.created[0]?.body).toContain("`@org/team Fixes #12`");
    });

    test.each([
      ["a failure of the agent", new RunFailure("agent_error", "x")],
      ["the usage limit", new UsageLimitReached(null)],
      ["an unexpected failure", new Error("boom")],
    ])("still creates the pull request after %s", async (_case, error) => {
      const world = setUp({ body: BODY, judgeThrows: error });

      await world.run();

      expect(world.created).toHaveLength(1);
    });

    test("finishes the run as a success when the judge could not be made", async () => {
      const world = setUp({
        body: BODY,
        judgeThrows: new UsageLimitReached(null),
      });

      await world.run();

      expect(world.finished[0]?.result).toBe("succeeded");
    });

    test("says that only the commands were checked when the judge could not be made", async () => {
      const world = setUp({
        body: UNBACKED,
        judgeThrows: new UsageLimitReached(null),
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        `${UNBACKED_LINE}\n- 主張の確かめは行っていません（利用の上限に達したため）。確かめたのは、本文のコマンドだけです`,
      );
    });

    test("saves that only the commands were checked when the judge could not be made", async () => {
      const world = setUp({
        body: UNBACKED,
        judgeThrows: new RunFailure("budget_exceeded", "x"),
      });

      await world.run();

      expect(world.claimChecks.rows().get("run-1")).toEqual({
        ...FOUND,
        outcome: "commands_only",
        reason: "run_limit",
      });
    });

    test("drops the reasons and says so when the scan finds a secret in them", async () => {
      const world = setUp({
        body: BODY,
        judged: [CONTRADICTED],
        reasonScan: "found",
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "主張の確かめは行っていません（答えに、書けない文があったため）",
      );
    });

    test("does not write the reason that the scan found a secret in", async () => {
      const world = setUp({
        body: BODY,
        judged: [CONTRADICTED],
        reasonScan: "found",
      });

      await world.run();

      expect(world.created[0]?.body).not.toContain("最後の bun test は失敗");
    });

    test("drops the reasons when the scan cannot be made", async () => {
      const world = setUp({
        body: BODY,
        judged: [CONTRADICTED],
        reasonScan: "failed",
      });

      await world.run();

      expect(world.created[0]?.body).toContain(
        "答えに、書けない文があったため",
      );
    });

    test("lets the stop signal through from the judge, and creates no pull request", async () => {
      const world = setUp({ body: BODY, judgeThrows: new RunStopped() });

      await thrown(world.run());

      expect(world.created).toEqual([]);
    });

    test("asks the judge before the push and the creation of the pull request", async () => {
      const world = setUp({ body: BODY });

      await world.run();

      expect(world.events).toEqual(["claims", "push", "create"]);
    });
  });

  describe("a setup run", () => {
    // ファクトリーが先に置く節にも、コマンドらしい文がある。「確認したこと」の節は、エージェントの本文だけにある。
    const FACTORY_SECTIONS =
      "#### 入れなかったコマンド\n\n- `bun e2e`: secrets が要る\n\n---\n\n";

    test("checks only the section that the agent wrote", async () => {
      const world = setUp({
        setup: true,
        body: `${FACTORY_SECTIONS}${UNBACKED}`,
        written: { claimText: UNBACKED },
      });

      await world.run();

      expect(world.claimChecks.rows().get("run-1")).toEqual(FOUND);
    });

    test("gives the judge only the text that the agent wrote", async () => {
      const world = setUp({
        setup: true,
        body: `${FACTORY_SECTIONS}${UNBACKED}`,
        written: { claimText: UNBACKED },
      });

      await world.run();

      expect(world.claimPrompts[0]).not.toContain("secrets が要る");
    });

    test("does not write a command of the sections that the factory added", async () => {
      const world = setUp({
        setup: true,
        body: `${FACTORY_SECTIONS}${UNBACKED}`,
        written: { claimText: UNBACKED },
      });

      await world.run();

      expect(
        world.created[0]?.body.split("ファクトリーの記録")[1],
      ).not.toContain("bun e2e");
    });
  });
});

describe("writePrText", () => {
  const BY_HUMAN: PrOmission = {
    part: "整理の時間",
    reason: "まだ設定がない",
    decidedBy: "human",
  };
  const BY_AGENT: PrOmission = {
    part: "直しの回数",
    reason: "定数を移す変更が大きい",
    decidedBy: "agent",
  };

  // 形に沿った結果で答えさせる起動に、`answer` を返させて、PR の文を書かせる。`RunFailure` なら、起動が投げる。
  async function written(answer: unknown) {
    const base = fakeContext(NOW);
    const context = fakeContext(NOW, {
      session: {
        ...base.session,
        keepsCache: () => false,
        answer: async () => {
          if (answer instanceof RunFailure) throw answer;
          return {
            ...COMPLETED,
            resultText: "The text.",
            structuredOutput: answer,
          };
        },
      },
      lastMessage: { current: "Work summary." },
      deps: {
        factoryPrTemplate: "## 何を変えたか",
        ids: { generate: () => "nonce" },
        git: { ...NO_GIT, commitsBetween: async () => [] },
        prText: {
          jsonSchema: "{}",
          parse: (value) =>
            typeof value === "object" && value !== null && "title" in value
              ? {
                  title: "feat: add search",
                  body:
                    "open" in value
                      ? "Added search.\n```ts\ncode"
                      : "Added search.",
                  ...("omitted" in value && Array.isArray(value.omitted)
                    ? { omitted: value.omitted }
                    : {}),
                }
              : undefined,
          parseText: () => undefined,
        },
      },
    });
    return writePrText(context, [], HEAD);
  }

  test("puts the section of the left out parts after the body", async () => {
    const text = await written({ title: "t", omitted: [BY_HUMAN, BY_AGENT] });

    expect(text.body).toBe(
      [
        "Added search.",
        "",
        "## 頼まれた範囲で入れなかったこと",
        "",
        "- 整理の時間",
        "  - 理由: まだ設定がない",
        "  - 人が承認した要件で外した",
        "- 直しの回数",
        "  - 理由: 定数を移す変更が大きい",
        "  - エージェントの判断で入れなかった",
      ].join("\n"),
    );
  });

  test("closes a code fence that the body leaves open before the section", async () => {
    const text = await written({ title: "t", omitted: [], open: true });

    expect(text.body).toStartWith(
      "Added search.\n```ts\ncode\n```\n\n## 頼まれた範囲で入れなかったこと",
    );
  });

  test("gives the body without the section to the check of the claims", async () => {
    const text = await written({ title: "t", omitted: [BY_AGENT] });

    expect(text.claimText).toBe("Added search.");
  });

  test("gives the stand-in body without the section to the check of the claims when the limit is reached", async () => {
    const text = await written(new RunFailure("budget_exceeded", "x"));

    expect([
      text.body.includes("## 頼まれた範囲で入れなかったこと"),
      text.claimText?.includes("## 頼まれた範囲で入れなかったこと"),
      text.claimText?.endsWith("Work summary."),
    ]).toEqual([true, false, true]);
  });

  test("says none when nothing was left out", async () => {
    const text = await written({ title: "t", omitted: [] });

    expect(text.body).toEndWith("## 頼まれた範囲で入れなかったこと\n\nなし");
  });

  test("closes the Issue when only the requirements left parts out", async () => {
    const text = await written({ title: "t", omitted: [BY_HUMAN] });

    expect(text.keepsIssueOpen).toBe(false);
  });

  test("keeps the Issue open when the agent left a part out", async () => {
    const text = await written({ title: "t", omitted: [BY_HUMAN, BY_AGENT] });

    expect(text.keepsIssueOpen).toBe(true);
  });

  test("keeps the Issue open when the answer has no left out parts", async () => {
    const text = await written({ title: "t" });

    expect(text).toMatchObject({
      body: "Added search.\n\n## 頼まれた範囲で入れなかったこと\n\nエージェントの答えから読めなかったため、確かめられていません。",
      keepsIssueOpen: true,
    });
  });

  test("keeps the Issue open when the answer cannot be read", async () => {
    const text = await written("unreadable");

    expect(text).toMatchObject({
      body: "The text.\n\n## 頼まれた範囲で入れなかったこと\n\nエージェントの答えから読めなかったため、確かめられていません。",
      keepsIssueOpen: true,
    });
  });
});
