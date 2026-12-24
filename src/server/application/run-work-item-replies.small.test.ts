import { describe, expect, test } from "bun:test";

import type { AgentOutcome } from "@/server/application/ports/agent-runner";
import type { EntryReply } from "@/server/application/ports/change-request-repository";
import type { EntryReplyDraft } from "@/server/application/ports/entry-replies";
import {
  type RunContext,
  RunFailure,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  BASE,
  fakeContext,
  HEAD,
} from "@/server/application/run-work-item-context.test-support";
import { recordEntryReplies } from "@/server/application/run-work-item-replies";
import {
  type ChangeRequest,
  type ChangeRequestEntry,
  CONFLICT_GONE_REPLY_BODY,
  FALLBACK_FIX_REPLY_BODY,
  limitedReplyBody,
} from "@/server/domain/change-request";
import type { LaunchPurpose } from "@/server/domain/launch-purpose";
import type { LaunchLabel } from "@/server/domain/work-log";

const NOW = new Date("2026-12-09T09:00:00.000Z");

function entry(
  id: string,
  reply: ChangeRequestEntry["reply"] = null,
): ChangeRequestEntry {
  return { id, kind: "screen", github: null, body: `Body of ${id}`, reply };
}

function requestOf(entries: readonly ChangeRequestEntry[]): ChangeRequest {
  return {
    id: "request-1",
    workItemId: "item-1",
    originRunId: "run-1",
    entries,
    requestedAt: NOW,
    runId: "run-2",
    withdrawnAt: null,
  };
}

const TWO = requestOf([entry("entry-1"), entry("entry-2")]);

// エージェントが、後の修正で解けたと答える、PR 前の指摘。
const RESOLVED = [{ finding: 2, commit: "abcdef1" }];

function completed(
  structuredOutput: unknown,
): Extract<AgentOutcome, { kind: "completed" }> {
  return {
    kind: "completed",
    sessionId: "session-1",
    totalCostUsd: 1,
    resultText: "text",
    structuredOutput,
    durationMs: 1,
    rateLimit: null,
  };
}

const DRAFTS: readonly EntryReplyDraft[] = [
  { entry: 1, kind: "fix", body: "Renamed it." },
  { entry: 2, kind: "answer", body: "It is on purpose." },
];

type Asked = { prompt: string; jsonSchema: string };

// 文で答える起動の結果。`value` を、`json` の囲み1つに入れた文にする。
function jsonText(value: unknown): string {
  return ["Here it is.", "```json", JSON.stringify(value), "```"].join("\n");
}

// `answers` は、頼むたびに返す結果。`Error` なら投げる。`keeps` が真なら、キャッシュを読める起動(`answerKeepingCache`)で、囲みの中に入れて返す。
function setUp(options: {
  answers: readonly unknown[];
  keeps?: boolean;
  resolution?: RunContext["resolution"];
}) {
  const asked: Asked[] = [];
  const kept: { prompt: string; label: LaunchLabel | undefined }[] = [];
  const purposes: LaunchPurpose[] = [];
  const recorded: { replies: readonly EntryReply[]; at: Date }[] = [];
  const parsedWith: [unknown, number][] = [];
  let next = 0;
  const context = fakeContext(NOW, {
    resolution: options.resolution ?? null,
    session: {
      work: async (): Promise<never> => {
        throw new Error("the reply call does not work");
      },
      read: async (): Promise<never> => {
        throw new Error("the reply call does not read");
      },
      answerKeepingCache: async (prompt, purpose, label) => {
        asked.push({ prompt, jsonSchema: "none" });
        kept.push({ prompt, label });
        purposes.push(purpose);
        const value = options.answers[next];
        next += 1;
        return { ...completed(undefined), resultText: jsonText(value) };
      },
      keepsCache: () => options.keeps === true,
      answer: async (prompt, jsonSchema, purpose) => {
        asked.push({ prompt, jsonSchema });
        purposes.push(purpose);
        const value = options.answers[next];
        next += 1;
        if (value instanceof Error) throw value;
        return completed(value);
      },
    },
    deps: {
      entryReplies: {
        jsonSchema: "SCHEMA",
        prBodyJsonSchema: "BODY_SCHEMA",
        parse: (value, count) => {
          parsedWith.push([value, count]);
          if (value === "short") return DRAFTS.slice(0, 1);
          return value === "valid" || value === "valid-with-body"
            ? DRAFTS
            : undefined;
        },
        parsePrBody: (value) =>
          value === "valid-with-body" ? "New body" : undefined,
        parseResolvedFindings: (value) =>
          value === "valid-with-body" ? RESOLVED : [],
      },
      changeRequests: {
        findByRunId: () => undefined,
        recordReplies: (replies, at) => {
          recorded.push({ replies, at });
        },
        clearReplies: () => undefined,
      },
    },
  });
  return { context, asked, kept, purposes, recorded, parsedWith };
}

