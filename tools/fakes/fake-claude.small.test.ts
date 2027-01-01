import { describe, expect, test } from "bun:test";
import { userInfo } from "node:os";

import { claimJudgePrompt } from "@/server/application/run-work-item-claim-prompts";
import { coordinationReportPrompt } from "@/server/application/run-work-item-coordination-prompts";
import {
  designPrompt,
  designReportPrompt,
} from "@/server/application/run-work-item-design-prompts";
import { reportPrompt } from "@/server/application/run-work-item-investigation-prompts";
import {
  mockupPrompt,
  mockupReportPrompt,
} from "@/server/application/run-work-item-mockup-prompts";
import { preReviewReportPrompt } from "@/server/application/run-work-item-pre-review-prompts";
import {
  entryRepliesPrompt,
  implementPrompt,
  prBodyPrompt,
  revisionPrompt,
} from "@/server/application/run-work-item-prompts";
import {
  refutationPrompt,
  refutationReportPrompt,
} from "@/server/application/run-work-item-refutation-prompts";
import {
  requirementsPrompt,
  requirementsReportPrompt,
} from "@/server/application/run-work-item-requirements-prompts";
import {
  reviewReportPrompt,
  triagePrompt,
} from "@/server/application/run-work-item-review-prompts";
import { patternRoutingPrompt } from "@/server/application/work-item-pattern-routing-prompts";
import { readinessPrompt } from "@/server/application/work-item-readiness-prompts";
import { readAuditDefects } from "@/server/domain/audit-attribution";
import { SETTINGS_DENY_TOOLS_FILE } from "@/server/domain/extension";
import { parseJsonAnswer } from "@/server/domain/pr-text-answer";
import { CLAIM_JUDGE_FORMAT } from "@/server/infrastructure/agent/claim-judge";
import { claudeArgs } from "@/server/infrastructure/agent/claude-runner";
import { ENTRY_REPLIES_FORMAT } from "@/server/infrastructure/agent/entry-replies";
import { PATTERN_ROUTING_FORMAT } from "@/server/infrastructure/agent/pattern-routing";
import {
  PR_TEXT_FORMAT,
  SETUP_PR_TEXT_FORMAT,
} from "@/server/infrastructure/agent/pr-text";
import { READINESS_FORMAT } from "@/server/infrastructure/agent/readiness";
import { DESIGN_FORMAT } from "@/server/infrastructure/design-format";
import { DESIGN_MOCKUP_FORMAT } from "@/server/infrastructure/design-mockup-format";
import { DESIGN_REFUTATION_FORMAT } from "@/server/infrastructure/design-refutation-format";
import { INVESTIGATION_REPORT_FORMAT } from "@/server/infrastructure/investigation-report";
import { REQUIREMENTS_FORMAT } from "@/server/infrastructure/requirements-format";
import { REVIEW_COORDINATION_FORMAT } from "@/server/infrastructure/review-coordination";
import { REVIEW_TRIAGE_FORMAT } from "@/server/infrastructure/review-report";

import { agentRequest } from "./agent-request-fixtures";
import { CLAIM_CONTRADICTED } from "./claim-fixtures";
import {
  answersInText,
  asksForLocalPath,
  claimJudgeOutput,
  commitsNothing,
  entryReplies,
  FAKE_CLAUDE_REVISION_VERSION,
  FAKE_CLAUDE_VERSION,
  FAKE_DEFAULT_MODEL,
  FAKE_DEFECT_TITLE,
  FAKE_MOCKUP,
  initEvent,
  isClaimJudgeSchema,
  isDocumentReadPrompt,
  isEntryRepliesSchema,
  isPrBodySchema,
  isPrTextSchema,
  isReadinessSchema,
  isRevisionPrompt,
  LARGE_CHANGE_TITLE,
  modelNameOf,
  modelUsageOf,
  nextSession,
  parseClaudeArgs,
  patternRoutingOutput,
  prText,
  prTextAnswer,
  rateLimitEvent,
  READINESS_MISSING_TEXTS,
  readinessOutput,
  replyKindOf,
  resultEvent,
  revisionEntries,
  textAnswer,
  workFlavorOf,
  workItemDescription,
  workItemTitle,
} from "./fake-claude";
import { reviewOutputFor } from "./review-fixtures";
import { CHECKS_REPEAT } from "./stop-fixtures";

// `claude-runner.ts` が渡す引数。本物の `claudeArgs` が作る。手で書いた写しは持たない。
const PRINT_ARGS = claudeArgs("claude", agentRequest()).slice(1);

function printCall(args: readonly string[]) {
  const call = parseClaudeArgs(args);
  if (call.kind !== "print") throw new Error("Expected a print call");
  return call;
}

