import { describe, expect, test } from "bun:test";

import type { RunSession } from "@/server/application/ports/run-session-repository";
import { RunStopped } from "@/server/application/run-control";
import { readRunKind } from "@/server/application/run-kind";
import {
  type AgentSession,
  GateReached,
  type RunContext,
  RunFailure,
  type SecondarySessionOptions,
  SessionCapReached,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  createFakeDesignRefutations,
  createFakeGateRedos,
  createFakeRunDesigns,
  createFakeRunRequirements,
  createFakeRunSessions,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import {
  assertDocumentAffordable,
  documentsWrittenBy,
  holdForReview,
  writeDocumentBeforeImplementing,
} from "@/server/application/run-work-item-gate-document";
import {
  type Design,
  DESIGN_FIELD_LIMITS,
  DESIGN_LIMITS,
  type RunDesign,
} from "@/server/domain/design";
import type { DesignRefutation } from "@/server/domain/design-refutation";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { FlowPattern } from "@/server/domain/flow-pattern";
import {
  type DocumentLimits,
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENTS,
  type GateDocument,
} from "@/server/domain/gate-document";
import type { LaunchPurpose } from "@/server/domain/launch-purpose";
import {
  REQUIREMENTS_FIELD_LIMITS,
  REQUIREMENTS_LIMITS,
  type RunRequirements,
} from "@/server/domain/requirements";
import type { FailureKind, RunPhase } from "@/server/domain/run";
import type { SecondarySessionRole } from "@/server/domain/run-session";
import { designMethodsIn } from "@/server/domain/stage-methods";
import type { SplitContext } from "@/server/domain/work-item-split";

const NOW = new Date("2026-12-14T09:00:00.000Z");

// 完了した起動の結果。中身は使わない。
const COMPLETED = {
  kind: "completed",
  sessionId: "session-x",
  totalCostUsd: 0,
  resultText: "done",
  structuredOutput: { ok: true },
  durationMs: 0,
  rateLimit: null,
} as const;

// 反論を書かない反証役。反証は、`run-work-item-refutation.small.test.ts` が確かめる。ここでは、設計を書く起動だけを数える。
const SILENT_REFUTER: AgentSession = {
  work: () => {
    throw new Error("the refutation must not call work");
  },
  read: async () => COMPLETED,
  answer: async () => ({ ...COMPLETED, structuredOutput: {} }),
  answerKeepingCache: () => {
    throw new Error("the refutation asks in the shape");
  },
  keepsCache: () => false,
};

// 文書ごとの、見本と期待。手順は同じで、違いは、記録先と、役割と、段階と、失敗の種類と、上限と、頼む文である。
const CASES = {
  requirements: {
    pattern: "requirements_first",
    role: "requirements",
    limits: REQUIREMENTS_LIMITS,
    summary: "Search the posts by title",
    noun: "requirements",
    exceededText: "受け入れ条件の2件目が300文字を超えていました。",
    exceededDetail: "acceptanceCriterion #2 (limit 300)",
    countDetail: "acceptanceCriteria (limit 20)",
    failureKind: "no_requirements",
    content: {
      summary: "Search the posts by title",
      acceptanceCriteria: ["The list narrows to matching titles"],
      constraints: [],
      outOfScope: [],
      openQuestions: [],
    },
    prompt: "この変更が満たすべきことを、要件として書いてください",
  },
  design: {
    pattern: "design_first",
    role: "design",
    limits: DESIGN_LIMITS,
    summary: "Add a search box",
    noun: "design",
    exceededText: "変える見込みのファイルの2件目が200文字を超えていました。",
    exceededDetail: "file #2 (limit 200)",
    countDetail: "files (limit 30)",
    failureKind: "no_design",
    content: {
      summary: "Add a search box",
      approach: "Filter the posts by title.",
      files: ["src/list.ts"],
      openQuestions: [],
    },
    prompt: "何をどう変えるかを設計してください",
  },
} as const satisfies Record<
  GateDocument,
  {
    readonly pattern: FlowPattern;
    readonly role: SecondarySessionRole;
    readonly limits: DocumentLimits;
    readonly summary: string;
    readonly noun: string;
    readonly exceededText: string;
    readonly exceededDetail: string;
    readonly countDetail: string;
    readonly failureKind: FailureKind;
    readonly content: unknown;
    readonly prompt: string;
  }
>;

// 上限までの長さの、受け入れ条件。
const LONG_CRITERIA = Array.from(
  { length: REQUIREMENTS_FIELD_LIMITS.acceptanceCriteria },
  () => "c".repeat(REQUIREMENTS_FIELD_LIMITS.acceptanceCriterion),
);

// 1件目のサブタスクの説明が、欄の上限の内側でも、受け持つ受け入れ条件(`LONG_CRITERIA`)を足すと、タスクの説明の上限を超える設計。
const DESIGN_WITH_LONG_CHILD: Design = {
  ...CASES.design.content,
  split: {
    children: [
      {
        title: "Add the box",
        description: "d".repeat(DESIGN_FIELD_LIMITS.childDescription),
        criteria: LONG_CRITERIA.slice(1).map((_text, index) => index + 1),
        order: 1,
        dependsOn: [],
      },
      {
        title: "Filter the list",
        description: "Narrow the list.",
        criteria: [LONG_CRITERIA.length],
        order: 2,
        dependsOn: [1],
      },
    ],
    noSplitReason: "",
  },
};

// 記録済みの文書。承認の欄は、呼ぶ側が決める。
type Existing = {
  readonly approvedAt: Date | null;
  readonly approvedDigest: string | null;
  readonly digest: string;
};

type Options = {
  /** 実行の金額の残り(米ドル)。省くと、十分。 */
  readonly budgetLeft?: number;
  readonly timeLeft?: number;
  readonly existing?: Existing;
  readonly roleRow?: RunSession;
  /** 文書を頼む起動ごとの答え。省くと、形に沿った文書を返す。 */
  readonly answers?: readonly (
    | { readonly structured: unknown }
    | { readonly text: string }
    | { readonly throws: Error }
  )[];
  readonly readThrows?: Error;
  /** 読む起動のキャッシュを読めるか(`keepsCache`)。省くと、読めない。 */
  readonly keeps?: boolean;
  /** 文書を頼む起動が、役割の行に足す金額と時間。 */
  readonly spend?: { readonly costUsd: number; readonly activeMs: number };
  /** 読む起動が知らせる、作業のフォルダの外を読んだ数。省くと、確かめが得られなかった起動になる。 */
  readonly outside?: number;
  /** 実行が使うパターン。省くと、文書の見本のパターン(`CASES`)。 */
  readonly pattern?: FlowPattern;
  /** 文書の種類によらず、保存先にはじめからある要件。設計の段階が前提にする、承認した要件を置く。 */
  readonly requirementsRows?: readonly RunRequirements[];
  /** この実行を足したやり直し。要件か設計のどちらか。前の実行の文書は、`requirementsRows` と `designRows` で置く。 */
  readonly redo?: { readonly of: GateDocument; readonly note: string };
  /** 流れの、この実行ではない実行のやり直しの注文。要件のやり直しの注文を、設計の段階が受け取る確かめに使う。 */
  readonly requirementsNotes?: readonly string[];
  /** 保存先にはじめからある設計。やり直しの前の設計を置く。 */
  readonly designRows?: readonly RunDesign[];
  /** 保存先にはじめからある反証の記録。やり直しの前の設計の反証か、この実行が途中まで進めた反証を置く。 */
  readonly refutations?: readonly DesignRefutation[];
  /** 反証の前の設計を、書いた後に読み戻せないか。 */
  readonly unreadableDraft?: true;
};

function setUp(document: GateDocument, options: Options = {}) {
  const found = CASES[document];
  // この実行がある流れの文書。行は、すべてこの流れに属する。
  // やり直しの実行は、本番と同じく、連なりの最初の実行(`run-0`)の流れにある。
  const sameFlow = () => (options.redo === undefined ? "run-1" : "run-0");
  const designs = createFakeRunDesigns(
    [
      ...(document === "design" && options.existing !== undefined
        ? [
            {
              ...CASES.design.content,
              runId: "run-1",
              costUsd: 0,
              activeMs: 0,
              createdAt: NOW,
              approvedEntry: null,
              ...options.existing,
            },
          ]
        : []),
      ...(options.designRows ?? []),
    ],
    sameFlow,
  );
  const requirements = createFakeRunRequirements(
    [
      ...(document === "requirements" && options.existing !== undefined
        ? [
            {
              ...CASES.requirements.content,
              runId: "run-1",
              costUsd: 0,
              activeMs: 0,
              createdAt: NOW,
              approvedEntry: null,
              ...options.existing,
            },
          ]
        : []),
      ...(options.requirementsRows ?? []),
    ],
    sameFlow,
  );
  const sessions = createFakeRunSessions(
    options.roleRow === undefined ? [] : [options.roleRow],
  );
  const calls: string[] = [];
  const purposes: LaunchPurpose[] = [];
  const readable: (readonly string[] | undefined)[] = [];
  const opened: {
    role: SecondarySessionRole;
    options: SecondarySessionOptions | undefined;
  }[] = [];
  const prompts: string[] = [];
  const schemas: string[] = [];
  const phases: RunPhase[] = [];
  const logged: string[] = [];
  const splitContexts: SplitContext[] = [];
  let ask = 0;
  // 文書を頼む起動が、役割の行に足す金額と時間を記録する。
  const spend = () => {
    if (options.spend === undefined) return;
    const row = sessions.rows()[0];
    sessions.save({
      runId: "run-1",
      role: found.role,
      sessionId: "s",
      settledCostUsd: row?.settledCostUsd ?? 0,
      costUsd: (row?.costUsd ?? 0) + options.spend.costUsd,
      activeMs: (row?.activeMs ?? 0) + options.spend.activeMs,
    });
  };
  const session: AgentSession = {
    work: () => {
      throw new Error("the document must not call work");
    },
    read: async (prompt, purpose, readableFiles) => {
      purposes.push(purpose);
      calls.push("read");
      readable.push(readableFiles);
      prompts.push(prompt);
      opened.at(-1)?.options?.onReadAudit?.(
        options.outside === undefined
          ? undefined
          : {
              reads: 1,
              matched: 1,
              outside: options.outside,
              unconfirmed: 0,
              unknown: 0,
            },
      );
      if (options.readThrows !== undefined) throw options.readThrows;
      return COMPLETED;
    },
    answerKeepingCache: async (prompt, purpose) => {
      purposes.push(purpose);
      calls.push("answerKeepingCache");
      prompts.push(prompt);
      const planned = options.answers?.[ask] ?? { structured: { ok: true } };
      ask += 1;
      if ("throws" in planned) throw planned.throws;
      spend();
      return {
        ...COMPLETED,
        structuredOutput: undefined,
        resultText:
          "text" in planned
            ? planned.text
            : `\`\`\`json\n${JSON.stringify(planned.structured)}\n\`\`\``,
      };
    },
    keepsCache: () => options.keeps === true,
    answer: async (prompt, schema, purpose) => {
      purposes.push(purpose);
      calls.push("answer");
      prompts.push(prompt);
      schemas.push(schema);
      const planned = options.answers?.[ask] ?? { structured: { ok: true } };
      ask += 1;
      if ("throws" in planned) throw planned.throws;
      if ("text" in planned) throw new Error("the text is only for the text");
      spend();
      return { ...COMPLETED, structuredOutput: planned.structured };
    },
  };
  const base = fakeContext(NOW);
  const shaped = (value: unknown) =>
    value !== null &&
    typeof value === "object" &&
    "ok" in value &&
    value.ok === true;
  const overCount = (value: unknown) =>
    value !== null &&
    typeof value === "object" &&
    "overCount" in value &&
    value.overCount === true;
  const overLimit = (value: unknown) =>
    value !== null &&
    typeof value === "object" &&
    "over" in value &&
    value.over === true;
  const noReason = (value: unknown) =>
    value !== null &&
    typeof value === "object" &&
    "noReason" in value &&
    value.noReason === true;
  const missingSection = (value: unknown) =>
    value !== null &&
    typeof value === "object" &&
    "missingSection" in value &&
    value.missingSection === true;
  const longChild = (value: unknown) =>
    value !== null &&
    typeof value === "object" &&
    "longChild" in value &&
    value.longChild === true;
  const redoRow = (of: GateDocument) =>
    createFakeGateRedos(
      [
        ...(options.redo?.of === of
          ? [
              {
                runId: "run-1",
                previousRunId: "run-0",
                note: options.redo.note,
                entry: null,
                createdAt: NOW,
              },
            ]
          : []),
        ...(of === "requirements"
          ? (options.requirementsNotes ?? []).map((note, index) => ({
              runId: `run-note-${index}`,
              previousRunId: "run-0",
              note,
              entry: null,
              createdAt: NOW,
            }))
          : []),
      ],
      sameFlow,
    );
  const redos = {
    requirementsRedos: redoRow("requirements"),
    designRedos: redoRow("design"),
  };
  // やり直しの実行は、本番と同じく、連なりの最初の実行を指す行を持つ。
  const run = {
    ...base.run,
    pattern: options.pattern ?? found.pattern,
    continuesRunId: options.redo === undefined ? null : "run-0",
  };
  const context: RunContext = {
    ...base,
    run,
    runKind: readRunKind(redos, run),
    usage: {
      ...base.usage,
      budgetLeft: () => options.budgetLeft ?? 100,
      timeLeft: () => options.timeLeft ?? 100 * 60_000,
    },
    secondarySession: (role, sessionOptions) => {
      if (role === "design_refutation") return SILENT_REFUTER;
      opened.push({ role, options: sessionOptions });
      return session;
    },
    deps: {
      ...base.deps,
      runs: {
        ...base.deps.runs,
        update: (_id, changes) => {
          if (changes.phase !== undefined) phases.push(changes.phase);
          return true;
        },
      },
      runSessions: sessions,
      runRequirements: requirements,
      runDesigns: designs,
      designRefutations: {
        ...createFakeDesignRefutations(designs, options.refutations),
        ...(options.unreadableDraft === true
          ? { findByRun: () => undefined }
          : {}),
      },
      ...redos,
      requirementsFormat: {
        jsonSchema: '{"type":"object"}',
        parse: (value) =>
          shaped(value)
            ? { kind: "read", requirements: CASES.requirements.content }
            : overLimit(value)
              ? {
                  kind: "over_limit",
                  exceeded: [
                    {
                      field: "acceptanceCriterion",
                      limit: 300,
                      position: 2,
                    },
                  ],
                }
              : overCount(value)
                ? {
                    kind: "over_limit",
                    exceeded: [{ field: "acceptanceCriteria", limit: 20 }],
                  }
                : { kind: "invalid" },
      },
      designFormat: {
        jsonSchema: '{"type":"object"}',
        parse: (value, splitContext) => {
          splitContexts.push(splitContext);
          return shaped(value)
            ? { kind: "read", design: CASES.design.content }
            : overLimit(value)
              ? {
                  kind: "over_limit",
                  exceeded: [{ field: "file", limit: 200, position: 2 }],
                }
              : overCount(value)
                ? {
                    kind: "over_limit",
                    exceeded: [{ field: "files", limit: 30 }],
                  }
                : noReason(value)
                  ? { kind: "invalid", problem: "no_reason" }
                  : missingSection(value)
                    ? {
                        kind: "invalid",
                        problem: "missing_section",
                        kinds: ["data", "flow"],
                      }
                    : longChild(value)
                      ? { kind: "read", design: DESIGN_WITH_LONG_CHILD }
                      : { kind: "invalid" };
        },
      },
      logError: (message, error) => {
        logged.push(`${message} ${String(error)}`);
      },
    },
  };
  return {
    run: () => writeDocumentBeforeImplementing(context, document),
    hold: (pattern: FlowPattern) => holdForReview(context, pattern, document),
    rows: () => (document === "design" ? designs.rows() : requirements.rows()),
    sessions,
    calls,
    readable,
    purposes,
    opened,
    prompts,
    schemas,
    phases,
    logged,
    splitContexts,
  };
}

describe.each(GATE_DOCUMENT_NAMES)(
  "writeDocumentBeforeImplementing for the %s",
  (document) => {
    const found = CASES[document];
    const noun = found.noun;
    const limits = found.limits;
    const run = (options: Options = {}) => setUp(document, options);

    test("records the document that the agent wrote", async () => {
      const world = run({ spend: { costUsd: 0.4, activeMs: 3000 } });

      await world.run();

      expect(world.rows().get("run-1")).toEqual({
        ...found.content,
        runId: "run-1",
        digest: `digest of ${found.summary}`,
        approvedAt: null,
        approvedDigest: null,
        approvedEntry: null,
        costUsd: 0.4,
        activeMs: 3000,
        createdAt: NOW,
      });
    });

    test("puts the run in the phase of the document", async () => {
      const world = run();

      await world.run();

      expect(world.phases).toEqual([GATE_DOCUMENTS[document].phase]);
    });

    test("reads first, and then asks for the document in the shape", async () => {
      const world = run();

      await world.run();

      expect(world.calls).toEqual(["read", "answer"]);
    });

    test("asks for the document with the read tools and the blocked calls when the cache can be read", async () => {
      const world = run({ keeps: true });

      await world.run();

      expect([world.calls, world.schemas]).toEqual([
        ["read", "answerKeepingCache"],
        [],
      ]);
    });

    test("asks for the document without tools and in the shape when the cache cannot be read", async () => {
      const world = run({ keeps: false });

      await world.run();

      expect([world.calls, world.schemas]).toEqual([
        ["read", "answer"],
        ['{"type":"object"}'],
      ]);
    });

    test("tells the shape of the document in the prompt when it asks in the text", async () => {
      const world = run({ keeps: true });

      await world.run();

      expect(world.prompts[1]).toContain("`json` の囲み1つだけ");
    });

    test("does not tell the shape in the prompt when it asks in the shape", async () => {
      const world = run();

      await world.run();

      expect(world.prompts[1]).not.toContain("`json` の囲み1つだけ");
    });

    test("records the document read from the text", async () => {
      const world = run({ keeps: true });

      await world.run();

      expect(world.rows().get("run-1")).toMatchObject(found.content);
    });

    test("asks once more in the text when the first answer exceeds a limit, and tells the limit", async () => {
      const world = run({
        keeps: true,
        answers: [{ structured: { over: true } }, { structured: { ok: true } }],
      });

      await world.run();

      expect([
        world.calls,
        world.prompts[2]?.includes(found.exceededText),
      ]).toEqual([["read", "answerKeepingCache", "answerKeepingCache"], true]);
    });

    test("asks once more in the text when the first answer has no json block, and records the second", async () => {
      const world = run({
        keeps: true,
        answers: [
          { text: JSON.stringify({ ok: true }) },
          { structured: { ok: true } },
        ],
      });

      await world.run();

      expect([world.calls, world.rows().get("run-1")?.summary]).toEqual([
        ["read", "answerKeepingCache", "answerKeepingCache"],
        found.summary,
      ]);
    });

    test("fails with the failure of the document when two answers in the text are not in the shape", async () => {
      const world = run({
        keeps: true,
        answers: [{ structured: { nope: 1 } }, { structured: { nope: 2 } }],
      });

      const failure = await world.run().catch((error: unknown) => error);

      expect([
        failure instanceof RunFailure ? failure.kind : failure,
        world.rows().size,
      ]).toEqual([found.failureKind, 0]);
    });

    test("launches the read and the document under the plan purpose", async () => {
      const world = run();

      await world.run();

      expect(world.purposes).toEqual(["plan", "plan"]);
    });

    test("gives the agent the schema of the document", async () => {
      const world = run();

      await world.run();

      expect(world.schemas).toEqual(['{"type":"object"}']);
    });

    test("opens a fresh session of the role of the document", async () => {
      const world = run();

      await world.run();

      expect(world.opened.map((one) => [one.role, one.options?.fresh])).toEqual(
        [[found.role, true]],
      );
    });

    test("hands the item to the agent in the prompt of the document", async () => {
      const world = run();

      await world.run();

      expect(world.prompts[0]).toContain("Add search");
    });

    test("asks for the document of its own kind", async () => {
      const world = run();

      await world.run();

      expect(world.prompts[0]).toContain(found.prompt);
    });

    test("caps the document by the limits of the document", async () => {
      const world = run();

      await world.run();

      expect(world.opened[0]?.options?.cap).toEqual({
        budgetUsd: limits.capUsd,
        timeMs: limits.capMs,
      });
    });

    test("narrows the cap to what the run keeps beyond the reserve", async () => {
      const world = run({ budgetLeft: limits.reserveUsd + 1 });

      await world.run();

      expect(world.opened[0]?.options?.cap?.budgetUsd).toBe(1);
    });

    test("counts what an earlier start of the document spent against the cap", async () => {
      const world = run({
        roleRow: {
          runId: "run-1",
          role: found.role,
          sessionId: "old",
          costUsd: 1.5,
          settledCostUsd: 0,
          activeMs: 60_000,
        },
      });

      await world.run();

      expect(world.opened[0]?.options?.cap).toEqual({
        budgetUsd: limits.capUsd,
        timeMs: limits.capMs,
      });
    });

    test("fails by the limit of the stage when an earlier start used it up", async () => {
      const world = run({
        roleRow: {
          runId: "run-1",
          role: found.role,
          sessionId: "old",
          costUsd: limits.capUsd,
          settledCostUsd: 0,
          activeMs: 60_000,
        },
      });

      const failure = await world.run().catch((error: unknown) => error);

      expect([
        failure,
        failure instanceof RunFailure && failure.limitOwner,
        world.opened,
      ]).toEqual([
        new RunFailure(
          "budget_exceeded",
          `used up the budget limit of the ${noun} stage`,
          { limitOwner: "stage" },
        ),
        "stage",
        [],
      ]);
    });

    test("does nothing when the run already has the document", async () => {
      const world = run({
        existing: { digest: "d", approvedAt: null, approvedDigest: null },
      });

      await world.run();

      expect([world.opened, world.phases]).toEqual([[], []]);
    });

    test("asks once more when the first answer is not in the shape", async () => {
      const world = run({
        answers: [{ structured: { nope: true } }, { structured: { ok: true } }],
      });

      await world.run();

      expect(world.calls).toEqual(["read", "answer", "answer"]);
    });

    test("says in the second request that the first answer was not in the shape", async () => {
      const world = run({
        answers: [{ structured: { nope: true } }, { structured: { ok: true } }],
      });

      await world.run();

      expect(world.prompts.at(-1)).toContain("決まった形ではありませんでした");
    });

    test("records the document of the second answer", async () => {
      const world = run({
        answers: [{ structured: { nope: true } }, { structured: { ok: true } }],
      });

      await world.run();

      expect(world.rows().get("run-1")?.summary).toBe(found.summary);
    });

    test("fails with the failure of the document when two answers are not in the shape", async () => {
      const world = run({
        answers: [{ structured: { nope: 1 } }, { structured: { nope: 2 } }],
      });

      const failure = await world.run().catch((error: unknown) => error);

      expect(failure).toEqual(
        new RunFailure(
          GATE_DOCUMENTS[document].failureKind,
          `the agent wrote no valid ${noun}`,
        ),
      );
    });

    test("records nothing when two answers are not in the shape", async () => {
      const world = run({
        answers: [{ structured: { nope: 1 } }, { structured: { nope: 2 } }],
      });
      await world.run().catch(() => undefined);

      expect(world.rows().size).toBe(0);
    });

    test("lets the failure of the agent through as it is", async () => {
      const failure = new RunFailure("agent_error", "the agent failed");
      const world = run({ readThrows: failure });

      expect(await world.run().catch((error: unknown) => error)).toBe(failure);
    });

    test("lets the cap of the document through", async () => {
      const cap = new SessionCapReached(found.role, "budget", "cap");
      const world = run({ answers: [{ throws: cap }] });

      expect(await world.run().catch((error: unknown) => error)).toBe(cap);
    });

    test("lets a stop through", async () => {
      const stopped = new RunStopped();
      const world = run({ answers: [{ throws: stopped }] });

      expect(await world.run().catch((error: unknown) => error)).toBe(stopped);
    });

    test("lets the usage limit through", async () => {
      const limit = new UsageLimitReached(null);
      const world = run({ readThrows: limit });

      expect(await world.run().catch((error: unknown) => error)).toBe(limit);
    });

    test("fails with budget_exceeded when the run keeps no more than the reserve of money", async () => {
      const world = run({ budgetLeft: limits.reserveUsd });

      const failure = await world.run().catch((error: unknown) => error);

      expect(failure instanceof RunFailure && failure.kind).toBe(
        "budget_exceeded",
      );
    });

    test("fails with time_exceeded when the run keeps no more than the reserve of time", async () => {
      const world = run({ timeLeft: limits.reserveMs });

      const failure = await world.run().catch((error: unknown) => error);

      expect(failure instanceof RunFailure && failure.kind).toBe(
        "time_exceeded",
      );
    });

    test("does not start the agent when the run keeps too little", async () => {
      const world = run({ budgetLeft: limits.reserveUsd });
      await world.run().catch(() => undefined);

      expect(world.opened).toEqual([]);
    });

    test("logs the count of reads outside the worktree, and not where they were", async () => {
      const world = run({ outside: 2 });

      await world.run();

      expect(world.logged).toEqual([
        `The ${noun} of run run-1 read outside the worktree: 2`,
      ]);
    });

    test("logs nothing when no read was outside the worktree", async () => {
      const world = run({ outside: 0 });

      await world.run();

      expect(world.logged).toEqual([]);
    });
  },
);

describe.each(GATE_DOCUMENT_NAMES)(
  "writeDocumentBeforeImplementing for the %s over a limit",
  (document) => {
    const found = CASES[document];
    const OVER = { structured: { over: true } };
    const run = (options: Options = {}) => setUp(document, options);

    test("does not record a document that exceeds a limit, though it is in the shape", async () => {
      const world = run({ answers: [OVER, OVER] });
      await world.run().catch(() => undefined);

      expect(world.rows().size).toBe(0);
    });

    test("says in the second request which limit the first answer exceeded", async () => {
      const world = run({ answers: [OVER, { structured: { ok: true } }] });

      await world.run();

      expect(world.prompts.at(-1)).toContain(
        `前の答えは、上限を超えていたので、受け取りませんでした。${found.exceededText}`,
      );
    });

    test("records the document of the second answer when it fits", async () => {
      const world = run({ answers: [OVER, { structured: { ok: true } }] });

      await world.run();

      expect(world.rows().get("run-1")?.summary).toBe(found.summary);
    });

    test("fails when both answers exceed a limit, and names the field and the limit in the detail", async () => {
      const world = run({ answers: [OVER, OVER] });

      const failure = await world.run().catch((error: unknown) => error);

      expect(failure).toEqual(
        new RunFailure(
          found.failureKind,
          `the agent wrote no valid ${found.noun}: over the limit: ${found.exceededDetail}`,
        ),
      );
    });

    test("names a list over its count limit without a position", async () => {
      const world = run({
        answers: [
          { structured: { overCount: true } },
          { structured: { overCount: true } },
        ],
      });

      const failure = await world.run().catch((error: unknown) => error);

      expect(failure).toEqual(
        new RunFailure(
          found.failureKind,
          `the agent wrote no valid ${found.noun}: over the limit: ${found.countDetail}`,
        ),
      );
    });

    test("fails with the plain detail when the last answer is malformed after one over a limit", async () => {
      const world = run({ answers: [OVER, { structured: { nope: true } }] });

      const failure = await world.run().catch((error: unknown) => error);

      expect(failure).toEqual(
        new RunFailure(
          found.failureKind,
          `the agent wrote no valid ${found.noun}`,
        ),
      );
    });
  },
);

describe.each(GATE_DOCUMENT_NAMES)("holdForReview for the %s", (document) => {
  const found = CASES[document];
  const RECORDED: Existing = {
    digest: "d1",
    approvedAt: null,
    approvedDigest: null,
  };

  test("stops with the reason of the gate when nobody approved the document", async () => {
    const world = setUp(document, { existing: RECORDED });

    await expect(world.hold(found.pattern)).rejects.toThrow(
      new GateReached(document),
    );
  });

  test("stops with the pause reason of the document", async () => {
    const world = setUp(document, { existing: RECORDED });

    await expect(world.hold(found.pattern)).rejects.toThrow(
      `the run was paused at the gate: ${GATE_DOCUMENTS[document].reviewReason}`,
    );
  });

  test("stops when the approval was for another text of the document", async () => {
    const world = setUp(document, {
      existing: { ...RECORDED, approvedAt: NOW, approvedDigest: "other" },
    });

    await expect(world.hold(found.pattern)).rejects.toThrow(GateReached);
  });

  test("fails the run instead of stopping when the document cannot be read", async () => {
    const world = setUp(document);

    await expect(world.hold(found.pattern)).rejects.toThrow(
      new RunFailure(
        GATE_DOCUMENTS[document].failureKind,
        `the ${found.noun} cannot be read back, so there is nothing to review`,
      ),
    );
  });

  test("lets the run through when the document was approved", async () => {
    const world = setUp(document, {
      existing: { ...RECORDED, approvedAt: NOW, approvedDigest: "d1" },
    });

    expect(await world.hold(found.pattern)).toBeUndefined();
  });

  test("lets a run through when its pattern has no gate after the document", async () => {
    const world = setUp(document, { existing: RECORDED });

    expect(await world.hold("implementation")).toBeUndefined();
  });
});

describe("holdForReview with an overview", () => {
  const RECORDED: Existing = {
    digest: "d1",
    approvedAt: null,
    approvedDigest: null,
  };
  const rolesAfter = async (document: GateDocument, pattern: FlowPattern) => {
    const world = setUp(document, { existing: RECORDED });
    await world.hold(pattern).catch(() => undefined);
    return world.opened.map(({ role }) => role);
  };

  test("draws the overview before it stops for the design", async () => {
    expect(await rolesAfter("design", "design_first")).toEqual([
      "design_overview",
    ]);
  });

  test("draws no overview when it stops for the requirements", async () => {
    expect(await rolesAfter("requirements", "requirements_first")).toEqual([]);
  });

  test("draws no overview when nobody reviews the design", async () => {
    expect(await rolesAfter("design", "implementation")).toEqual([]);
  });
});

describe.each(GATE_DOCUMENT_NAMES)(
  "assertDocumentAffordable for the %s",
  (document) => {
    const limits = CASES[document].limits;
    const flow = (budgetUsd: number, timeLimitMinutes: number) => {
      const phases: RunPhase[] = [];
      const base = fakeContext(NOW);
      return {
        phases,
        flow: {
          deps: {
            ...base.deps,
            runs: {
              ...base.deps.runs,
              update: (_id: string, changes: { phase?: RunPhase }) => {
                if (changes.phase !== undefined) phases.push(changes.phase);
                return true as const;
              },
            },
          },
          run: base.run,
          settings: {
            ...DEFAULT_FACTORY_SETTINGS,
            budgetUsd,
            timeLimitMinutes,
          },
        },
      };
    };

    test("lets a run through whose limits cover the reserve", () => {
      const { flow: ready } = flow(limits.reserveUsd + 1, 60);

      expect(() => assertDocumentAffordable(ready, [document])).not.toThrow();
    });

    test("fails with budget_exceeded when the money is short", () => {
      const { flow: short } = flow(limits.reserveUsd, 60);

      expect(() => assertDocumentAffordable(short, [document])).toThrow(
        "the run has too little budget left",
      );
    });

    test("puts the run in the phase of the document before it fails", () => {
      const { flow: short, phases } = flow(limits.reserveUsd, 60);
      try {
        assertDocumentAffordable(short, [document]);
      } catch {
        // 失敗は、上の試験が確かめる。
      }

      expect(phases).toEqual([GATE_DOCUMENTS[document].phase]);
    });

    test("fails with time_exceeded when the time is short", () => {
      const { flow: short } = flow(100, limits.reserveMs / 60_000);

      expect(() => assertDocumentAffordable(short, [document])).toThrow(
        RunFailure,
      );
    });
  },
);

const BOTH: FlowPattern = "requirements_design_first";

// 人が承認した要件。設計の段階が前提にする。
const APPROVED_REQUIREMENTS: RunRequirements = {
  ...CASES.requirements.content,
  runId: "run-1",
  digest: "r1",
  approvedAt: NOW,
  approvedDigest: "r1",
  approvedEntry: null,
  costUsd: 0,
  activeMs: 0,
  createdAt: NOW,
};

describe("the design after the requirements, in the pattern that has both", () => {
  const design = (options: Options = {}) =>
    setUp("design", {
      pattern: BOTH,
      requirementsRows: [APPROVED_REQUIREMENTS],
      ...options,
    });

  test("hands the approved requirements to the session of the design", async () => {
    const world = design();

    await world.run();

    expect(world.prompts[0]).toContain(
      "人が、この要件を読んで、承認しました。",
    );
  });

  test("fences the requirements it hands over", async () => {
    const world = design();

    await world.run();

    expect(world.prompts[0]).toContain("The list narrows to matching titles");
  });

  test("hands the notes of the redo of the requirements over with them", async () => {
    const world = design({ requirementsNotes: ["Keep it short."] });

    await world.run();

    expect(world.prompts[0]).toContain("Keep it short.");
  });

  test("reads the design with the count of the approved criteria, as one that may split", async () => {
    const world = design();

    await world.run();

    expect(world.splitContexts).toEqual([
      {
        criteriaCount: APPROVED_REQUIREMENTS.acceptanceCriteria.length,
        splittable: true,
      },
    ]);
  });

  test("reads the design as one that may not split in a pattern without requirements", async () => {
    const world = setUp("design", {
      requirementsRows: [APPROVED_REQUIREMENTS],
    });

    await world.run();

    expect(world.splitContexts).toEqual([
      { criteriaCount: undefined, splittable: false },
    ]);
  });

  test("gives the guide to split, with the count of the approved criteria", async () => {
    const world = design({
      requirementsRows: [
        {
          ...APPROVED_REQUIREMENTS,
          acceptanceCriteria: ["The list narrows", "The box can be cleared"],
        },
      ],
    });

    await world.run();

    expect(world.prompts[0]).toContain("このタスクは、2件です");
  });

  test("asks for a reason and no children in a pattern without requirements", async () => {
    const world = setUp("design");

    await world.run();

    expect(world.prompts[1]).toContain(
      "このタスクは、サブタスクに分けられません。",
    );
  });

  test("asks once more, and tells why, when the reason not to split is empty", async () => {
    const world = design({
      answers: [
        { structured: { noReason: true } },
        { structured: { ok: true } },
      ],
    });

    await world.run();

    expect([
      world.calls,
      world.prompts[2]?.includes("分けない理由が空でした。"),
      world.rows().size,
    ]).toEqual([["read", "answer", "answer"], true, 1]);
  });

  test("fails, and keeps why, when the reason not to split is empty twice", async () => {
    const world = design({
      answers: [
        { structured: { noReason: true } },
        { structured: { noReason: true } },
      ],
    });

    const failure = await world.run().catch((error: unknown) => error);

    expect(failure).toEqual(
      new RunFailure(
        "no_design",
        "the agent wrote no valid design: it breaks a rule: no_reason",
      ),
    );
  });

  test("names the sections that were left out, in the second request and in the failure", async () => {
    const world = design({
      answers: [
        { structured: { missingSection: true } },
        { structured: { missingSection: true } },
      ],
    });

    const failure = await world.run().catch((error: unknown) => error);

    expect([
      world.prompts[2]?.includes("その種類は、`data`、`flow` です。"),
      failure,
    ]).toEqual([
      true,
      new RunFailure(
        "no_design",
        "the agent wrote no valid design: it breaks a rule: missing_section (data, flow)",
      ),
    ]);
  });

  test("asks once more, and tells why, when the whole description of a child is over the limit of an item", async () => {
    const world = design({
      requirementsRows: [
        { ...APPROVED_REQUIREMENTS, acceptanceCriteria: LONG_CRITERIA },
      ],
      answers: [
        { structured: { longChild: true } },
        { structured: { ok: true } },
      ],
    });

    await world.run();

    expect([
      world.calls,
      world.prompts[2]?.includes("まとめた説明が10000文字を超えていました。"),
      world.rows().size,
    ]).toEqual([["read", "answer", "answer"], true, 1]);
  });

  test("fails, and names the child, when its whole description is over the limit twice", async () => {
    const world = design({
      requirementsRows: [
        { ...APPROVED_REQUIREMENTS, acceptanceCriteria: LONG_CRITERIA },
      ],
      answers: [
        { structured: { longChild: true } },
        { structured: { longChild: true } },
      ],
    });

    const failure = await world.run().catch((error: unknown) => error);

    expect(failure).toEqual(
      new RunFailure(
        "no_design",
        "the agent wrote no valid design: over the limit: childItemDescription #1 (limit 10000)",
      ),
    );
  });

  test("hands no requirements to the session of the design in a pattern without them", async () => {
    const world = setUp("design", {
      requirementsRows: [APPROVED_REQUIREMENTS],
    });

    await world.run();

    expect(world.prompts[0]).not.toContain("要件");
  });

  test("fails with no_requirements when the requirements are gone", async () => {
    const world = setUp("design", { pattern: BOTH });

    const failure = await world.run().catch((error: unknown) => error);

    expect(failure).toEqual(
      new RunFailure(
        "no_requirements",
        "the run has no requirements to design against",
      ),
    );
  });

  test("does not start the agent when the requirements are gone", async () => {
    const world = setUp("design", { pattern: BOTH });
    await world.run().catch(() => undefined);

    expect(world.calls).toEqual([]);
  });

  test("keeps only the reserve of the implementation when no document follows", async () => {
    const world = design({ budgetLeft: DESIGN_LIMITS.reserveUsd + 1 });

    await world.run();

    expect(world.opened[0]?.options?.cap?.budgetUsd).toBe(1);
  });

  test("keeps the reserve of the design as well while it writes the requirements", async () => {
    const world = setUp("requirements", {
      pattern: BOTH,
      budgetLeft: REQUIREMENTS_LIMITS.reserveUsd + DESIGN_LIMITS.reserveUsd + 1,
    });

    await world.run();

    expect(world.opened[0]?.options?.cap?.budgetUsd).toBe(1);
  });

  test("fails while it writes the requirements when the run cannot keep the reserve of the design", async () => {
    const world = setUp("requirements", {
      pattern: BOTH,
      budgetLeft: REQUIREMENTS_LIMITS.reserveUsd + DESIGN_LIMITS.reserveUsd,
    });

    const failure = await world.run().catch((error: unknown) => error);

    expect(failure).toEqual(
      new RunFailure(
        "budget_exceeded",
        "the run has too little budget left for the requirements and the implementation",
      ),
    );
  });

  test("keeps no reserve of the requirements when the run reuses them for a redo of the design", async () => {
    const world = design({
      redo: { of: "design", note: "Use a map." },
      designRows: [
        {
          ...CASES.design.content,
          runId: "run-0",
          digest: "d0",
          approvedAt: null,
          approvedDigest: null,
          approvedEntry: null,
          costUsd: 0,
          activeMs: 0,
          createdAt: NOW,
        },
      ],
      budgetLeft: DESIGN_LIMITS.reserveUsd + 1,
    });

    await world.run();

    expect(world.opened[0]?.options?.cap?.budgetUsd).toBe(1);
  });
});

describe("the files on how to write the document", () => {
  test("may be read by the design, and are named in its prompt", async () => {
    const world = setUp("design");
    const paths = Object.values(
      designMethodsIn("/data/runs/run-1/ext", fakeContext(NOW).methods),
    );

    await world.run();

    expect([
      world.readable,
      paths.every((path) => world.prompts[0]?.includes(path)),
    ]).toEqual([[[...paths, "/data/runs/run-1/mockup.html"]], true]);
  });

  test("are not there for the requirements", async () => {
    const world = setUp("requirements");

    await world.run();

    expect(world.readable).toEqual([undefined]);
  });
});

describe("assertDocumentAffordable for both documents", () => {
  const flow = (budgetUsd: number) => {
    const base = fakeContext(NOW);
    return {
      deps: base.deps,
      run: base.run,
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        budgetUsd,
        timeLimitMinutes: 600,
      },
    };
  };
  const reserved = REQUIREMENTS_LIMITS.reserveUsd + DESIGN_LIMITS.reserveUsd;

  test("lets a run through whose budget covers the reserves of both", () => {
    expect(() =>
      assertDocumentAffordable(flow(reserved + 1), ["requirements", "design"]),
    ).not.toThrow();
  });

  test("fails when the budget covers the reserve of one document only", () => {
    expect(() =>
      assertDocumentAffordable(flow(REQUIREMENTS_LIMITS.reserveUsd + 0.1), [
        "requirements",
        "design",
      ]),
    ).toThrow("the run has too little budget left");
  });

  test("lets the same budget through for one document", () => {
    expect(() =>
      assertDocumentAffordable(flow(REQUIREMENTS_LIMITS.reserveUsd + 0.1), [
        "requirements",
      ]),
    ).not.toThrow();
  });

  test("checks nothing for a run that writes no document", () => {
    expect(() => assertDocumentAffordable(flow(0), [])).not.toThrow();
  });
});