describe("the time of the earlier checks in the body", () => {
  const BODY = { current: "Old body" };

  test("is the head of the pull request before the run", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, true, BODY);

    expect(world.asked[0]?.prompt).toContain(
      `(\`${BASE.slice(0, 7)}\` までに確認)`,
    );
  });

  test("is the head before the merge when the run took in the default branch", async () => {
    const world = setUp({
      answers: ["valid"],
      resolution: {
        headSha: HEAD,
        targetSha: "d".repeat(40),
        conflicts: [],
        identity: { name: "A", email: "a@example.com" },
      },
    });

    await recordEntryReplies(world.context, TWO, true, BODY);

    expect(world.asked[0]?.prompt).toContain(
      `(\`${HEAD.slice(0, 7)}\` までに確認)`,
    );
  });
});

describe("recordEntryReplies", () => {
  test("asks without any tool, with the schema of the replies", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.asked.map((call) => call.jsonSchema)).toEqual(["SCHEMA"]);
  });

  test("asks for the replies under the text purpose", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.purposes).toEqual(["text"]);
  });

  test("asks for the body alone under the text purpose", async () => {
    const replied = requestOf([
      entry("entry-1", { kind: "fix", body: "Done.", repliedAt: NOW }),
    ]);
    const world = setUp({ answers: ["valid-with-body"] });

    await recordEntryReplies(world.context, replied, true, {
      current: "Old body",
    });

    expect(world.purposes).toEqual(["text"]);
  });

  test("asks for as many replies as there are entries", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.parsedWith).toEqual([["valid", 2]]);
  });

  test("stores the reply of each entry by the id of the entry", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.recorded[0]?.replies).toEqual([
      { entryId: "entry-1", kind: "fix", body: "Renamed it." },
      { entryId: "entry-2", kind: "answer", body: "It is on purpose." },
    ]);
  });

  test("stores the replies with the time of the clock", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.recorded[0]?.at).toEqual(NOW);
  });

  test("returns the kinds of the replies in the order of the entries", async () => {
    const world = setUp({ answers: ["valid"] });

    const { kinds } = await recordEntryReplies(world.context, TWO, true);

    expect(kinds).toEqual(["fix", "answer"]);
  });

  test("asks once more when the first answer cannot be read", async () => {
    const world = setUp({ answers: ["broken", "valid"] });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.asked).toHaveLength(2);
  });

  test("tells the agent on the second ask that the first answer was unusable", async () => {
    const world = setUp({ answers: ["broken", "valid"] });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.asked[1]?.prompt).toStartWith("前の答えは");
  });

  test("does not tell the agent about a retry on the first ask", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.asked[0]?.prompt).not.toContain("前の答え");
  });

  test("stores the second answer when the first was unusable", async () => {
    const world = setUp({ answers: ["broken", "valid"] });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.recorded).toHaveLength(1);
  });

  test("asks again when the answer has fewer replies than the entries", async () => {
    const world = setUp({ answers: ["short", "valid"] });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.asked).toHaveLength(2);
  });

  test("stops asking after the second unusable answer", async () => {
    const world = setUp({ answers: ["broken", "broken", "valid"] });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.asked).toHaveLength(2);
  });

  test("marks every entry as fixed with the fixed body when there are commits", async () => {
    const world = setUp({ answers: ["broken", "broken"] });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.recorded[0]?.replies).toEqual([
      { entryId: "entry-1", kind: "fix", body: FALLBACK_FIX_REPLY_BODY },
      { entryId: "entry-2", kind: "fix", body: FALLBACK_FIX_REPLY_BODY },
    ]);
  });

  test("returns fix for every entry after the fallback", async () => {
    const world = setUp({ answers: ["broken", "broken"] });

    const { kinds } = await recordEntryReplies(world.context, TWO, true);

    expect(kinds).toEqual(["fix", "fix"]);
  });

  test("fails with no_commits when there are no commits", async () => {
    const world = setUp({ answers: ["broken", "broken"] });

    const error = await recordEntryReplies(world.context, TWO, false).catch(
      (thrown: unknown) => thrown,
    );

    expect(error).toMatchObject({ kind: "no_commits" });
  });

  test("stores nothing when it fails for lack of commits", async () => {
    const world = setUp({ answers: ["broken", "broken"] });

    await recordEntryReplies(world.context, TWO, false).catch(() => undefined);

    expect(world.recorded).toEqual([]);
  });

  test("does not ask when every entry already has a reply", async () => {
    const replied = requestOf([
      entry("entry-1", { kind: "answer", body: "Because.", repliedAt: NOW }),
    ]);
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, replied, false);

    expect(world.asked).toEqual([]);
  });

  test("returns the kinds of the stored replies when it does not ask", async () => {
    const replied = requestOf([
      entry("entry-1", { kind: "decline", body: "No.", repliedAt: NOW }),
      entry("entry-2", { kind: "answer", body: "Because.", repliedAt: NOW }),
    ]);
    const world = setUp({ answers: [] });

    const { kinds } = await recordEntryReplies(world.context, replied, false);

    expect(kinds).toEqual(["decline", "answer"]);
  });

  test("asks again for all entries when only some of them have a reply", async () => {
    const partly = requestOf([
      entry("entry-1", { kind: "fix", body: "Done.", repliedAt: NOW }),
      entry("entry-2"),
    ]);
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, partly, true);

    expect(world.asked).toHaveLength(1);
  });
});