describe("parseClaudeArgs", () => {
  test("reads the login check", () => {
    expect(parseClaudeArgs(["auth", "status", "--json"]).kind).toBe(
      "auth_status",
    );
  });

  test("reads the model that is passed", () => {
    const args = [...PRINT_ARGS.slice(0, -2), "--model", "haiku", "--", "x"];

    expect(printCall(args).model).toBe("haiku");
  });

  test("reads no model when none is passed", () => {
    expect(printCall(PRINT_ARGS).model).toBeNull();
  });

  test("accepts --effort", () => {
    const args = [...PRINT_ARGS.slice(0, -2), "--effort", "high", "--", "x"];

    expect(printCall(args).kind).toBe("print");
  });

  test("reads the tools as a list", () => {
    expect(printCall(PRINT_ARGS).tools).toEqual(["Task", "Bash", "Read"]);
  });

  test("does not take the flag after the rules of --disallowedTools for a rule", () => {
    expect(printCall(PRINT_ARGS).mcpConfig).toBe("/ext/mcp.json");
  });

  test("rejects --disallowedTools without a rule", () => {
    const args = PRINT_ARGS.filter(
      (arg) => arg !== "Bash(git push:*)" && arg !== "Bash(gh:*)",
    );
    expect(() => parseClaudeArgs(args)).toThrow("unsupported call");
  });

  test("reads empty tools as no tools", () => {
    const args = PRINT_ARGS.map((arg) => (arg === "Task,Bash,Read" ? "" : arg));
    expect(printCall(args).tools).toEqual([]);
  });

  test("reads the permission mode", () => {
    expect(printCall(PRINT_ARGS).permissionMode).toBe("bypassPermissions");
  });

  test.each([
    ["mcpConfig", "/ext/mcp.json"],
    ["pluginDir", "/ext/plugin"],
  ] as const)("reads the extension path (%s)", (key, path) => {
    expect(printCall(PRINT_ARGS)[key]).toBe(path);
  });

  test("accepts the flag that keeps no session on disk", () => {
    const args = [
      ...PRINT_ARGS.slice(0, -2),
      "--no-session-persistence",
      "--",
      "prompt",
    ];

    expect(printCall(args).prompt).toBe("prompt");
  });

  test("takes everything after the separator as the prompt", () => {
    expect(printCall([...PRINT_ARGS, "more"]).prompt).toBe("do the work more");
  });

  test.each([
    ["resume", "--resume", "session-1", "session-1"],
    ["jsonSchema", "--json-schema", '{"type":"object"}', '{"type":"object"}'],
  ] as const)("reads the optional value (%s)", (key, flag, value, read) => {
    const args = [...PRINT_ARGS.slice(0, -2), flag, value, "--", "prompt"];
    expect(printCall(args)[key]).toBe(read);
  });

  test.each([
    ["resume", "resume"],
    ["jsonSchema", "jsonSchema"],
  ] as const)("leaves a missing optional value null (%s)", (_case, key) => {
    expect(printCall(PRINT_ARGS)[key]).toBeNull();
  });

  test("refuses --agents, which the real runner never passes", () => {
    const args = [
      ...PRINT_ARGS.slice(0, -2),
      "--agents",
      '{"reviewer":{}}',
      "--",
      "prompt",
    ];
    expect(() => parseClaudeArgs(args)).toThrow("unsupported");
  });

  test.each([
    ["unknown flag", ["-p", "--output-format", "stream-json", "--model", "x"]],
    ["missing print flag", ["--output-format", "stream-json", "--", "x"]],
    ["other output format", ["-p", "--output-format", "json", "--", "x"]],
    ["flag without a value", ["-p", "--output-format"]],
    ["unknown subcommand", ["mcp", "list"]],
  ])("rejects a call it does not imitate (%s)", (_case, args) => {
    expect(() => parseClaudeArgs(args)).toThrow("unsupported");
  });
});

describe("parseClaudeArgs for the settings file", () => {
  test("reads the settings file that is passed", () => {
    expect(printCall(PRINT_ARGS).settings).toBe("/ext/settings.json");
  });
});

describe("answersInText", () => {
  test("is true for the settings file that denies the tool calls", () => {
    expect(
      answersInText({ settings: `/ext/${SETTINGS_DENY_TOOLS_FILE}` }),
    ).toBe(true);
  });

  test.each([
    ["the settings file of a work launch", "/ext/settings.json"],
    ["the settings file without hooks", "/ext/settings.no-hooks.json"],
    ["no settings file", null],
  ])("is false for %s", (_case, settings) => {
    expect(answersInText({ settings })).toBe(false);
  });

  test("is true for the arguments that the real runner passes for such a launch", () => {
    const args = claudeArgs(
      "claude",
      agentRequest({ denyToolCalls: true }),
    ).slice(1);

    expect(answersInText(printCall(args))).toBe(true);
  });
});

describe("prTextAnswer", () => {
  test("is read by the reader of the pull request text", () => {
    expect(PR_TEXT_FORMAT.parseText(prTextAnswer("Add a cart"))).toEqual(
      prText("Add a cart"),
    );
  });
});