describe("documentsWrittenBy", () => {
  const REDO = {
    runId: "run-1",
    previousRunId: "run-0",
    note: "n",
    entry: null,
    createdAt: NOW,
  };
  const contextOf = (
    pattern: FlowPattern | null,
    options: {
      readonly redoOf?: GateDocument;
      readonly continuation?: boolean;
      readonly revision?: boolean;
    } = {},
  ): RunContext => {
    const base = fakeContext(NOW);
    return fakeContext(NOW, {
      run: {
        ...base.run,
        pattern,
        continuesRunId:
          options.redoOf !== undefined || options.continuation === true
            ? "run-0"
            : null,
        originRunId: options.revision === true ? "run-0" : null,
      },
      deps: {
        requirementsRedos: createFakeGateRedos(
          options.redoOf === "requirements" ? [REDO] : [],
        ),
        designRedos: createFakeGateRedos(
          options.redoOf === "design" ? [REDO] : [],
        ),
      },
    });
  };

  test("writes both documents, in order, for a run that starts in the pattern with both", () => {
    expect(documentsWrittenBy(contextOf(BOTH))).toEqual([
      "requirements",
      "design",
    ]);
  });

  test("writes the one document of a pattern that has one", () => {
    expect(documentsWrittenBy(contextOf("design_first"))).toEqual(["design"]);
  });

  test("writes nothing in a pattern without documents", () => {
    expect(documentsWrittenBy(contextOf("implementation"))).toEqual([]);
  });

  test("writes the requirements and then the design for a redo of the requirements", () => {
    expect(
      documentsWrittenBy(contextOf(BOTH, { redoOf: "requirements" })),
    ).toEqual(["requirements", "design"]);
  });

  test("writes only the design for a redo of the design, and reuses the requirements", () => {
    expect(documentsWrittenBy(contextOf(BOTH, { redoOf: "design" }))).toEqual([
      "design",
    ]);
  });

  test("writes the one document of a pattern that has one for a redo of it", () => {
    expect(
      documentsWrittenBy(
        contextOf("requirements_first", { redoOf: "requirements" }),
      ),
    ).toEqual(["requirements"]);
  });

  test("writes every document of the pattern for a redo of a document that the pattern does not have", () => {
    expect(
      documentsWrittenBy(contextOf("design_first", { redoOf: "requirements" })),
    ).toEqual(["design"]);
  });

  test("writes nothing for a run that continues an input request", () => {
    expect(documentsWrittenBy(contextOf(BOTH, { continuation: true }))).toEqual(
      [],
    );
  });

  test("writes nothing for a revision run", () => {
    expect(documentsWrittenBy(contextOf(BOTH, { revision: true }))).toEqual([]);
  });
});

