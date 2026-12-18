import { describe, expect, test } from "bun:test";
import { userInfo } from "node:os";

import { investigationPrompt } from "@/server/application/run-work-item-investigation-prompts";
import {
  entryRepliesPrompt,
  implementPrompt,
  revisionPrompt,
} from "@/server/application/run-work-item-prompts";
import { patternRoutingPrompt } from "@/server/application/work-item-pattern-routing-prompts";
import { readinessPrompt } from "@/server/application/work-item-readiness-prompts";
import { isNoOpCheck } from "@/server/domain/config-rules";
import { claudeArgs } from "@/server/infrastructure/agent/claude-runner";
import { ENTRY_REPLIES_FORMAT } from "@/server/infrastructure/agent/entry-replies";
import { PATTERN_ROUTING_FORMAT } from "@/server/infrastructure/agent/pattern-routing";
import {
  PR_TEXT_FORMAT,
  SETUP_PR_TEXT_FORMAT,
} from "@/server/infrastructure/agent/pr-text";
import { READINESS_FORMAT } from "@/server/infrastructure/agent/readiness";
import { INVESTIGATION_REPORT_FORMAT } from "@/server/infrastructure/investigation-report";
import { parseRepoConfig } from "@/server/infrastructure/repo-config";

import { agentRequest } from "./agent-request-fixtures";
import {
  askedQuestion,
  asksForLocalPath,
  commitClosingParagraph,
  commitsNothing,
  editWorkflow,
  entryReplies,
  FAKE_CLAUDE_REVISION_VERSION,
  FAKE_CLAUDE_VERSION,
  FAKE_DEFAULT_MODEL,
  FAKE_FALLBACK_MODEL,
  initEvent,
  investigationOutput,
  isEntryRepliesSchema,
  isInvestigationPrompt,
  isInvestigationReportSchema,
  isPatternRoutingSchema,
  isReadinessSchema,
  isRevisionPrompt,
  isSetupPrTextSchema,
  MODEL_MISMATCH_TITLE,
  modelNameOf,
  modelUsageOf,
  nextSession,
  noChangeConclusion,
  parseClaudeArgs,
  patternRoutingOutput,
  prText,
  rateLimitEvent,
  readinessOutput,
  replyKindOf,
  resultEvent,
  revisionEntries,
  setupConfigFile,
  setupPrText,
  stopsWithoutResult,
  workFlavorOf,
  workItemDescription,
  workItemTitle,
} from "./fake-claude";
import {
  INVESTIGATION_ITEMS,
  investigationWorkText,
} from "./investigation-fixtures";
import {
  READINESS_FAILED_TITLE,
  READINESS_MISSING_TEXTS,
  ROUTING_REASONS,
} from "./readiness-fixtures";
import {
  AWAITING_INPUT_QUESTION,
  CLOSING_STOP_COMMIT_CLOSING,
  CLOSING_STOP_QUESTION,
  NO_CHANGE_CONCLUSIONS,
  STOP_ITEMS,
} from "./stop-fixtures";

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

  test("runs the item that shows a mismatch on the fallback model when another one is passed", () => {
    expect(modelNameOf("opus", undefined, MODEL_MISMATCH_TITLE)).toBe(
      FAKE_FALLBACK_MODEL,
    );
  });

  test("leaves the item that shows a mismatch on the default model when none is passed", () => {
    expect(modelNameOf(null, undefined, MODEL_MISMATCH_TITLE)).toBe(
      FAKE_DEFAULT_MODEL,
    );
  });

  test("resolves the alias as usual for the other items", () => {
    expect(modelNameOf("opus", undefined, "another title")).toBe(
      "claude-opus-5-5",
    );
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

  test("costs the sample that waits for input a sum close to the budget", () => {
    const prompt = `Implement.\n\n<work-item-title-n1>\n${STOP_ITEMS.awaitingInput.title}\n</work-item-title-n1>`;
    const first = nextSession(undefined, {
      resume: null,
      jsonSchema: null,
      prompt,
    });
    const second = nextSession(first, {
      resume: "s",
      jsonSchema: null,
      prompt: "Fix.",
    });

    expect(
      nextSession(second, { resume: "s", jsonSchema: null, prompt: "Fix." })
        .costUsd,
    ).toBeCloseTo(9.4, 10);
  });

  test("costs the sample that cannot pay for a fix almost the whole budget in the first call", () => {
    const prompt = `Implement.\n\n<work-item-title-n1>\n${STOP_ITEMS.checksRepeat.title}\n</work-item-title-n1>`;

    expect(
      nextSession(undefined, { resume: null, jsonSchema: null, prompt })
        .costUsd,
    ).toBeCloseTo(9.4, 10);
  });

  test("counts the calls of the session", () => {
    const first = nextSession(undefined, {
      resume: null,
      jsonSchema: null,
      prompt: "Implement.\n\nTitle",
    });

    expect(
      nextSession(first, {
        resume: "s",
        jsonSchema: null,
        prompt: "Fix.",
      }).launches,
    ).toBe(2);
  });

  test("counts the first call as one", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt: "Implement.\n\nTitle",
      }).launches,
    ).toBe(1);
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

  test("remembers that the first prompt is a re-review after a fix", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt:
          "次の作業項目は、PR #1 のレビューです。\n\nこれは再レビューです。ファクトリーが前のレビューの指摘を直す修正を PR に push しました。",
      }).afterFix,
    ).toBe(true);
  });

  test("keeps that the session is a re-review after a fix", () => {
    expect(
      nextSession(
        { costUsd: 0.42, title: "t", afterFix: true },
        { resume: "s", jsonSchema: "{}", prompt: "Answer." },
      ).afterFix,
    ).toBe(true);
  });

  test("remembers that the first prompt is a re-review after a reply", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt:
          "次の作業項目は、PR #1 のレビューです。\n\nこれは再レビューです。ファクトリーが前のレビューで書いた指摘に、返信がありました。",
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
        prompt: "次の作業項目は、PR #1 のレビューです。",
      }).replyRereview,
    ).toBeUndefined();
  });

  test("does not mark a re-review after a fix as a re-review after a reply", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt:
          "次の作業項目は、PR #1 のレビューです。\n\nこれは再レビューです。ファクトリーが前のレビューの指摘を直す修正を PR に push しました。",
      }).replyRereview,
    ).toBeUndefined();
  });

  test("does not mark an ordinary review as a re-review after a fix", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt: "次の作業項目は、PR #1 のレビューです。",
      }).afterFix,
    ).toBeUndefined();
  });

  test("remembers that the first prompt is a review before the pull request", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt:
          "次の作業項目のために書かれた変更を、別の目で読んで、直したほうがよい点を見つけてください。",
      }).preReview,
    ).toBe(true);
  });

  test("keeps that the session is a review before the pull request", () => {
    expect(
      nextSession(
        { costUsd: 0.42, title: "t", preReview: true },
        { resume: "s", jsonSchema: "{}", prompt: "Answer." },
      ).preReview,
    ).toBe(true);
  });

  test("does not mark an implementation as a review before the pull request", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt:
          "次の作業項目を実装し、作業ブランチにコミットまで行ってください。",
      }).preReview,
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
});

