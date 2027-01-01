import { describe, expect, test } from "bun:test";

import { z } from "zod";

import type { ListedRun } from "@/server/application/list-runs";
import { createMcp, type McpUseCases } from "@/server/presentation/mcp";
import { mockupSealOf } from "@/server/presentation/mcp-gate-view";
import {
  DESIGN_DIGEST,
  designGateRun,
  designWith,
  GATE_DESIGN,
  GATE_REQUIREMENTS,
  gateQuestion,
  gateUseCases,
  REQUIREMENTS_DIGEST,
  requirementsGateRun,
  WORK_ITEM_DETAIL,
} from "@/server/presentation/mcp.test-support";

const ID = WORK_ITEM_DETAIL.id;
const OLD_DIGEST = "0".repeat(64);
const HTML = "<p>mockup</p>";

const rpcReply = z.object({
  result: z.object({
    content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
    structuredContent: z.record(z.string(), z.unknown()).optional(),
    isError: z.boolean().optional(),
  }),
});

async function call(
  useCases: McpUseCases,
  name: string,
  args: Record<string, unknown>,
) {
  const response = await createMcp(useCases).request("/mcp", {
    method: "POST",
    headers: {
      Host: "127.0.0.1:23500",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: { id: 12, ...args } },
    }),
  });
  return rpcReply.parse(await response.json()).result;
}

// 成功なら構造化した内容、失敗なら本文。入力の形の誤りは、JSON でない文になる。
async function answerOf(
  useCases: McpUseCases,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const result = await call(useCases, name, args);
  const text = result.content[0]?.text ?? "";
  return text.startsWith("{") ? JSON.parse(text) : text;
}

const refusal = (reason: string) => ({
  error: "Conflict",
  reason,
  status: "paused",
});

// 送ったユースケースの引数を残す。
function recording(
  runs: readonly ListedRun[],
  overrides: Partial<McpUseCases> = {},
) {
  const calls: unknown[][] = [];
  const useCases = gateUseCases({
    listRuns: () => runs,
    approveGateDocument: async (...args) => {
      calls.push(args);
      return { ok: true };
    },
    redoGateDocument: async (...args) => {
      calls.push(args);
      return { ok: true };
    },
    redoMockup: async (...args) => {
      calls.push(args);
      return { ok: true };
    },
    ...overrides,
  });
  return { useCases, calls };
}

const approveDesign = {
  digest: DESIGN_DIGEST,
  requirementsDigest: REQUIREMENTS_DIGEST,
};

const drawnDesign = {
  ...GATE_DESIGN,
  mockup: { outcome: "drawn", reason: null, assumptions: [] },
} as const;

const QUESTIONS = [
  gateQuestion({ redoOptions: [2] }),
  gateQuestion({ text: "Where?", recommended: null }),
  gateQuestion({ text: "Who?", options: [] }),
];

const asked = () =>
  recording([designGateRun({ design: designWith(QUESTIONS) })]);

// 読んだ問いの版の印を添えた、設計の承認の入力。
async function readAndApprove(
  useCases: McpUseCases,
  overrides: Record<string, unknown> = {},
) {
  const read = await call(useCases, "get_waiting_document", {});
  return {
    ...approveDesign,
    questionsDigest: read.structuredContent?.["questionsDigest"],
    ...overrides,
  };
}

const approveAsked = async (
  useCases: McpUseCases,
  overrides: Record<string, unknown> = {},
) =>
  answerOf(
    useCases,
    "approve_document",
    await readAndApprove(useCases, overrides),
  );

const approvedAt = new Date("2026-12-04T10:00:00.000Z");
const approvedRequirements = {
  ...GATE_REQUIREMENTS,
  approvedAt,
  approvedDigest: REQUIREMENTS_DIGEST,
};
const approvedDesign = {
  ...GATE_DESIGN,
  approvedAt,
  approvedDigest: DESIGN_DIGEST,
};