describe("textAnswer", () => {
  const SESSION = {
    title: "Add a cart",
    replyKinds: ["answer", "fix"],
  } as const;
  const REVISE = {
    kind: "revise",
    current: "Old body",
    template: { base: "## Template", additions: [] },
    nextNonce: () => "nonce",
  } as const;

  test("answers the replies in a json block that the reader of the replies accepts", () => {
    const text = textAnswer(
      entryRepliesPrompt(2, false, undefined, "text"),
      SESSION,
    );

    expect(
      ENTRY_REPLIES_FORMAT.parse(parseJsonAnswer(text), 2)?.map(
        (reply) => reply.kind,
      ),
    ).toEqual(["answer", "fix"]);
  });

  test("answers the replies with the same body as the structured answer", () => {
    const text = textAnswer(entryRepliesPrompt(1, false, undefined, "text"), {
      title: "Add a cart",
      replyKinds: ["fix"],
    });

    expect(parseJsonAnswer(text)).toEqual(
      entryReplies(entryRepliesPrompt(1, false), ["fix"]),
    );
  });

  test("answers the body alone in a json block that the reader of the body accepts", () => {
    const text = textAnswer(prBodyPrompt(REVISE, "text"), SESSION);

    expect(ENTRY_REPLIES_FORMAT.parsePrBody(parseJsonAnswer(text))).toBe(
      prText("Add a cart").body,
    );
  });

  test("answers the decision of a review in a json block that its reader accepts", () => {
    const text = textAnswer(triagePrompt(false, "text"), SESSION);

    expect(REVIEW_TRIAGE_FORMAT.parse(parseJsonAnswer(text))).toBeDefined();
  });

  test.each([
    ["a pre-PR review", preReviewReportPrompt(false, false, false, "text")],
    [
      "a pull request review",
      reviewReportPrompt(
        {
          retry: false,
          mode: "read_only",
          executed: false,
          stopReason: null,
          previousFindings: null,
          aspects: ["acceptance", "impact"],
          ciFailed: false,
          answer: "text",
        },
        () => "nonce",
      ),
    ],
  ])("answers the report of %s in a json block", (_name, prompt) => {
    expect(parseJsonAnswer(textAnswer(prompt, SESSION))).toEqual(
      reviewOutputFor("Add a cart", false),
    );
  });

  test("answers the requirements in a json block that their reader accepts", () => {
    const text = textAnswer(
      requirementsReportPrompt(false, [], "text"),
      SESSION,
    );

    expect(REQUIREMENTS_FORMAT.parse(parseJsonAnswer(text)).kind).toBe("read");
  });

  test("answers the design in a json block that its reader accepts", () => {
    const text = textAnswer(
      designReportPrompt(
        { criteriaCount: 1, splittable: true },
        false,
        [],
        "text",
      ),
      SESSION,
    );

    expect(
      DESIGN_FORMAT.parse(parseJsonAnswer(text), {
        criteriaCount: 1,
        splittable: true,
      }).kind,
    ).toBe("read");
  });

  test("answers no objection to a design in a json block that its reader accepts", () => {
    const text = textAnswer(refutationReportPrompt("text", undefined), SESSION);

    expect(
      DESIGN_REFUTATION_FORMAT.objections.parse(parseJsonAnswer(text)),
    ).toEqual([]);
  });

  test("draws a mockup in a json block that its reader accepts", () => {
    const text = textAnswer(mockupReportPrompt("text"), SESSION);

    expect(DESIGN_MOCKUP_FORMAT.parse(parseJsonAnswer(text))).toEqual({
      ...FAKE_MOCKUP,
      assumptions: [],
      openPoints: [],
    });
  });

  test("keeps every finding as a coordinator in a json block that its reader accepts", () => {
    const text = textAnswer(
      coordinationReportPrompt(false, false, "text"),
      SESSION,
    );

    expect(
      REVIEW_COORDINATION_FORMAT.parse(parseJsonAnswer(text)),
    ).toMatchObject({ merged: [], dropped: [] });
  });

  test("answers the pull request text in the marked lines for any other prompt", () => {
    expect(textAnswer("Write the pull request text.", SESSION)).toBe(
      prTextAnswer("Add a cart"),
    );
  });

  test("answers the report of an investigation with nothing found", () => {
    const text = textAnswer(reportPrompt(false, "text"), SESSION);

    expect(
      INVESTIGATION_REPORT_FORMAT.parse(parseJsonAnswer(text)),
    ).toMatchObject({ findings: [] });
  });

  test("finds a defect of the product in the report of an audit", () => {
    const text = textAnswer(reportPrompt(false, "text"), {
      ...SESSION,
      title: "マージ済みの PR の監査: acme/store-web#1",
    });
    const report = INVESTIGATION_REPORT_FORMAT.parse(parseJsonAnswer(text));

    expect(
      readAuditDefects(report?.findings ?? []).map(({ title }) => title),
    ).toEqual([FAKE_DEFECT_TITLE]);
  });
});

describe("patternRoutingOutput", () => {
  const promptOf = (title: string) =>
    patternRoutingPrompt(
      { title, description: "Details", imageCount: 0 },
      () => "n1",
    );

  test.each([
    [LARGE_CHANGE_TITLE, true],
    ["Show the stock", false],
  ])("finds a large change for the title %s: %s", (title, large) => {
    const answer = PATTERN_ROUTING_FORMAT.parse(
      patternRoutingOutput(promptOf(title)),
    );

    expect(answer?.findings.largeChange).toBe(large);
  });
});