describe("recordEntryReplies for the pull request body", () => {
  const COPY = { current: "Old body" };

  test("returns the findings that the agent says a later fix resolved", async () => {
    const world = setUp({ answers: ["valid-with-body"] });

    const replied = await recordEntryReplies(world.context, TWO, true, COPY);

    expect(replied.resolvedFindings).toEqual(RESOLVED);
  });

  test("does not read the resolved findings when it does not ask for the body", async () => {
    const world = setUp({ answers: ["valid-with-body"] });

    const replied = await recordEntryReplies(world.context, TWO, true);

    expect(replied.resolvedFindings).toEqual([]);
  });

  test("lists the unfixed findings of the review before the pull request", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, true, {
      ...COPY,
      openFindings: [
        {
          number: 2,
          finding: {
            path: "src/a.ts",
            line: null,
            label: "imo",
            title: "Slow loop",
            body: "",
            checked: [],
          },
        },
      ],
    });

    expect(world.asked[0]?.prompt).toContain(
      "<pre-pr-findings-nonce>\n[2] imo src/a.ts Slow loop\n</pre-pr-findings-nonce>",
    );
  });

  test("returns the body that the agent wrote next to the replies", async () => {
    const world = setUp({ answers: ["valid-with-body"] });

    const replied = await recordEntryReplies(world.context, TWO, true, COPY);

    expect(replied.prBody).toBe("New body");
  });

  test("asks for the section of the changed tests when it is given the tests", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, true, {
      ...COPY,
      changedTests: ["src/a.test.ts"],
    });

    expect(world.asked[0]?.prompt).toContain(
      "<changed-tests-nonce>\nsrc/a.test.ts\n</changed-tests-nonce>",
    );
  });

  test("does not ask for the section when no test changed", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, true, COPY);

    expect(world.asked[0]?.prompt).not.toContain("既存のテスト");
  });

  test("returns no body when the agent did not write one", async () => {
    const world = setUp({ answers: ["valid"] });

    const replied = await recordEntryReplies(world.context, TWO, true, COPY);

    expect(replied.prBody).toBeUndefined();
  });

  test("asks for the body with the copy, the template and the base of the pull request", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, true, COPY);

    expect(world.asked[0]?.prompt).toContain(
      "<current-pr-body-nonce>\nOld body\n</current-pr-body-nonce>",
    );
  });

  test("gives the factory template", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, true, COPY);

    expect(world.asked[0]?.prompt).toContain(
      "<pr-template-nonce>\nfactory template\n</pr-template-nonce>",
    );
  });

  test("does not ask for the body when the factory has no copy", async () => {
    const world = setUp({ answers: ["valid-with-body"] });

    await recordEntryReplies(world.context, TWO, true, { current: null });

    expect(world.asked[0]?.prompt).toContain(
      "この PR の本文は、今回は書き換えません。",
    );
  });

  test("returns no body when the factory has no copy, even if the agent wrote one", async () => {
    const world = setUp({ answers: ["valid-with-body"] });

    const replied = await recordEntryReplies(world.context, TWO, true, {
      current: null,
    });

    expect(replied.prBody).toBeUndefined();
  });

  test("does not talk about the body when the run added no commits", async () => {
    const world = setUp({ answers: ["valid"] });

    await recordEntryReplies(world.context, TWO, false);

    expect(world.asked[0]?.prompt).not.toContain("prBody");
  });

  test("returns no body when the run added no commits, even if the agent wrote one", async () => {
    const world = setUp({ answers: ["valid-with-body"] });

    const replied = await recordEntryReplies(world.context, TWO, false);

    expect(replied.prBody).toBeUndefined();
  });

  test("reads the body of the answer that it accepted, after asking again", async () => {
    const world = setUp({ answers: ["broken", "valid-with-body"] });

    const replied = await recordEntryReplies(world.context, TWO, true, COPY);

    expect(replied.prBody).toBe("New body");
  });

  test("returns no body after the fallback", async () => {
    const world = setUp({ answers: ["broken", "broken"] });

    const replied = await recordEntryReplies(world.context, TWO, true, COPY);

    expect(replied.prBody).toBeUndefined();
  });

  describe("when the replies are already stored", () => {
    const STORED = requestOf([
      entry("entry-1", { kind: "fix", body: "Done.", repliedAt: NOW }),
    ]);

    test("asks for the body alone, with the schema of the body", async () => {
      const world = setUp({ answers: ["valid-with-body"] });

      await recordEntryReplies(world.context, STORED, true, COPY);

      expect(world.asked.map((call) => call.jsonSchema)).toEqual([
        "BODY_SCHEMA",
      ]);
    });

    test("asks with the prompt of the body alone", async () => {
      const world = setUp({ answers: ["valid-with-body"] });

      await recordEntryReplies(world.context, STORED, true, COPY);

      expect(world.asked[0]?.prompt).toStartWith(
        "作業は終わりました。修正依頼への答えは、書かなくてかまいません。",
      );
    });

    test("returns the body that the agent wrote", async () => {
      const world = setUp({ answers: ["valid-with-body"] });

      const result = await recordEntryReplies(
        world.context,
        STORED,
        true,
        COPY,
      );

      expect(result.prBody).toBe("New body");
    });

    test("returns the findings that the agent says a later fix resolved", async () => {
      const world = setUp({ answers: ["valid-with-body"] });

      const result = await recordEntryReplies(
        world.context,
        STORED,
        true,
        COPY,
      );

      expect(result.resolvedFindings).toEqual(RESOLVED);
    });

    test("returns the stored kinds", async () => {
      const world = setUp({ answers: ["valid-with-body"] });

      const result = await recordEntryReplies(
        world.context,
        STORED,
        true,
        COPY,
      );

      expect(result.kinds).toEqual(["fix"]);
    });

    test("returns no body when the agent returns none", async () => {
      const world = setUp({ answers: ["nothing"] });

      const result = await recordEntryReplies(
        world.context,
        STORED,
        true,
        COPY,
      );

      expect(result.prBody).toBeUndefined();
    });

    test("stores no reply again", async () => {
      const world = setUp({ answers: ["valid-with-body"] });

      await recordEntryReplies(world.context, STORED, true, COPY);

      expect(world.recorded).toEqual([]);
    });

    test("does not ask when the factory has no copy", async () => {
      const world = setUp({ answers: ["valid-with-body"] });

      await recordEntryReplies(world.context, STORED, true, { current: null });

      expect(world.asked).toEqual([]);
    });

    test("does not ask when the run added no commit", async () => {
      const world = setUp({ answers: ["valid-with-body"] });

      await recordEntryReplies(world.context, STORED, false);

      expect(world.asked).toEqual([]);
    });
  });
});