describe("approve_document", () => {
  test("approves the version that was read, as MCP", async () => {
    const { useCases, calls } = recording([requirementsGateRun()]);

    await call(useCases, "approve_document", { digest: REQUIREMENTS_DIGEST });

    expect(calls).toEqual([
      [
        "requirements",
        ID,
        "run-0",
        { digest: REQUIREMENTS_DIGEST, entry: "mcp", questionCount: 0 },
      ],
    ]);
  });

  test.each([
    [
      "the requirements",
      requirementsGateRun(),
      { digest: REQUIREMENTS_DIGEST },
      { approved: "requirements", splitChildren: 0 },
    ],
    [
      "the design and the requirements together",
      designGateRun(),
      approveDesign,
      { approved: "requirements_and_design", splitChildren: 0 },
    ],
    [
      "the design alone",
      designGateRun({ requirements: approvedRequirements }),
      { digest: DESIGN_DIGEST },
      { approved: "design", splitChildren: 0 },
    ],
    [
      "a design that splits",
      designGateRun({
        design: {
          ...GATE_DESIGN,
          split: {
            children: [
              {
                title: "First",
                description: "Do it",
                criteria: [1],
                order: 1,
                dependsOn: [],
              },
            ],
            noSplitReason: "",
          },
        },
      }),
      approveDesign,
      { approved: "requirements_and_design", splitChildren: 1 },
    ],
  ])("tells that it approved %s", async (_, run, input, expected) => {
    const { useCases } = recording([run]);

    const result = await answerOf(useCases, "approve_document", input);

    expect(result).toEqual({
      ok: true,
      alreadyApproved: false,
      answers: [],
      unanswered: [],
      ...expected,
    });
  });

  test("sends the recommended option for a question that is left out", async () => {
    const { useCases, calls } = asked();

    await approveAsked(useCases);

    expect(calls[0]?.[3]).toMatchObject({
      questionCount: 3,
      answers: [{ question: 0, answer: "Every hour" }],
    });
  });

  test("sends the chosen option and the own words", async () => {
    const { useCases, calls } = asked();

    await approveAsked(useCases, {
      answers: [
        { question: 2, option: 2 },
        { question: 3, text: " The owner " },
      ],
    });

    expect(calls[0]?.[3]).toMatchObject({
      answers: [
        { question: 0, answer: "Every hour" },
        { question: 1, answer: "Every day" },
        { question: 2, answer: "The owner" },
      ],
    });
  });

  test("tells the answers that it sent, numbered from 1", async () => {
    const { useCases } = asked();

    const result = await approveAsked(useCases);

    expect(result).toMatchObject({
      answers: [{ question: 1, answer: "Every hour" }],
      unanswered: [2, 3],
    });
  });

  test.each([
    ["a number that no question has", [{ question: 4, option: 1 }], "question"],
    [
      "an option that the question lacks",
      [{ question: 1, option: 3 }],
      "option",
    ],
  ])("refuses %s", async (_, answers, field) => {
    const { useCases } = asked();

    const result = await approveAsked(useCases, { answers });

    expect(result).toEqual({
      errors: [{ field: `answers.0.${field}`, code: "invalid_type" }],
    });
  });

  test("refuses a second answer to one question", async () => {
    const { useCases } = asked();

    const result = await approveAsked(useCases, {
      answers: [
        { question: 1, option: 1 },
        { question: 1, text: "Twice" },
      ],
    });

    expect(result).toEqual({
      errors: [{ field: "answers.1.question", code: "invalid_type" }],
    });
  });

  test("refuses an answer to requirements, which have no question", async () => {
    const { useCases } = recording([requirementsGateRun()]);

    const result = await answerOf(useCases, "approve_document", {
      digest: REQUIREMENTS_DIGEST,
      answers: [{ question: 1, option: 1 }],
    });

    expect(result).toEqual({
      errors: [{ field: "answers.0.question", code: "invalid_type" }],
    });
  });

  test.each([
    ["by its number", { question: 1, option: 2 }],
    ["by its words", { question: 1, text: " Every day " }],
  ])(
    "refuses an answer that the design cannot carry out, %s",
    async (_, answer) => {
      const { useCases } = asked();

      const result = await approveAsked(useCases, { answers: [answer] });

      expect(result).toEqual(refusal("answer_needs_redo"));
    },
  );

  test("takes the words of an option without its unseen text as that option", async () => {
    const questions = [
      gateQuestion({
        options: ["Every hour", "Every\u200b day<!-- note -->"],
        redoOptions: [2],
      }),
    ];
    const { useCases } = recording([
      designGateRun({ design: designWith(questions) }),
    ]);

    const result = await approveAsked(useCases, {
      answers: [{ question: 1, text: "Every day" }],
    });

    expect(result).toEqual(refusal("answer_needs_redo"));
  });

  test.each([
    ["no digest of the questions", undefined],
    ["another digest of the questions", OLD_DIGEST],
  ])("refuses %s", async (_, questionsDigest) => {
    const { useCases, calls } = asked();

    const result = await answerOf(useCases, "approve_document", {
      ...approveDesign,
      questionsDigest,
    });

    expect([result, calls]).toEqual([refusal("questions_unread"), []]);
  });

  test("takes the null digests that get_waiting_document returns", async () => {
    const { useCases } = recording([requirementsGateRun()]);

    const result = await answerOf(useCases, "approve_document", {
      digest: REQUIREMENTS_DIGEST,
      requirementsDigest: null,
      questionsDigest: null,
    });

    expect(result).toMatchObject({ ok: true });
  });

  test("refuses questions that were added after the design was read", async () => {
    let runs = [designGateRun()];
    const { useCases } = recording([], { listRuns: () => runs });
    const input = await readAndApprove(useCases);

    runs = [designGateRun({ design: designWith(QUESTIONS) })];
    const result = await answerOf(useCases, "approve_document", input);

    expect(result).toEqual(refusal("questions_unread"));
  });

  // どの入力も、知らない欄がなければ通る。
  test.each([
    ["get_waiting_document", {}],
    ["get_design_mockup", {}],
    [
      "approve_document",
      { ...approveDesign, mockup: mockupSealOf("<p>mockup</p>") },
    ],
    ["redo_document", { digest: DESIGN_DIGEST, note: "x" }],
    ["redo_mockup", { digest: DESIGN_DIGEST, note: "x" }],
  ])("refuses a key that %s does not have", async (name, input) => {
    const { useCases, calls } = recording([atDesign({ design: drawnDesign })]);

    const result = await call(useCases, name, { ...input, answer: "MIT" });

    expect([result.isError, calls]).toEqual([true, []]);
  });

  test("refuses a key that an answer does not have", async () => {
    const { useCases, calls } = asked();

    await approveAsked(useCases, {
      answers: [{ question: 1, option: 1, note: "x" }],
    });

    expect(calls).toEqual([]);
  });

  test("succeeds when another entry approved the version while it was sent", async () => {
    let runs = [requirementsGateRun()];
    const { useCases } = recording([], {
      listRuns: () => runs,
      approveGateDocument: async () => {
        runs = [
          requirementsGateRun({
            resumeRequestedAt: approvedAt,
            requirements: approvedRequirements,
          }),
        ];
        return { ok: false, reason: "conflict" };
      },
    });

    const result = await answerOf(useCases, "approve_document", {
      digest: REQUIREMENTS_DIGEST,
    });

    expect(result).toMatchObject({ ok: true, alreadyApproved: true });
  });

  test.each([
    ["another version", { digest: OLD_DIGEST }, "document_changed"],
    ["no digest of the requirements", {}, "requirements_unread"],
    [
      "another version of the requirements",
      { requirementsDigest: OLD_DIGEST },
      "requirements_unread",
    ],
  ])("refuses %s", async (_, input, reason) => {
    const { useCases } = recording([designGateRun()]);

    const result = await answerOf(useCases, "approve_document", {
      digest: DESIGN_DIGEST,
      ...input,
    });

    expect(result).toEqual(refusal(reason));
  });

  test("sends nothing when it refuses", async () => {
    const { useCases, calls } = recording([designGateRun()]);

    await call(useCases, "approve_document", { digest: DESIGN_DIGEST });

    expect(calls).toEqual([]);
  });

  test.each([
    ["no seal", {}],
    ["the seal of another mockup", { mockup: mockupSealOf("<p>old</p>") }],
  ])("refuses a drawn mockup with %s", async (_, input) => {
    const { useCases } = recording([designGateRun({ design: drawnDesign })]);

    const result = await answerOf(useCases, "approve_document", {
      ...approveDesign,
      ...input,
    });

    expect(result).toEqual(refusal("mockup_unread"));
  });

  test("refuses a drawn mockup that can no longer be read", async () => {
    const { useCases } = recording([designGateRun({ design: drawnDesign })], {
      readDesignMockup: () => undefined,
    });

    const result = await answerOf(useCases, "approve_document", {
      ...approveDesign,
      mockup: mockupSealOf(HTML),
    });

    expect(result).toEqual(refusal("mockup_unread"));
  });

  test("approves a drawn mockup that was read", async () => {
    const { useCases } = recording([designGateRun({ design: drawnDesign })]);

    const result = await answerOf(useCases, "approve_document", {
      ...approveDesign,
      mockup: mockupSealOf(HTML),
    });

    expect(result).toMatchObject({ ok: true });
  });

  test.each([
    [
      "the design of a run that went on",
      designGateRun({ result: "succeeded", design: approvedDesign }),
      DESIGN_DIGEST,
      "design",
    ],
    [
      "the requirements while the design waits",
      designGateRun({ requirements: approvedRequirements }),
      REQUIREMENTS_DIGEST,
      "requirements",
    ],
  ])(
    "succeeds again for %s, sending nothing",
    async (_, run, digest, document) => {
      const { useCases, calls } = recording([run]);

      const result = await answerOf(useCases, "approve_document", { digest });

      expect([result, calls]).toEqual([
        {
          ok: true,
          approved: document,
          alreadyApproved: true,
          splitChildren: 0,
          answers: [],
          unanswered: [],
        },
        [],
      ]);
    },
  );

  test.each([
    ["in the same run", [{ requirements: approvedRequirements }]],
    [
      "whose requirements an earlier run wrote",
      [{ requirements: null }, { requirements: approvedRequirements }],
    ],
  ])("says again that both were approved together, %s", async (_, written) => {
    const { useCases } = recording(
      written.map((overrides, index) =>
        designGateRun({
          id: `run-${written.length - index}`,
          result: "succeeded",
          design: index === 0 ? approvedDesign : null,
          ...overrides,
        }),
      ),
    );

    const result = await answerOf(useCases, "approve_document", approveDesign);

    expect(result).toMatchObject({
      approved: "requirements_and_design",
      alreadyApproved: true,
    });
  });

  test("refuses a version that nobody approved once nothing waits", async () => {
    const { useCases } = recording([designGateRun({ result: "succeeded" })]);

    const result = await answerOf(useCases, "approve_document", approveDesign);

    expect(result).toEqual(refusal("not_waiting"));
  });

  test("refuses when the item has no run", async () => {
    const { useCases } = recording([]);

    const result = await answerOf(useCases, "approve_document", approveDesign);

    expect(result).toEqual(refusal("not_waiting"));
  });

  test("answers Not Found for an item that was deleted", async () => {
    const { useCases } = recording([], { getWorkItem: () => undefined });

    const result = await answerOf(useCases, "approve_document", approveDesign);

    expect(result).toEqual({ error: "Not Found" });
  });

  test("answers Not Found when the item goes away while it is sent", async () => {
    const { useCases } = recording([requirementsGateRun()], {
      approveGateDocument: async () => ({ ok: false, reason: "not_found" }),
    });

    const result = await answerOf(useCases, "approve_document", {
      digest: REQUIREMENTS_DIGEST,
    });

    expect(result).toEqual({ error: "Not Found" });
  });

  test("tells that the work folder is gone when the version still waits", async () => {
    const { useCases } = recording([requirementsGateRun()], {
      approveGateDocument: async () => ({ ok: false, reason: "conflict" }),
    });

    const result = await answerOf(useCases, "approve_document", {
      digest: REQUIREMENTS_DIGEST,
    });

    expect(result).toEqual(refusal("worktree_missing"));
  });

  test("tells that the version changed while it was sent", async () => {
    let runs = [requirementsGateRun()];
    const { useCases } = recording([], {
      listRuns: () => runs,
      approveGateDocument: async () => {
        runs = [
          requirementsGateRun({
            requirements: { ...GATE_REQUIREMENTS, digest: OLD_DIGEST },
          }),
        ];
        return { ok: false, reason: "conflict" };
      },
    });

    const result = await answerOf(useCases, "approve_document", {
      digest: REQUIREMENTS_DIGEST,
    });

    expect(result).toEqual(refusal("document_changed"));
  });
});