describe("isDocumentReadPrompt", () => {
  test("is true for the prompt that asks to think about the requirements", () => {
    const prompt = requirementsPrompt(
      { title: "Show the stock", description: "Details" },
      () => "n1",
    );

    expect(isDocumentReadPrompt(prompt)).toBe(true);
  });

  test("is true for the prompt that asks to think about the design", () => {
    const prompt = designPrompt(
      { title: "Show the stock", description: "Details" },
      () => "n1",
    );

    expect(isDocumentReadPrompt(prompt)).toBe(true);
  });

  test("is true for the prompt that asks to refute the design", () => {
    const prompt = refutationPrompt(
      {
        item: { title: "Show the stock", description: "Details" },
        design: { summary: "S", approach: "A", files: [], openQuestions: [] },
        requirements: undefined,
        notes: [],
      },
      () => "n1",
    );

    expect(isDocumentReadPrompt(prompt)).toBe(true);
  });

  test("is true for the prompt that asks to read for a mockup", () => {
    expect(
      isDocumentReadPrompt(mockupPrompt("A box.", () => "n1", undefined)),
    ).toBe(true);
  });

  test("is false for the prompt that asks to implement", () => {
    expect(isDocumentReadPrompt("Implement the work item.")).toBe(false);
  });
});

describe("initEvent", () => {
  test("reports the model that the launch runs on", () => {
    expect(
      initEvent("s", printCall(PRINT_ARGS), found, "9.9.9", "claude-haiku-5-5")
        .model,
    ).toBe("claude-haiku-5-5");
  });

  test("reports the default model when none is given", () => {
    expect(initEvent("s", printCall(PRINT_ARGS), found).model).toBe(
      FAKE_DEFAULT_MODEL,
    );
  });

  const found = {
    mcpServers: ["docs"],
    plugin: { name: "afk", path: "/ext/plugin" },
    skills: ["afk:review"],
    agents: ["afk:planner"],
  };

  test("reports the tools it was given", () => {
    expect(initEvent("s", printCall(PRINT_ARGS), found).tools).toEqual([
      "Task",
      "Bash",
      "Read",
    ]);
  });

  test("adds the structured output tool when a schema is given", () => {
    const args = [...PRINT_ARGS.slice(0, -2), "--json-schema", "{}", "--", ""];
    expect(initEvent("s", printCall(args), found).tools).toContain(
      "StructuredOutput",
    );
  });

  test("names the MCP servers it found", () => {
    expect(initEvent("s", printCall(PRINT_ARGS), found).mcp_servers).toEqual([
      { name: "docs", status: "connected" },
    ]);
  });

  test("names the plugin it found", () => {
    expect(initEvent("s", printCall(PRINT_ARGS), found).plugins).toEqual([
      { name: "afk", path: "/ext/plugin" },
    ]);
  });

  test("reports no plugin when none was found", () => {
    expect(
      initEvent("s", printCall(PRINT_ARGS), { ...found, plugin: null }).plugins,
    ).toEqual([]);
  });

  test("reports the skills it found", () => {
    expect(initEvent("s", printCall(PRINT_ARGS), found).skills).toEqual([
      "afk:review",
    ]);
  });

  test("reports the agents it found", () => {
    expect(initEvent("s", printCall(PRINT_ARGS), found).agents).toEqual([
      "afk:planner",
    ]);
  });

  test("reports the version it was given", () => {
    expect(
      initEvent("s", printCall(PRINT_ARGS), found, "9.9.9").claude_code_version,
    ).toBe("9.9.9");
  });

  test("reports the permission mode it was given", () => {
    expect(initEvent("s", printCall(PRINT_ARGS), found).permissionMode).toBe(
      "bypassPermissions",
    );
  });
});

describe("rateLimitEvent", () => {
  test("reports a third of the five-hour window as used", () => {
    expect(
      rateLimitEvent(0).rate_limit_info.unifiedWindows.five_hour.utilization,
    ).toBe(0.34);
  });

  test("resets the five-hour window an hour later in Unix seconds", () => {
    expect(
      rateLimitEvent(1_000_000).rate_limit_info.unifiedWindows.five_hour
        .resetsAt,
    ).toBe(4600);
  });

  test("reports the weekly window as barely used", () => {
    expect(
      rateLimitEvent(0).rate_limit_info.unifiedWindows.seven_day.utilization,
    ).toBe(0.04);
  });

  test("resets the weekly window days later in Unix seconds", () => {
    expect(
      rateLimitEvent(1_000_000).rate_limit_info.unifiedWindows.seven_day
        .resetsAt,
    ).toBe(1000 + 3 * 24 * 60 * 60);
  });
});

describe("resultEvent", () => {
  test("carries the structured output when there is one", () => {
    expect(
      resultEvent({
        sessionId: "s",
        totalCostUsd: 1,
        text: "",
        structuredOutput: { title: "t", body: "b" },
        modelUsage: {},
      }).structured_output,
    ).toEqual({ title: "t", body: "b" });
  });

  test("leaves the structured output out when there is none", () => {
    expect(
      "structured_output" in
        resultEvent({
          sessionId: "s",
          totalCostUsd: 1,
          text: "",
          structuredOutput: null,
          modelUsage: {},
        }),
    ).toBe(false);
  });

  test("carries the usage of the models", () => {
    const modelUsage = modelUsageOf({ "claude-sonnet-5-5": 0.5 }, "x");

    expect(
      resultEvent({
        sessionId: "s",
        totalCostUsd: 0.5,
        text: "",
        structuredOutput: null,
        modelUsage,
      }).modelUsage,
    ).toBe(modelUsage);
  });
});