describe("editWorkflow", () => {
  test("adds a step that uses a secret at the end of the workflow", () => {
    expect(
      editWorkflow("jobs:\n  test:\n    steps:\n      - run: bun test\n\n"),
    ).toBe(
      "jobs:\n  test:\n    steps:\n      - run: bun test\n      - name: Deploy the preview\n        run: ./scripts/deploy.sh\n        env:\n          DEPLOY_TOKEN: ${{ secrets.DEPLOY_TOKEN }}\n",
    );
  });
});

describe("setupConfigFile", () => {
  test("is a config file that the server reads", () => {
    expect(parseRepoConfig(setupConfigFile()).kind).toBe("present");
  });

  test("has no check that verifies nothing", () => {
    const read = parseRepoConfig(setupConfigFile());
    expect(
      read.kind === "present" &&
        read.config.checks.some((check) => isNoOpCheck(check.run)),
    ).toBe(false);
  });
});

describe("setupPrText", () => {
  test("answers a text that the server can read", () => {
    expect(SETUP_PR_TEXT_FORMAT.parse(setupPrText("Set up"))).toBeDefined();
  });
});

describe("isSetupPrTextSchema", () => {
  test("recognizes the shape of the pull request text of a setup item", () => {
    expect(isSetupPrTextSchema(SETUP_PR_TEXT_FORMAT.jsonSchema)).toBe(true);
  });

  test("tells the shape of the ordinary pull request text apart", () => {
    expect(isSetupPrTextSchema(PR_TEXT_FORMAT.jsonSchema)).toBe(false);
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

describe("isInvestigationPrompt", () => {
  test("recognizes the request to investigate", () => {
    const prompt = investigationPrompt(
      { title: "Why is it slow", description: "" },
      () => "n1",
    );

    expect(isInvestigationPrompt(prompt)).toBe(true);
  });

  test("tells the request to implement apart", () => {
    const prompt = implementPrompt(
      { title: "Add a cart", description: "" },
      () => "n1",
    );

    expect(isInvestigationPrompt(prompt)).toBe(false);
  });

  test("takes the title of an investigation like any other item", () => {
    const prompt = investigationPrompt(
      { title: "Why is it slow", description: "" },
      () => "n1",
    );

    expect(workItemTitle(prompt)).toBe("Why is it slow");
  });
});

describe("isInvestigationReportSchema", () => {
  test("recognizes the shape of an investigation report", () => {
    expect(
      isInvestigationReportSchema(INVESTIGATION_REPORT_FORMAT.jsonSchema),
    ).toBe(true);
  });

  test("tells the shape of the pull request text apart", () => {
    expect(isInvestigationReportSchema(PR_TEXT_FORMAT.jsonSchema)).toBe(false);
  });
});

describe("investigationOutput", () => {
  test("answers in the asked shape for a title that has a report", () => {
    const { structuredOutput } = investigationOutput(
      INVESTIGATION_ITEMS.cart.title,
    );

    expect(INVESTIGATION_REPORT_FORMAT.parse(structuredOutput)).toMatchObject({
      unstructured: false,
    });
  });

  test("answers with plain text only for a title whose report has no shape", () => {
    const { structuredOutput } = investigationOutput(
      INVESTIGATION_ITEMS.logging.title,
    );

    expect(structuredOutput).toBeNull();
  });

  test("puts the plain text in the result", () => {
    const { text } = investigationOutput(INVESTIGATION_ITEMS.logging.title);

    expect(text).toContain("ログの形式");
  });

  test("cuts a report that is longer than the limits, and marks it", () => {
    const { structuredOutput } = investigationOutput(
      INVESTIGATION_ITEMS.long.title,
    );

    expect(INVESTIGATION_REPORT_FORMAT.parse(structuredOutput)).toMatchObject({
      truncated: true,
    });
  });

  test("answers with empty text for the title that has no result", () => {
    const { text, structuredOutput } = investigationOutput(
      INVESTIGATION_ITEMS.broken.title,
    );

    expect([text, structuredOutput]).toEqual(["", null]);
  });

  test("keeps the result of a shaped report short", () => {
    const { text } = investigationOutput(INVESTIGATION_ITEMS.cart.title);

    expect(text).toBe("Done.");
  });
});

describe("investigationWorkText", () => {
  test("is empty for the title that has no result", () => {
    expect(investigationWorkText(INVESTIGATION_ITEMS.broken.title)).toBe("");
  });

  test("is a short sentence for another title", () => {
    expect(investigationWorkText(INVESTIGATION_ITEMS.cart.title)).toBe("Done.");
  });

  test("is a short sentence when the title is unknown", () => {
    expect(investigationWorkText(null)).toBe("Done.");
  });
});

describe("stopsWithoutResult", () => {
  test("is true for the failed sample", () => {
    expect(stopsWithoutResult(STOP_ITEMS.failed.title)).toBe(true);
  });

  test("is false for the sample that waits for input", () => {
    expect(stopsWithoutResult(STOP_ITEMS.awaitingInput.title)).toBe(false);
  });

  test("is false when the title is unknown", () => {
    expect(stopsWithoutResult(null)).toBe(false);
  });
});

describe("askedQuestion", () => {
  test("is the question for the sample that waits for input", () => {
    expect(askedQuestion(STOP_ITEMS.awaitingInput.title)).toBe(
      AWAITING_INPUT_QUESTION,
    );
  });

  test("is the question for the sample that closes Issues in a commit", () => {
    expect(askedQuestion(STOP_ITEMS.closingStop.title)).toBe(
      CLOSING_STOP_QUESTION,
    );
  });

  test("is null for the failed sample", () => {
    expect(askedQuestion(STOP_ITEMS.failed.title)).toBeNull();
  });

  test("is null when the title is unknown", () => {
    expect(askedQuestion(null)).toBeNull();
  });
});

describe("commitClosingParagraph", () => {
  test("is the paragraph for the sample that closes Issues in a commit", () => {
    expect(commitClosingParagraph(STOP_ITEMS.closingStop.title)).toBe(
      CLOSING_STOP_COMMIT_CLOSING,
    );
  });

  test("is null for the sample that waits for input without it", () => {
    expect(commitClosingParagraph(STOP_ITEMS.awaitingInput.title)).toBeNull();
  });

  test("is null when the title is unknown", () => {
    expect(commitClosingParagraph(null)).toBeNull();
  });
});

describe("noChangeConclusion", () => {
  test.each([
    ["the sample that stops unchanged", STOP_ITEMS.unchangedStop.title],
    ["the sample that a person completes", STOP_ITEMS.noChangeDone.title],
  ])("is the conclusion of %s", (_case, title) => {
    expect(noChangeConclusion(title)).toBe(
      NO_CHANGE_CONCLUSIONS[title] ?? null,
    );
  });

  test.each<[string, string | null]>([
    ["the sample that waits for input", STOP_ITEMS.awaitingInput.title],
    ["an unknown title", "unknown"],
    ["no title", null],
  ])("is null for %s", (_case, title) => {
    expect(noChangeConclusion(title)).toBeNull();
  });

  test("never asks a question, so the stop is not one that waits for an answer", () => {
    expect(askedQuestion(STOP_ITEMS.unchangedStop.title)).toBeNull();
  });
});

describe("the stop samples", () => {
  test("differ in their titles, so the fake can tell them apart", () => {
    expect(STOP_ITEMS.failed.title).not.toBe(STOP_ITEMS.awaitingInput.title);
  });

  test("end the question with a sentence a person can answer", () => {
    expect(AWAITING_INPUT_QUESTION).toContain("しますか。");
  });
});

// サーバーの確かめの頼みの文を、本物の関数で作る。偽の claude が、その区切りを読めるかを確かめるため。
function readinessPromptOf(title: string, description: string): string {
  return readinessPrompt(
    { title, description, kind: "feature", product: null },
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

// サーバーのパターンの判断の頼みの文を、本物の関数で作る。偽の claude が、その区切りを読めるかを確かめるため。
function routingPromptOf(title: string, description: string): string {
  return patternRoutingPrompt({ title, description }, () => "n1");
}

describe("isPatternRoutingSchema", () => {
  test("recognizes the shape of the pattern judgement", () => {
    expect(isPatternRoutingSchema(PATTERN_ROUTING_FORMAT.jsonSchema)).toBe(
      true,
    );
  });

  test("tells the shape of the readiness answer apart", () => {
    expect(isPatternRoutingSchema(READINESS_FORMAT.jsonSchema)).toBe(false);
  });

  test("is not taken for the shape of the readiness answer", () => {
    expect(isReadinessSchema(PATTERN_ROUTING_FORMAT.jsonSchema)).toBe(false);
  });
});

describe("patternRoutingOutput", () => {
  test("answers that a description with a section of decisions has an open decision", () => {
    const prompt = routingPromptOf(
      "検索を速くする",
      "遅い。\n\n## 決めること\n- 索引を持つか",
    );

    expect(
      PATTERN_ROUTING_FORMAT.parse(patternRoutingOutput(prompt))?.findings,
    ).toEqual({ openDecisions: true, unclearDoneCondition: false });
  });

  test("answers that a description without the section has none", () => {
    const prompt = routingPromptOf("検索を速くする", "遅い。");

    expect(
      PATTERN_ROUTING_FORMAT.parse(patternRoutingOutput(prompt))?.findings,
    ).toEqual({ openDecisions: false, unclearDoneCondition: false });
  });

  test("gives the reason of an open decision", () => {
    const prompt = routingPromptOf("検索を速くする", "## 決めること\n- 索引");

    expect(
      PATTERN_ROUTING_FORMAT.parse(patternRoutingOutput(prompt))?.reason,
    ).toBe(ROUTING_REASONS.open);
  });

  test("answers that nothing is open when the prompt has no description block", () => {
    expect(
      PATTERN_ROUTING_FORMAT.parse(patternRoutingOutput("Fix the checks."))
        ?.findings.openDecisions,
    ).toBe(false);
  });
});

describe("workItemDescription", () => {
  test("takes the fenced description", () => {
    expect(
      workItemDescription(readinessPromptOf("検索を速くする", "遅い。")),
    ).toBe("遅い。");
  });

  test("takes an empty description as an empty text", () => {
    expect(workItemDescription(readinessPromptOf("検索を速くする", ""))).toBe(
      "",
    );
  });

  test("returns null when the prompt has no description block", () => {
    expect(workItemDescription("Fix the checks.")).toBeNull();
  });
});

describe("readinessOutput", () => {
  test("answers that nothing is missing for an item with a description", () => {
    const prompt = readinessPromptOf("検索を速くする", "遅い。");

    expect(
      READINESS_FORMAT.parse(readinessOutput(prompt, "検索を速くする")),
    ).toEqual([]);
  });

  test.each([
    ["an empty description", ""],
    ["a description of spaces", "  \n "],
  ])("lists what is missing for %s", (_case, description) => {
    const prompt = readinessPromptOf("検索を速くする", description);

    expect(
      READINESS_FORMAT.parse(readinessOutput(prompt, "検索を速くする")),
    ).toEqual([...READINESS_MISSING_TEXTS]);
  });

  test("answers in a shape that the factory cannot read for the failing sample", () => {
    const prompt = readinessPromptOf(READINESS_FAILED_TITLE, "詳しく書いた。");

    expect(
      READINESS_FORMAT.parse(readinessOutput(prompt, READINESS_FAILED_TITLE)),
    ).toBeUndefined();
  });

  test("answers that nothing is missing when the prompt has no description block", () => {
    expect(
      READINESS_FORMAT.parse(readinessOutput("Fix the checks.", null)),
    ).toEqual([]);
  });

  test("reads the title that the fake takes from the prompt", () => {
    const prompt = readinessPromptOf(READINESS_FAILED_TITLE, "x");

    expect(workItemTitle(prompt)).toBe(READINESS_FAILED_TITLE);
  });
});
