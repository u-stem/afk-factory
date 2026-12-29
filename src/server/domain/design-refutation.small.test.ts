import { describe, expect, test } from "bun:test";

import {
  type CheckedObjection,
  checkObjections,
  type DecidedObjection,
  DESIGN_REFUTATION_LIMITS,
  type EvidenceFacts,
  evidencePaths,
  isRefutationAnswerStop,
  isRefutationFailureReason,
  isRefutationSkipReason,
  joinRetried,
  leavesMust,
  type Objection,
  OBJECTION_LIMITS,
  objectionCountsOf,
  type ObjectionDraft,
  readObjections,
  receiveObjections,
  REFUTATION_ANSWER_LIMIT,
  type RefutationResult,
  refutationSkipReason,
} from "@/server/domain/design-refutation";

const DRAFT: ObjectionDraft = {
  label: "must",
  about: "approach",
  title: "The filter drops the tags",
  body: "A tag never matches.",
  evidence: ["src/list.ts:12"],
};

const OBJECTION: Objection = {
  ...DRAFT,
  evidence: [{ kind: "code", path: "src/list.ts", line: 12 }],
};

const FACTS: EvidenceFacts = {
  lines: new Map([["src/list.ts", 12]]),
  criteria: 2,
  constraints: 1,
};

const decided = (
  label: Objection["label"],
  status: "fixed" | "declined" | null,
): DecidedObjection => ({
  ...OBJECTION,
  label,
  answer: status === null ? null : { status, reason: "Because." },
});

const refuted = (
  objections: readonly DecidedObjection[],
): RefutationResult => ({
  outcome: "refuted",
  reason: null,
  objections,
  dropped: [],
  answerStop: null,
});

describe("refutationSkipReason", () => {
  const { leastUsd, answerUsd, reserveUsd, capMs, answerMs, reserveMs } =
    DESIGN_REFUTATION_LIMITS;
  const budgetUsd = leastUsd + answerUsd + reserveUsd;
  const timeMs = capMs + answerMs + reserveMs;
  const LIMITS = {
    refutation: DESIGN_REFUTATION_LIMITS,
    answer: REFUTATION_ANSWER_LIMIT,
  };

  test("refutes when the rest is exactly enough", () => {
    expect(refutationSkipReason({ budgetUsd, timeMs }, LIMITS)).toBeUndefined();
  });

  test("asks for no more when the caps are raised", () => {
    const raised = { capUsd: 50, capMs: 100 * 60_000 };

    expect(
      refutationSkipReason(
        { budgetUsd, timeMs },
        { refutation: raised, answer: raised },
      ),
    ).toBeUndefined();
  });

  test("asks for less when the caps are lowered", () => {
    const lowered = { capUsd: 1, capMs: 60_000 };

    expect(
      refutationSkipReason(
        { budgetUsd: 2 + reserveUsd, timeMs: 2 * 60_000 + reserveMs },
        { refutation: lowered, answer: lowered },
      ),
    ).toBeUndefined();
  });

  test("skips when the budget is short", () => {
    expect(
      refutationSkipReason({ budgetUsd: budgetUsd - 0.01, timeMs }, LIMITS),
    ).toBe("budget_short");
  });

  test("skips when the time is short", () => {
    expect(
      refutationSkipReason({ budgetUsd, timeMs: timeMs - 1 }, LIMITS),
    ).toBe("time_short");
  });
});