describe("modelNameOf", () => {
  test.each([
    ["fable", "claude-fable-5-5"],
    ["opus", "claude-opus-5-5"],
    ["sonnet", "claude-sonnet-5-5"],
    ["haiku", "claude-haiku-5-5"],
  ])("resolves the alias %s to a full name", (alias, name) => {
    expect(modelNameOf(alias, undefined)).toBe(name);
  });

  test("echoes a name that is not an alias as it was passed", () => {
    expect(modelNameOf("no-such-model", undefined)).toBe("no-such-model");
  });

  test("uses the default model for a new session with no model passed", () => {
    expect(modelNameOf(null, undefined)).toBe(FAKE_DEFAULT_MODEL);
  });

  test("keeps the model of the previous launch when none is passed", () => {
    expect(modelNameOf(null, "claude-haiku-5-5")).toBe("claude-haiku-5-5");
  });

  test("prefers the model that is passed over the previous one", () => {
    expect(modelNameOf("opus", "claude-haiku-5-5")).toBe("claude-opus-5-5");
  });
});

describe("modelUsageOf", () => {
  const COSTS = { "claude-sonnet-5-5": 0.15, "claude-haiku-5-5": 0.005 };

  test("keys the entries by the full name, in the order of use", () => {
    expect(Object.keys(modelUsageOf(COSTS, "claude-haiku-5-5"))).toEqual([
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ]);
  });

  test("marks only the model of this launch with canonicalModel", () => {
    const usage = modelUsageOf(COSTS, "claude-haiku-5-5");

    expect([
      "canonicalModel" in (usage["claude-sonnet-5-5"] ?? {}),
      usage["claude-haiku-5-5"]?.canonicalModel,
    ]).toEqual([false, "claude-haiku-5-5"]);
  });

  test("carries the cost of each model", () => {
    expect(
      modelUsageOf(COSTS, "claude-haiku-5-5")["claude-sonnet-5-5"]?.costUSD,
    ).toBe(0.15);
  });
});

describe("the model a session runs on", () => {
  const CALL = { resume: null, jsonSchema: null, prompt: "do it" } as const;

  test("is the default model for a session that names none", () => {
    expect(nextSession(undefined, CALL).model).toBe(FAKE_DEFAULT_MODEL);
  });

  test("is the one that the first call names", () => {
    expect(nextSession(undefined, { ...CALL, model: "haiku" }).model).toBe(
      "claude-haiku-5-5",
    );
  });

  test("stays on the previous model for a call that names none", () => {
    const first = nextSession(undefined, { ...CALL, model: "haiku" });

    expect(nextSession(first, { ...CALL, resume: "s" }).model).toBe(
      "claude-haiku-5-5",
    );
  });

  test("switches to the model that a later call names", () => {
    const first = nextSession(undefined, CALL);

    expect(
      nextSession(first, { ...CALL, resume: "s", model: "opus" }).model,
    ).toBe("claude-opus-5-5");
  });

  test("keeps the cost of the earlier model beside the cost of the later one", () => {
    const first = nextSession(undefined, CALL);

    expect(
      nextSession(first, { ...CALL, resume: "s", model: "haiku" }).modelCosts,
    ).toEqual({ "claude-sonnet-5-5": 0.42, "claude-haiku-5-5": 0.17 });
  });
});

describe("workItemTitle", () => {
  test("takes the fenced title", () => {
    expect(
      workItemTitle(
        "Implement.\n\n<work-item-title-n1>\nAdd a cart\n</work-item-title-n1>\n\n<work-item-description-n1>\nDetails\n</work-item-description-n1>",
      ),
    ).toBe("Add a cart");
  });

  test("falls back when the prompt has no title block", () => {
    expect(workItemTitle("Fix the checks.")).toBeNull();
  });
});

describe("the version a session reports", () => {
  const ITEM = { title: "Add a cart", description: "Details" };
  const CALL = { resume: null, jsonSchema: null } as const;
  const REVISION = revisionPrompt(
    ITEM,
    { entries: [{ kind: "screen", body: "Rename it" }] },
    "abc",
    () => "n1",
  );

  test("is the usual version for a first implementation", () => {
    expect(
      nextSession(undefined, {
        ...CALL,
        prompt: implementPrompt(ITEM, () => "n1"),
      }).claudeCodeVersion,
    ).toBe(FAKE_CLAUDE_VERSION);
  });

  test("is another version for the session of a change request, so that the version changes between attempts", () => {
    expect(
      nextSession(undefined, { ...CALL, prompt: REVISION }).claudeCodeVersion,
    ).toBe(FAKE_CLAUDE_REVISION_VERSION);
  });

  test("is kept when the session is continued by a call that is not a change request", () => {
    const previous = nextSession(undefined, { ...CALL, prompt: REVISION });

    expect(
      nextSession(previous, {
        resume: "s",
        jsonSchema: "{}",
        prompt: "Write the text of the pull request.",
      }).claudeCodeVersion,
    ).toBe(FAKE_CLAUDE_REVISION_VERSION);
  });
});