const atDesign = (overrides: Partial<ListedRun> = {}) =>
  designGateRun({
    designRedoable: true,
    mockupRedoable: true,
    requirementsRedoDigestAtDesign: OLD_DIGEST,
    ...overrides,
  });

const redo = { digest: DESIGN_DIGEST, note: "Smaller" };

describe("redo_document", () => {
  test("sends the waiting document back with the note", async () => {
    const { useCases, calls } = recording([atDesign()]);

    await call(useCases, "redo_document", redo);

    expect(calls).toEqual([
      [
        "design",
        ID,
        "run-0",
        { digest: DESIGN_DIGEST, note: "Smaller", entry: "mcp" },
      ],
    ]);
  });

  test("sends the requirements back from the design check with their digest", async () => {
    const { useCases, calls } = recording([atDesign()]);

    await call(useCases, "redo_document", {
      ...redo,
      document: "requirements",
    });

    expect(calls).toEqual([
      [
        "requirements",
        ID,
        "run-0",
        { digest: OLD_DIGEST, note: "Smaller", entry: "mcp" },
      ],
    ]);
  });

  test("tells which document it sent back", async () => {
    const { useCases } = recording([atDesign()]);

    const result = await answerOf(useCases, "redo_document", redo);

    expect(result).toEqual({ ok: true, redone: "design" });
  });

  test.each([
    [
      "a design that cannot be rewritten",
      designGateRun(),
      redo,
      "not_redoable",
    ],
    [
      "the design before it is written",
      requirementsGateRun({ requirementsRedoable: true }),
      { digest: REQUIREMENTS_DIGEST, note: "x", document: "design" },
      "not_redoable",
    ],
    [
      "another version",
      atDesign(),
      { digest: OLD_DIGEST, note: "x" },
      "document_changed",
    ],
    [
      "an item that waits for no check",
      atDesign({ pauseReason: "user" }),
      redo,
      "not_waiting",
    ],
  ])("refuses %s", async (_, run, input, reason) => {
    const { useCases } = recording([run]);

    const result = await answerOf(useCases, "redo_document", input);

    expect(result).toEqual(refusal(reason));
  });

  test.each([
    ["unaffordable", "design_unaffordable"],
    ["worktree_missing", "worktree_missing"],
    ["conflict", "conflict"],
  ] as const)("names the refusal %s as %s", async (reason, named) => {
    const { useCases } = recording([atDesign()], {
      redoGateDocument: async () => ({ ok: false, reason }),
    });

    const result = await answerOf(useCases, "redo_document", redo);

    expect(result).toEqual(refusal(named));
  });

  test("returns the errors of the note", async () => {
    const errors = [{ field: "note", code: "required" }] as const;
    const { useCases } = recording([atDesign()], {
      redoGateDocument: async () => ({
        ok: false,
        reason: "invalid",
        errors: [...errors],
      }),
    });

    const result = await answerOf(useCases, "redo_document", redo);

    expect(result).toEqual({ errors });
  });

  test("answers Not Found when the item goes away while it is sent", async () => {
    const { useCases } = recording([atDesign()], {
      redoGateDocument: async () => ({ ok: false, reason: "not_found" }),
    });

    const result = await answerOf(useCases, "redo_document", redo);

    expect(result).toEqual({ error: "Not Found" });
  });
});