describe("readObjections", () => {
  const evidenceOf = (text: string) =>
    readObjections([{ ...DRAFT, evidence: [text] }])[0]?.evidence;

  test.each([
    ["src/list.ts:12", { kind: "code", path: "src/list.ts", line: 12 }],
    ["`src/list.ts:12`", { kind: "code", path: "src/list.ts", line: 12 }],
    ["./src/list.ts:12-20", { kind: "code", path: "src/list.ts", line: 12 }],
    ["src/list.ts", { kind: "code", path: "src/list.ts", line: null }],
    ["受け入れ条件 3", { kind: "criterion", number: 3 }],
    ["受け入れ条件3", { kind: "criterion", number: 3 }],
    ["受け入れ条件の 3", { kind: "criterion", number: 3 }],
    ["守る条件 2", { kind: "constraint", number: 2 }],
  ] as const)("reads %s", (text, expected) => {
    expect(evidenceOf(text)).toEqual([expected]);
  });

  test("takes a condition without a number as a path, which no file has", () => {
    expect(evidenceOf("受け入れ条件")).toEqual([
      { kind: "code", path: "受け入れ条件", line: null },
    ]);
  });

  test("reads no evidence from an empty text", () => {
    expect(evidenceOf(" `` ")).toEqual([]);
  });

  test("clips the title and the body to their limits", () => {
    const [read] = readObjections([
      { ...DRAFT, title: "t".repeat(5000), body: "b".repeat(5000) },
    ]);

    expect([
      (read?.title.length ?? 0) <= OBJECTION_LIMITS.title,
      (read?.body.length ?? 0) <= OBJECTION_LIMITS.body,
    ]).toEqual([true, true]);
  });

  test("keeps evidence up to its limit", () => {
    const evidence = Array.from({ length: 9 }, (_one, at) => `src/${at}.ts:1`);

    expect(readObjections([{ ...DRAFT, evidence }])[0]?.evidence).toHaveLength(
      OBJECTION_LIMITS.evidence,
    );
  });
});

describe("evidencePaths", () => {
  test("lists each path once, and no condition", () => {
    expect(
      evidencePaths([
        OBJECTION,
        {
          ...OBJECTION,
          evidence: [
            { kind: "code", path: "src/list.ts", line: 1 },
            { kind: "criterion", number: 1 },
            { kind: "code", path: "src/tag.ts", line: null },
          ],
        },
      ]),
    ).toEqual(["src/list.ts", "src/tag.ts"]);
  });
});

describe("checkObjections", () => {
  const reasonOf = (objection: Partial<Objection>) =>
    checkObjections([{ ...OBJECTION, ...objection }], FACTS)[0]?.reason;

  test.each<[string, Objection["evidence"][number]]>([
    [
      "the last line of a file",
      { kind: "code", path: "src/list.ts", line: 12 },
    ],
    ["a whole file", { kind: "code", path: "src/list.ts", line: null }],
    ["the last criterion", { kind: "criterion", number: 2 }],
    ["the last constraint", { kind: "constraint", number: 1 }],
  ])("accepts %s", (_name, evidence) => {
    expect(reasonOf({ evidence: [evidence] })).toBeUndefined();
  });

  test.each<[string, Objection["evidence"][number]]>([
    ["a line after the end", { kind: "code", path: "src/list.ts", line: 13 }],
    ["line 0", { kind: "code", path: "src/list.ts", line: 0 }],
    ["an unknown file", { kind: "code", path: "src/no.ts", line: null }],
    ["a criterion after the last", { kind: "criterion", number: 3 }],
    ["a constraint after the last", { kind: "constraint", number: 2 }],
  ])("refuses %s", (_name, evidence) => {
    expect(reasonOf({ evidence: [evidence] })).toBe("evidence_not_found");
  });

  test.each<[string, Partial<Objection>]>([
    ["no title", { title: "" }],
    ["no body", { body: "" }],
    ["no evidence", { evidence: [] }],
  ])("refuses an objection with %s", (_name, objection) => {
    expect(reasonOf(objection)).toBe("no_evidence");
  });

  test("drops only the evidence that is not there", () => {
    const [checked] = checkObjections(
      [
        {
          ...OBJECTION,
          evidence: [
            { kind: "criterion", number: 9 },
            { kind: "criterion", number: 1 },
          ],
        },
      ],
      FACTS,
    );

    expect(checked?.objection.evidence).toEqual([
      { kind: "criterion", number: 1 },
    ]);
  });
});