describe("nextSession", () => {
  test.each([
    ["first run", undefined, {}, 0.42],
    ["fix", { costUsd: 0.42, title: "t" }, { resume: "s" }, 0.59],
    [
      "pull request text",
      { costUsd: 0.42, title: "t" },
      { resume: "s", jsonSchema: "{}" },
      0.47,
    ],
  ] as const)(
    "adds the cost of the call to the session (%s)",
    (_case, previous, call, cost) => {
      expect(
        nextSession(previous, {
          resume: null,
          jsonSchema: null,
          prompt: "Implement.\n\nTitle",
          ...call,
        }).costUsd,
      ).toBeCloseTo(cost, 10);
    },
  );

  test("costs a call that answers in text like a call that gives a shape", () => {
    expect(
      nextSession(
        { costUsd: 0.42, title: "t" },
        {
          resume: "s",
          jsonSchema: null,
          settings: `/ext/${SETTINGS_DENY_TOOLS_FILE}`,
          prompt: "Write the text.",
        },
      ).costUsd,
    ).toBeCloseTo(0.47, 10);
  });

  test("costs the sample that cannot pay for a fix almost the whole budget in the first call", () => {
    const prompt = `Implement.\n\n<work-item-title-n1>\n${CHECKS_REPEAT.title}\n</work-item-title-n1>`;

    expect(
      nextSession(undefined, { resume: null, jsonSchema: null, prompt })
        .costUsd,
    ).toBeCloseTo(9.4, 10);
  });

  test("remembers the title from the first prompt", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt:
          "Implement.\n\n<work-item-title-n1>\nAdd a cart\n</work-item-title-n1>",
      }).title,
    ).toBe("Add a cart");
  });

  test("remembers that the first prompt is a re-review after a reply", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt:
          "次のタスクは、PR #1 のレビューです。\n\nこれは再レビューです。ファクトリーが前のレビューで書いた指摘に、返信がありました。",
      }).replyRereview,
    ).toBe(true);
  });

  test("keeps that the session is a re-review after a reply", () => {
    expect(
      nextSession(
        { costUsd: 0.42, title: "t", replyRereview: true },
        { resume: "s", jsonSchema: "{}", prompt: "Answer." },
      ).replyRereview,
    ).toBe(true);
  });

  test("does not mark an ordinary review as a re-review after a reply", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt: "次のタスクは、PR #1 のレビューです。",
      }).replyRereview,
    ).toBeUndefined();
  });

  test("keeps the title of the session when fixing", () => {
    expect(
      nextSession(
        { costUsd: 0.42, title: "Add a cart" },
        { resume: "s", jsonSchema: null, prompt: "Fix the checks." },
      ).title,
    ).toBe("Add a cart");
  });
});

describe("prText", () => {
  test("titles the pull request after the work item", () => {
    expect(prText("Add a cart").title).toBe("Add a cart");
  });

  test("falls back to a fixed title without one", () => {
    expect(prText(null).title).toBe("偽の claude の変更");
  });

  test("writes the claim of the fixture in the body of the item of the fixture", () => {
    expect(prText(CLAIM_CONTRADICTED.title).body).toContain(
      `- ${CLAIM_CONTRADICTED.statement}`,
    );
  });

  test("writes no claim in the body of another item", () => {
    expect(prText("Add a cart").body).not.toContain(
      CLAIM_CONTRADICTED.statement,
    );
  });
});

describe("isRevisionPrompt", () => {
  const ITEM = { title: "Add a cart", description: "Details" };

  test("recognizes the prompt the server writes for a change request", () => {
    const prompt = revisionPrompt(
      ITEM,
      { entries: [{ kind: "screen", body: "Rename it" }] },
      "abc",
      () => "n1",
    );

    expect(isRevisionPrompt(prompt)).toBe(true);
  });

  test("tells the prompt of a first implementation apart", () => {
    const prompt = implementPrompt(ITEM, () => "n1");

    expect(isRevisionPrompt(prompt)).toBe(false);
  });
});

describe("workFlavorOf", () => {
  const ITEM = { title: "Add a cart", description: "Details" };

  test("calls a first implementation an implementation", () => {
    expect(
      workFlavorOf({ resume: null, prompt: implementPrompt(ITEM, () => "n1") }),
    ).toBe("implement");
  });

  test("calls a resumed call a fix", () => {
    expect(
      workFlavorOf({
        resume: "session-1",
        prompt: "The verification failed.",
      }),
    ).toBe("fix");
  });

  test("calls the prompt of a change request a revision", () => {
    expect(
      workFlavorOf({
        resume: null,
        prompt: revisionPrompt(
          ITEM,
          { entries: [{ kind: "screen", body: "Rename it" }] },
          "abc",
          () => "n1",
        ),
      }),
    ).toBe("revision");
  });
});

describe("isEntryRepliesSchema", () => {
  test("recognizes the shape of the replies to a change request", () => {
    expect(isEntryRepliesSchema(ENTRY_REPLIES_FORMAT.jsonSchema)).toBe(true);
  });

  test("tells the shape of the pull request text apart", () => {
    expect(isEntryRepliesSchema(PR_TEXT_FORMAT.jsonSchema)).toBe(false);
  });
});