describe("recordEntryReplies at a limit of the run", () => {
  const COPY = { current: "Old body" };
  const STORED = requestOf([
    entry("entry-1", { kind: "answer", body: "Done.", repliedAt: NOW }),
  ]);
  const LIMITS = ["budget_exceeded", "time_exceeded"] as const;

  test.each(LIMITS)(
    "stores for every entry that no reply was written on %s",
    async (limit) => {
      const world = setUp({ answers: [new RunFailure(limit, "used up")] });

      await recordEntryReplies(world.context, TWO, true, COPY);

      expect(world.recorded.map(({ replies }) => replies)).toEqual([
        [
          { entryId: "entry-1", kind: "fix", body: limitedReplyBody(limit) },
          { entryId: "entry-2", kind: "fix", body: limitedReplyBody(limit) },
        ],
      ]);
    },
  );

  test.each(LIMITS)("returns no body and the limit on %s", async (limit) => {
    const world = setUp({ answers: [new RunFailure(limit, "used up")] });

    const result = await recordEntryReplies(world.context, TWO, true, COPY);

    expect(result).toEqual({
      kinds: ["fix", "fix"],
      prBody: undefined,
      resolvedFindings: [],
      limit,
    });
  });

  test("says that no reply was written when the second ask reaches the limit", async () => {
    const world = setUp({
      answers: ["broken", new RunFailure("budget_exceeded", "used up")],
    });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.recorded[0]?.replies[0]?.body).toBe(
      limitedReplyBody("budget_exceeded"),
    );
  });

  test("still answers that the conflict was gone", async () => {
    const world = setUp({
      answers: [new RunFailure("budget_exceeded", "used up")],
    });
    const request = requestOf([{ ...entry("entry-1"), kind: "conflict" }]);

    await recordEntryReplies(world.context, request, true);

    expect(world.recorded[0]?.replies).toEqual([
      { entryId: "entry-1", kind: "answer", body: CONFLICT_GONE_REPLY_BODY },
    ]);
  });

  test.each(LIMITS)(
    "throws the failure on %s when there are no commits",
    async (limit) => {
      const failure = new RunFailure(limit, "used up");
      const world = setUp({ answers: [failure] });

      const error = await recordEntryReplies(world.context, TWO, false).catch(
        (thrown: unknown) => thrown,
      );

      expect([error, world.recorded]).toEqual([failure, []]);
    },
  );

  test.each([
    ["another failure", new RunFailure("agent_error", "broken")],
    ["the usage limit", new UsageLimitReached(null)],
  ])("throws %s even when there are commits", async (_case, failure) => {
    const world = setUp({ answers: [failure] });

    const error = await recordEntryReplies(world.context, TWO, true).catch(
      (thrown: unknown) => thrown,
    );

    expect([error, world.recorded]).toEqual([failure, []]);
  });

  test.each(LIMITS)(
    "keeps the stored replies when the ask for the body alone ends on %s",
    async (limit) => {
      const world = setUp({ answers: [new RunFailure(limit, "used up")] });

      const result = await recordEntryReplies(
        world.context,
        STORED,
        true,
        COPY,
      );

      expect([result, world.recorded]).toEqual([
        { kinds: ["answer"], prBody: undefined, resolvedFindings: [], limit },
        [],
      ]);
    },
  );

  test("throws another failure of the ask for the body alone", async () => {
    const failure = new RunFailure("agent_error", "broken");
    const world = setUp({ answers: [failure] });

    const error = await recordEntryReplies(
      world.context,
      STORED,
      true,
      COPY,
    ).catch((thrown: unknown) => thrown);

    expect(error).toBe(failure);
  });
});