describe("receiveObjections", () => {
  const accepted = (label: Objection["label"], title: string) => ({
    objection: { ...OBJECTION, label, title },
    reason: undefined,
  });

  test("puts the strong objections first, in the order in which they came", () => {
    const { objections } = receiveObjections([
      accepted("imo", "a"),
      accepted("must", "b"),
      accepted("nits", "c"),
      accepted("must", "d"),
    ]);

    expect(objections.map(({ title }) => title)).toEqual(["b", "d", "c", "a"]);
  });

  test("keeps the label, the title and the reason of a refused objection", () => {
    expect(
      receiveObjections([
        { objection: OBJECTION, reason: "evidence_not_found" },
      ]),
    ).toEqual({
      objections: [],
      dropped: [
        {
          label: "must",
          title: OBJECTION.title,
          reason: "evidence_not_found",
        },
      ],
    });
  });

  test("drops the weakest objections over the limit", () => {
    const { objections, dropped } = receiveObjections([
      accepted("imo", "weak"),
      ...Array.from({ length: OBJECTION_LIMITS.objections }, () =>
        accepted("must", "strong"),
      ),
    ]);

    expect([objections.length, dropped]).toEqual([
      OBJECTION_LIMITS.objections,
      [{ label: "imo", title: "weak", reason: "over_count" }],
    ]);
  });
});

describe("joinRetried", () => {
  const checked = (
    title: string,
    reason: CheckedObjection["reason"],
    body = "first",
  ): CheckedObjection => ({ objection: { ...OBJECTION, title, body }, reason });
  const resultOf = (joined: readonly CheckedObjection[]) =>
    joined.map(({ objection, reason }) => [
      objection.title,
      objection.body,
      reason,
    ]);

  test("keeps what was accepted and what was not written again", () => {
    expect(
      resultOf(
        joinRetried(
          [checked("a", undefined), checked("b", "evidence_not_found")],
          [],
        ),
      ),
    ).toEqual([
      ["a", "first", undefined],
      ["b", "first", "evidence_not_found"],
    ]);
  });

  test("takes the new form of an objection that was refused", () => {
    expect(
      resultOf(
        joinRetried(
          [checked("b", "evidence_not_found")],
          [checked("b", undefined, "second")],
        ),
      ),
    ).toEqual([["b", "second", undefined]]);
  });

  test("does not take an accepted objection twice", () => {
    expect(
      resultOf(
        joinRetried(
          [checked("a", undefined)],
          [checked("a", undefined, "second")],
        ),
      ),
    ).toEqual([["a", "first", undefined]]);
  });

  test("keeps an objection that is refused again once", () => {
    expect(
      resultOf(
        joinRetried(
          [checked("b", "no_evidence")],
          [checked("b", "evidence_not_found", "second")],
        ),
      ),
    ).toEqual([["b", "second", "evidence_not_found"]]);
  });
});

describe("leavesMust", () => {
  test.each<[string, RefutationResult, boolean]>([
    ["a declined MUST", refuted([decided("must", "declined")]), true],
    ["an unanswered MUST", refuted([decided("must", null)]), true],
    ["a fixed MUST", refuted([decided("must", "fixed")]), false],
    ["a declined NITS", refuted([decided("nits", "declined")]), false],
    ["no objection", refuted([]), false],
    ["a skip", { outcome: "skipped", reason: "budget_short" }, false],
    ["a failure", { outcome: "failed", reason: "budget_cap" }, false],
    [
      "a record that cannot be read",
      { outcome: "failed", reason: "unreadable_record" },
      true,
    ],
  ])("answers for %s", (_name, result, expected) => {
    expect(leavesMust(result)).toBe(expected);
  });
});

describe("objectionCountsOf", () => {
  test("counts the objections by label and by answer", () => {
    expect(
      objectionCountsOf([
        decided("must", "fixed"),
        decided("must", "declined"),
        decided("nits", "fixed"),
        decided("imo", null),
      ]),
    ).toEqual({
      labels: { must: 2, nits: 1, imo: 1 },
      answers: { fixed: 2, declined: 1, unanswered: 1 },
    });
  });
});

describe("the guards of the reasons", () => {
  test.each([
    [isRefutationSkipReason, "budget_short", "budget_cap"],
    [isRefutationFailureReason, "no_report", "time_short"],
    [isRefutationAnswerStop, "no_answer", "no_report"],
  ])("%p knows its own values only", (guard, own, other) => {
    expect([guard(own), guard(other), guard(null)]).toEqual([
      true,
      false,
      false,
    ]);
  });
});