describe("entryReplies", () => {
  test("answers every entry of the request in the asked shape", () => {
    const replies = entryReplies(entryRepliesPrompt(3, false));

    expect(ENTRY_REPLIES_FORMAT.parse(replies, 3)).toHaveLength(3);
  });

  test("answers one entry when the prompt does not say how many", () => {
    expect(entryReplies("hello").replies).toHaveLength(1);
  });

  test("answers with the kind that was decided for each entry", () => {
    const replies = entryReplies(entryRepliesPrompt(3, false), [
      "answer",
      "decline",
      "fix",
    ]);

    expect(replies.replies.map((reply) => reply.kind)).toEqual([
      "answer",
      "decline",
      "fix",
    ]);
  });

  test("answers in the asked shape for every kind", () => {
    const replies = entryReplies(entryRepliesPrompt(3, false), [
      "answer",
      "decline",
      "fix",
    ]);

    expect(ENTRY_REPLIES_FORMAT.parse(replies, 3)).toHaveLength(3);
  });

  test("answers a question about a limit with a path on this machine", () => {
    const replies = entryReplies(
      entryRepliesPrompt(2, false),
      ["answer", "answer"],
      [true, false],
    );

    expect(
      replies.replies.map((reply) =>
        reply.body.includes(`/srv/${userInfo().username}/`),
      ),
    ).toEqual([true, false]);
  });

  test("does not point to a path on this machine when the entry is a fix", () => {
    const replies = entryReplies(entryRepliesPrompt(1, false), ["fix"], [true]);

    expect(replies.replies[0]?.body).not.toContain("/srv/");
  });

  test("writes an answer in Markdown with a code span", () => {
    const replies = entryReplies(entryRepliesPrompt(1, false), ["answer"]);

    expect(replies.replies[0]?.body).toContain("`git log -p`");
  });
});

describe("replyKindOf", () => {
  test.each([
    ["an ASCII question mark", "Is it on purpose?", "answer"],
    ["a full-width question mark", "なぜ、この名前なのですか？", "answer"],
    ["a question mark and a trailing space", "なぜですか? \n", "answer"],
    ["a request to rewrite", "全体を書き直してください。", "decline"],
    ["an ordinary request", "名前を直してください。", "fix"],
    ["a question mark in the middle", "なぜ?を使うかを説明に足して。", "fix"],
  ] as const)("reads %s", (_case, text, kind) => {
    expect(replyKindOf(text)).toBe(kind);
  });
});

describe("revisionEntries", () => {
  const ITEM = { title: "Add a cart", description: "Details" };

  test("reads the entries of a revision prompt in order", () => {
    const prompt = revisionPrompt(
      ITEM,
      {
        entries: [
          { kind: "screen", body: "First.\nSecond line." },
          { kind: "screen", body: "Third?" },
        ],
      },
      "abc",
      () => "n1",
    );

    expect(revisionEntries(prompt)).toEqual(["First.\nSecond line.", "Third?"]);
  });

  test("reads nothing from the prompt of a first implementation", () => {
    expect(revisionEntries(implementPrompt(ITEM, () => "n1"))).toEqual([]);
  });
});

describe("commitsNothing", () => {
  test.each([
    ["a run that is not a revision", undefined, false],
    ["a revision run without entries", [], false],
    ["only answers", ["answer", "answer"], true],
    ["an answer and a decline", ["answer", "decline"], true],
    ["a fix among answers", ["answer", "fix"], false],
  ] as const)("decides for %s", (_case, kinds, expected) => {
    expect(commitsNothing(kinds)).toBe(expected);
  });
});

describe("nextSession and the reply kinds", () => {
  const PROMPT = revisionPrompt(
    { title: "Add a cart", description: "" },
    {
      entries: [
        { kind: "screen", body: "Why?" },
        { kind: "screen", body: "Rewrite all of it. 書き直してください。" },
      ],
    },
    "abc",
    () => "n1",
  );

  test("decides the kind of each entry from the first prompt of a revision run", () => {
    const session = nextSession(undefined, {
      resume: null,
      jsonSchema: null,
      prompt: PROMPT,
    });

    expect(session.replyKinds).toEqual(["answer", "decline"]);
  });

  test("keeps the kinds for the call that asks for the replies", () => {
    const session = nextSession(
      { costUsd: 0.42, title: "t", replyKinds: ["answer", "decline"] },
      { resume: "s", jsonSchema: "{}", prompt: entryRepliesPrompt(2, false) },
    );

    expect(session.replyKinds).toEqual(["answer", "decline"]);
  });

  test("finds the entry that asks for a path on this machine", () => {
    expect([
      asksForLocalPath("注文番号が6桁を超えたときは、どうなりますか?"),
      asksForLocalPath("件名の長さに、上限はありますか?"),
    ]).toEqual([true, false]);
  });

  test("decides for each entry whether the reply points to a path on this machine", () => {
    const session = nextSession(undefined, {
      resume: null,
      jsonSchema: null,
      prompt: revisionPrompt(
        { title: "Add a cart", description: "" },
        {
          entries: [
            { kind: "screen", body: "6桁を超えたら?" },
            { kind: "screen", body: "Why?" },
          ],
        },
        "abc",
        () => "n1",
      ),
    });

    expect(session.replyLocalPath).toEqual([true, false]);
  });

  test("keeps that for the call that asks for the replies", () => {
    const session = nextSession(
      { costUsd: 0.42, title: "t", replyLocalPath: [true] },
      { resume: "s", jsonSchema: "{}", prompt: entryRepliesPrompt(1, false) },
    );

    expect(session.replyLocalPath).toEqual([true]);
  });

  test("has no kinds for a run that is not a revision", () => {
    const session = nextSession(undefined, {
      resume: null,
      jsonSchema: null,
      prompt: implementPrompt({ title: "t", description: "" }, () => "n1"),
    });

    expect(session.replyKinds).toBeUndefined();
  });
});