describe("the refutation around the design", () => {
  const DRAFT = {
    runId: "run-1",
    draft: CASES.design.content,
    draftCostUsd: 1,
    draftActiveMs: 1000,
    createdAt: NOW,
  };
  const PREVIOUS: RunDesign = {
    ...CASES.design.content,
    runId: "run-0",
    digest: "digest",
    costUsd: 1,
    activeMs: 1000,
    approvedAt: null,
    approvedDigest: null,
    approvedEntry: null,
    createdAt: NOW,
  };
  const LEFT: DesignRefutation = {
    state: "finished",
    runId: "run-0",
    createdAt: NOW,
    costUsd: 0.9,
    activeMs: 1000,
    outcome: "refuted",
    reason: null,
    objections: [
      {
        label: "must",
        about: "approach",
        title: "The filter drops the tags",
        body: "A tag never matches.",
        evidence: [{ kind: "criterion", number: 1 }],
        answer: { status: "declined", reason: "Tags are out of scope." },
      },
    ],
    dropped: [],
    answerStop: null,
  };
  const redone = (refutations?: readonly DesignRefutation[]) =>
    setUp("design", {
      redo: { of: "design", note: "Fix the second objection." },
      designRows: [PREVIOUS],
      ...(refutations === undefined ? {} : { refutations }),
    });

  test("does not write the design again when the run stopped after the draft", async () => {
    const world = setUp("design", {
      refutations: [{ state: "drafted", ...DRAFT }],
    });

    await world.run();

    expect([world.calls, world.phases, world.rows().has("run-1")]).toEqual([
      [],
      ["designing"],
      true,
    ]);
  });

  test("fails the run when the draft cannot be read back", async () => {
    const world = setUp("design", { unreadableDraft: true });

    await expect(world.run()).rejects.toMatchObject({ kind: "no_design" });
  });

  test("hands the objections and their answers to the redo of the design", async () => {
    const world = redone([LEFT]);

    await world.run();

    expect(world.prompts[0]).toContain(
      "[1] must 方針: The filter drops the tags",
    );
  });

  test("hands no objection when the refutation of the design before did not finish", async () => {
    const world = redone([
      {
        state: "finished",
        runId: "run-0",
        createdAt: NOW,
        costUsd: 0,
        activeMs: 0,
        outcome: "failed",
        reason: "agent_error",
      },
    ]);

    await world.run();

    expect(world.prompts[0]).not.toContain("design-objections");
  });

  test("hands no objection when the design before has no record of a refutation", async () => {
    const world = redone();

    await world.run();

    expect(world.prompts[0]).not.toContain("design-objections");
  });
});