describe("redo_mockup", () => {
  test("sends the note without any place", async () => {
    const { useCases, calls } = recording([atDesign()]);

    await call(useCases, "redo_mockup", redo);

    expect(calls).toEqual([
      [
        ID,
        "run-0",
        { digest: DESIGN_DIGEST, note: "Smaller", entry: "mcp", places: [] },
      ],
    ]);
  });

  test("tells that it sent the mockup back", async () => {
    const { useCases } = recording([atDesign()]);

    const result = await answerOf(useCases, "redo_mockup", redo);

    expect(result).toEqual({ ok: true, redone: "mockup" });
  });

  test("refuses a mockup that cannot be fixed", async () => {
    const { useCases } = recording([designGateRun()]);

    const result = await answerOf(useCases, "redo_mockup", redo);

    expect(result).toEqual(refusal("not_redoable"));
  });

  test.each([
    ["mockup_unaffordable"],
    ["worktree_missing"],
    ["conflict"],
  ] as const)("passes on the refusal %s", async (reason) => {
    const { useCases } = recording([atDesign()], {
      redoMockup: async () => ({ ok: false, reason }),
    });

    const result = await answerOf(useCases, "redo_mockup", redo);

    expect(result).toEqual(refusal(reason));
  });

  test("returns the errors of the note", async () => {
    const errors = [{ field: "note", code: "required" }] as const;
    const { useCases } = recording([atDesign()], {
      redoMockup: async () => ({
        ok: false,
        reason: "invalid",
        errors: [...errors],
      }),
    });

    const result = await answerOf(useCases, "redo_mockup", redo);

    expect(result).toEqual({ errors });
  });

  test("answers Not Found when the item goes away while it is sent", async () => {
    const { useCases } = recording([atDesign()], {
      redoMockup: async () => ({ ok: false, reason: "not_found" }),
    });

    const result = await answerOf(useCases, "redo_mockup", redo);

    expect(result).toEqual({ error: "Not Found" });
  });
});