function readinessPromptOf(description: string): string {
  return readinessPrompt(
    {
      title: "検索を速くする",
      description,
      kind: "feature",
      product: null,
    },
    () => "n1",
  );
}

describe("isReadinessSchema", () => {
  test("recognizes the shape of the readiness answer", () => {
    expect(isReadinessSchema(READINESS_FORMAT.jsonSchema)).toBe(true);
  });

  test("tells the shape of the pull request text apart", () => {
    expect(isReadinessSchema(PR_TEXT_FORMAT.jsonSchema)).toBe(false);
  });
});

describe("isPrTextSchema", () => {
  test("recognizes the shape of the pull request text", () => {
    expect(isPrTextSchema(PR_TEXT_FORMAT.jsonSchema)).toBe(true);
  });

  test("tells the shape of the setup pull request text apart", () => {
    expect(isPrTextSchema(SETUP_PR_TEXT_FORMAT.jsonSchema)).toBe(false);
  });

  test("tells the shape of the readiness answer apart", () => {
    expect(isPrTextSchema(READINESS_FORMAT.jsonSchema)).toBe(false);
  });

  test("does not take an unknown shape for the pull request text", () => {
    expect(isPrTextSchema('{"properties":{"foo":{"type":"string"}}}')).toBe(
      false,
    );
  });
});

describe("workItemDescription", () => {
  test("takes the fenced description", () => {
    expect(workItemDescription(readinessPromptOf("遅い。"))).toBe("遅い。");
  });

  test("takes an empty description as an empty text", () => {
    expect(workItemDescription(readinessPromptOf(""))).toBe("");
  });

  test("returns null when the prompt has no description block", () => {
    expect(workItemDescription("Fix the checks.")).toBeNull();
  });
});

describe("readinessOutput", () => {
  test("answers that nothing is missing for an item with a description", () => {
    expect(
      READINESS_FORMAT.parse(readinessOutput(readinessPromptOf("遅い。"))),
    ).toEqual([]);
  });

  test.each([
    ["an empty description", ""],
    ["a description of spaces", "  \n "],
  ])("lists what is missing for %s", (_case, description) => {
    expect(
      READINESS_FORMAT.parse(readinessOutput(readinessPromptOf(description))),
    ).toEqual([...READINESS_MISSING_TEXTS]);
  });

  test("answers that nothing is missing when the prompt has no description block", () => {
    expect(READINESS_FORMAT.parse(readinessOutput("Fix the checks."))).toEqual(
      [],
    );
  });
});

describe("isClaimJudgeSchema", () => {
  test("recognizes the shape of the judge of the claims", () => {
    expect(isClaimJudgeSchema(CLAIM_JUDGE_FORMAT.jsonSchema)).toBe(true);
  });

  test("tells the shape of the pull request text apart", () => {
    expect(isClaimJudgeSchema(PR_TEXT_FORMAT.jsonSchema)).toBe(false);
  });
});

describe("claimJudgeOutput", () => {
  function promptOf(body: string): string {
    return claimJudgePrompt(
      {
        body,
        checks: [],
        fixCount: 0,
        files: undefined,
        criteria: [],
        review: undefined,
        commands: undefined,
      },
      () => "n1",
    );
  }

  test("raises no claim by default", () => {
    expect(
      CLAIM_JUDGE_FORMAT.parse(
        claimJudgeOutput(promptOf(prText("Add a cart").body)),
      ),
    ).toEqual([]);
  });

  test("raises the claim that the body of the fixture holds", () => {
    expect(
      CLAIM_JUDGE_FORMAT.parse(
        claimJudgeOutput(promptOf(prText(CLAIM_CONTRADICTED.title).body)),
      ),
    ).toEqual([
      {
        quote: CLAIM_CONTRADICTED.statement,
        verdict: "contradicted",
        reason: CLAIM_CONTRADICTED.reason,
      },
    ]);
  });

  test("does not hold the claim of the fixture in the fixed part of the prompt", () => {
    expect(promptOf("本文")).not.toContain(CLAIM_CONTRADICTED.statement);
  });
});

describe("isPrBodySchema", () => {
  test("recognizes the shape that asks for the pull request body alone", () => {
    expect(isPrBodySchema(ENTRY_REPLIES_FORMAT.prBodyJsonSchema)).toBe(true);
  });

  test("tells the shape of the replies apart, which may also hold a body", () => {
    expect(isPrBodySchema(ENTRY_REPLIES_FORMAT.jsonSchema)).toBe(false);
  });

  test("tells the shape of the pull request text apart", () => {
    expect(isPrBodySchema(PR_TEXT_FORMAT.jsonSchema)).toBe(false);
  });
});