describe("recordEntryReplies in the cache of the session", () => {
  const COPY = { current: "Old body" };
  const STORED = requestOf([
    entry("entry-1", { kind: "fix", body: "Done.", repliedAt: NOW }),
  ]);

  test("asks the launch that keeps the cache, not the launch without tools", async () => {
    const world = setUp({ answers: ["valid"], keeps: true });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.kept).toHaveLength(1);
  });

  test("asks for the replies under the text purpose", async () => {
    const world = setUp({ answers: ["valid"], keeps: true });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.purposes).toEqual(["text"]);
  });

  test("names the launch as the one that writes the replies", async () => {
    const world = setUp({ answers: ["valid"], keeps: true });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.kept[0]?.label).toBe("replying");
  });

  test("asks for the answer in a json block", async () => {
    const world = setUp({ answers: ["valid"], keeps: true });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.kept[0]?.prompt).toContain(
      "- 答えは、`json` の囲み1つだけにしてください。",
    );
  });

  test("reads the replies out of the json block", async () => {
    const world = setUp({ answers: ["valid"], keeps: true });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.parsedWith).toEqual([["valid", 2]]);
  });

  test("stores the replies that it read", async () => {
    const world = setUp({ answers: ["valid"], keeps: true });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.recorded[0]?.replies).toEqual([
      { entryId: "entry-1", kind: "fix", body: "Renamed it." },
      { entryId: "entry-2", kind: "answer", body: "It is on purpose." },
    ]);
  });

  test("returns the body that it read out of the same block", async () => {
    const world = setUp({ answers: ["valid-with-body"], keeps: true });

    const replied = await recordEntryReplies(world.context, TWO, true, COPY);

    expect(replied.prBody).toBe("New body");
  });

  test("asks once more in the cache when the first answer cannot be read", async () => {
    const world = setUp({ answers: ["broken", "valid"], keeps: true });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.kept).toHaveLength(2);
  });

  test("tells on the second ask that the first answer was unusable", async () => {
    const world = setUp({ answers: ["broken", "valid"], keeps: true });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.kept[1]?.prompt).toStartWith("前の答えは");
  });

  test("keeps the format in the second ask", async () => {
    const world = setUp({ answers: ["broken", "valid"], keeps: true });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.kept[1]?.prompt).toContain(
      "- 答えは、`json` の囲み1つだけにしてください。",
    );
  });

  test("stores the fixed body of the fallback, not the unreadable answer", async () => {
    const world = setUp({ answers: ["broken", "broken"], keeps: true });

    await recordEntryReplies(world.context, TWO, true);

    expect(world.recorded[0]?.replies.map((reply) => reply.body)).toEqual([
      FALLBACK_FIX_REPLY_BODY,
      FALLBACK_FIX_REPLY_BODY,
    ]);
  });

  test("fails with no_commits after two unreadable answers when there are no commits", async () => {
    const world = setUp({ answers: ["broken", "broken"], keeps: true });

    const error = await recordEntryReplies(world.context, TWO, false).catch(
      (thrown: unknown) => thrown,
    );

    expect(error).toMatchObject({ kind: "no_commits" });
  });

  test("asks for the body alone in the cache, under the text purpose", async () => {
    const world = setUp({ answers: ["valid-with-body"], keeps: true });

    await recordEntryReplies(world.context, STORED, true, COPY);

    expect(world.purposes).toEqual(["text"]);
  });

  test("asks for the body alone in a json block", async () => {
    const world = setUp({ answers: ["valid-with-body"], keeps: true });

    await recordEntryReplies(world.context, STORED, true, COPY);

    expect(world.kept[0]?.prompt).toContain(
      "  - 囲みの中は、`prBody` だけを持つ、JSON の値1つです。",
    );
  });

  test("returns the body alone that it read out of the block", async () => {
    const world = setUp({ answers: ["valid-with-body"], keeps: true });

    const result = await recordEntryReplies(world.context, STORED, true, COPY);

    expect(result.prBody).toBe("New body");
  });

  test("returns no body when the block of the body alone cannot be read", async () => {
    const world = setUp({ answers: ["nothing"], keeps: true });

    const result = await recordEntryReplies(world.context, STORED, true, COPY);

    expect(result.prBody).toBeUndefined();
  });
});
