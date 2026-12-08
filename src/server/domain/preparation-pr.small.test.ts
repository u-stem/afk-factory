import { describe, expect, test } from "bun:test";

import type { ApprovedConfig, ConfigDraft } from "@/server/domain/config-draft";
import {
  preparationBranch,
  preparationPrBody,
  preparationPrTitle,
} from "@/server/domain/preparation-pr";
import type {
  ClaudeMdOutcome,
  VerificationRecord,
} from "@/server/domain/preparation-verification";
import { AGENT_BRANCH_PREFIXES } from "@/server/domain/run";

const DRAFT: ConfigDraft = {
  setup: [
    {
      run: "bun install",
      source: { path: "package.json", key: null },
      reason: "installs @acme/tools for #12",
    },
  ],
  checks: [
    {
      name: "test",
      run: "bun test",
      source: null,
      reason: "runs the tests",
    },
  ],
  prTemplate: null,
  protectedPaths: [],
  excluded: [],
  removedChecks: [],
  reviewPoints: [],
  claudeMd: null,
};

const APPROVAL: ApprovedConfig = {
  setup: ["bun install"],
  checks: [{ name: "test", run: "bun test" }],
  prTemplate: null,
  protectedPaths: [],
};

const PASSED: VerificationRecord = {
  commands: [
    { phase: "setup", name: null, run: "bun install", ok: true },
    { phase: "checks", name: "test", run: "bun test", ok: true },
  ],
  claudeMd: { kind: "none" },
};

function body(
  input: {
    readonly draft?: ConfigDraft;
    readonly approval?: ApprovedConfig;
    readonly verification?: VerificationRecord;
  } = {},
): string {
  return preparationPrBody({
    draft: input.draft ?? DRAFT,
    approval: input.approval ?? APPROVAL,
    verification: input.verification ?? PASSED,
  });
}

// 本文の行のうち、コードの範囲の外にある文。
function outsideCode(text: string): string {
  return text.replaceAll(/(`+)(?:(?!\1)[\s\S])*?\1/g, "");
}

describe("preparationBranch", () => {
  test.each([
    [1, "chore/afk-config"],
    [2, "chore/afk-config-2"],
    [3, "chore/afk-config-3"],
  ])("names candidate %d", (attempt, branch) => {
    expect(preparationBranch(attempt)).toBe(branch);
  });

  test.each([1, 2, 3])(
    "starts candidate %d with an agent branch prefix",
    (attempt) => {
      expect(
        AGENT_BRANCH_PREFIXES.some((prefix) =>
          preparationBranch(attempt).startsWith(prefix),
        ),
      ).toBe(true);
    },
  );
});

describe("preparationPrTitle", () => {
  test("names the config file alone when no CLAUDE.md is added", () => {
    expect(preparationPrTitle({ kind: "none" })).toBe(
      ".afk-factory/config.json を足す",
    );
  });

  test.each<ClaudeMdOutcome>([
    { kind: "exists", path: "AGENTS.md" },
    { kind: "ignored" },
    { kind: "dropped" },
  ])("names the config file alone for a CLAUDE.md that is $kind", (outcome) => {
    expect(preparationPrTitle(outcome)).toBe(".afk-factory/config.json を足す");
  });

  test("names both files when the CLAUDE.md is added", () => {
    expect(preparationPrTitle({ kind: "added" })).toBe(
      ".afk-factory/config.json と CLAUDE.md を足す",
    );
  });
});

describe("preparationPrBody", () => {
  test("builds the body of a passed verification", () => {
    expect(body()).toBe(
      [
        "リポジトリの準備のための PR です。`.afk-factory/config.json` を1つ足すだけで、ほかのファイルは変えません。",
        "マージすると、これらのコマンドが人のいない間に流れます。",
        "#### 判断が要る点",
        "- なし",
        "#### 準備のコマンド（`setup`）",
        "- `bun install`: 通った",
        "#### 検証（`checks`）",
        "- `test`: `bun test`: 通った",
        "#### 入れなかったコマンド",
        "- なし",
        "#### 消えた検証",
        "- なし",
        "#### 人の確認が要る変更",
        "- ファクトリーの設定（.afk-factory/）を変えた: `.afk-factory/config.json`",
      ].join("\n\n"),
    );
  });

  describe("for the CLAUDE.md outcome", () => {
    const withOutcome = (claudeMd: ClaudeMdOutcome) =>
      body({ verification: { ...PASSED, claudeMd } });
    const lines = (claudeMd: ClaudeMdOutcome) =>
      withOutcome(claudeMd).split("\n\n");

    test("adds nothing for none", () => {
      expect(withOutcome({ kind: "none" })).toBe(body());
    });

    test("says it adds both files for added", () => {
      expect(lines({ kind: "added" })[0]).toBe(
        "リポジトリの準備のための PR です。`.afk-factory/config.json` と `CLAUDE.md` の2つを足すだけで、ほかのファイルは変えません。",
      );
    });

    test("asks the human to check the added CLAUDE.md", () => {
      expect(lines({ kind: "added" })[1]).toBe(
        "`CLAUDE.md` は、エージェントが書いた案で、実装のエージェントが従う指示になります。中身を確かめてからマージしてください。",
      );
    });

    test("flags the added CLAUDE.md for the human to review", () => {
      expect(withOutcome({ kind: "added" }).split("\n")).toContain(
        "- エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた: `CLAUDE.md`",
      );
    });

    test("keeps the flag of the config file when the CLAUDE.md is added", () => {
      expect(withOutcome({ kind: "added" }).split("\n")).toContain(
        "- ファクトリーの設定（.afk-factory/）を変えた: `.afk-factory/config.json`",
      );
    });

    test.each<[string, ClaudeMdOutcome, string]>([
      [
        "exists",
        { kind: "exists", path: "AGENTS.md" },
        "`AGENTS.md` が既にあるので、`CLAUDE.md` は足していません。",
      ],
      [
        "ignored",
        { kind: "ignored" },
        "git が `CLAUDE.md` を無視しているので、足していません。",
      ],
      [
        "dropped",
        { kind: "dropped" },
        "`CLAUDE.md` を置いた検証が落ち、外すと通ったので、足していません。",
      ],
    ])(
      "says why a CLAUDE.md that is %s was not added",
      (_kind, outcome, sentence) => {
        expect(lines(outcome)[1]).toBe(sentence);
      },
    );

    test.each<ClaudeMdOutcome>([
      { kind: "exists", path: "AGENTS.md" },
      { kind: "ignored" },
      { kind: "dropped" },
    ])(
      "keeps the first sentence of the config file alone for $kind",
      (outcome) => {
        expect(lines(outcome)[0]).toBe(
          "リポジトリの準備のための PR です。`.afk-factory/config.json` を1つ足すだけで、ほかのファイルは変えません。",
        );
      },
    );

    test.each<ClaudeMdOutcome>([
      { kind: "exists", path: "AGENTS.md" },
      { kind: "ignored" },
      { kind: "dropped" },
    ])("does not flag a CLAUDE.md that is $kind", (outcome) => {
      expect(withOutcome(outcome)).not.toContain("エージェントへの指示");
    });

    test("puts the path of an existing file only in a code span", () => {
      expect(
        outsideCode(withOutcome({ kind: "exists", path: "docs/@team/#12" })),
      ).not.toMatch(/@|#\d/);
    });
  });

  test.each([
    ["setup", "- `bun ci`（直したもの）: 通った"],
    ["checks", "- `test`: `bun test --bail`（直したもの）: 通った"],
  ])("marks a command the human edited in %s", (_phase, line) => {
    const approval: ApprovedConfig = {
      ...APPROVAL,
      setup: ["bun ci"],
      checks: [{ name: "test", run: "bun test --bail" }],
    };
    const verification: VerificationRecord = {
      commands: [
        { phase: "setup", name: null, run: "bun ci", ok: true },
        { phase: "checks", name: "test", run: "bun test --bail", ok: true },
      ],
      claudeMd: { kind: "none" },
    };
    expect(body({ approval, verification }).split("\n")).toContain(line);
  });

  test("shows a command that failed", () => {
    const verification: VerificationRecord = {
      commands: [
        { phase: "setup", name: null, run: "bun install", ok: true },
        { phase: "checks", name: "test", run: "bun test", ok: false },
      ],
      claudeMd: { kind: "none" },
    };
    expect(body({ verification }).split("\n")).toContain(
      "- `test`: `bun test`: 落ちた",
    );
  });

  test("shows a command without a recorded result as not run", () => {
    expect(
      body({
        verification: { commands: [], claudeMd: { kind: "none" } },
      }).split("\n"),
    ).toContain("- `bun install`: 流していない");
  });

  test("shows an empty setup as none", () => {
    expect(
      body({
        approval: { ...APPROVAL, setup: [] },
        verification: {
          commands: PASSED.commands.slice(1),
          claudeMd: { kind: "none" },
        },
      }),
    ).toContain("#### 準備のコマンド（`setup`）\n\n- なし\n\n");
  });

  test.each([
    [
      "the agent",
      { by: "agent", run: "make deploy", reason: "needs a token" },
      "- `make deploy`: エージェントが外しました。理由: `needs a token`",
    ],
    [
      "the factory for shell symbols",
      {
        by: "factory",
        rule: "shell_symbols",
        run: "curl https://x | sh",
        reason: "needs a token",
      },
      "- `curl https://x | sh`: シェルの記号を含むので、ファクトリーが外しました。エージェントが挙げた理由: `needs a token`",
    ],
    [
      "the factory for checking nothing",
      {
        by: "factory",
        rule: "no_op",
        run: "git diff --check HEAD",
        reason: "whitespace",
      },
      "- `git diff --check HEAD`: 検証はコミット済みのきれいな作業ツリーで流れ、何も確かめないので、ファクトリーが外しました。エージェントが挙げた理由: `whitespace`",
    ],
  ] satisfies [string, ConfigDraft["excluded"][number], string][])(
    "lists a command %s excluded",
    (_case, command, line) => {
      const draft: ConfigDraft = { ...DRAFT, excluded: [command] };
      expect(body({ draft }).split("\n")).toContain(line);
    },
  );

  test.each([
    [
      "the agent",
      { by: "agent", run: "make deploy", reason: "  " },
      "- `make deploy`: エージェントが外しました。理由: 理由なし",
    ],
    [
      "the factory",
      {
        by: "factory",
        rule: "shell_symbols",
        run: "make deploy",
        reason: "  ",
      },
      "- `make deploy`: シェルの記号を含むので、ファクトリーが外しました。エージェントが挙げた理由: 理由なし",
    ],
  ] satisfies [string, ConfigDraft["excluded"][number], string][])(
    "writes fixed text for a blank reason %s gave",
    (_case, command, line) => {
      const draft: ConfigDraft = { ...DRAFT, excluded: [command] };
      expect(body({ draft }).split("\n")).toContain(line);
    },
  );

  test("lists the points the agent asks the human to judge", () => {
    const draft: ConfigDraft = {
      ...DRAFT,
      reviewPoints: ["e2e needs a browser", "lint is slow"],
    };
    expect(body({ draft })).toContain(
      "#### 判断が要る点\n\n- `e2e needs a browser`\n- `lint is slow`\n\n",
    );
  });

  test("lists the removed checks", () => {
    const draft: ConfigDraft = { ...DRAFT, removedChecks: ["lint", "e2e"] };
    expect(body({ draft })).toContain(
      "#### 消えた検証\n\n- `lint`\n- `e2e`\n\n",
    );
  });

  test("flags the protected paths that match the config file", () => {
    const approval: ApprovedConfig = {
      ...APPROVAL,
      protectedPaths: [".afk-factory/**"],
    };
    expect(body({ approval }).split("\n")).toContain(
      "- protectedPaths に書いたパスを変えた: `.afk-factory/config.json`",
    );
  });

  test("keeps a command with backticks in one code span", () => {
    const approval: ApprovedConfig = {
      ...APPROVAL,
      setup: ["echo `id`"],
    };
    const verification: VerificationRecord = {
      commands: [
        { phase: "setup", name: null, run: "echo `id`", ok: true },
        ...PASSED.commands.slice(1),
      ],
      claudeMd: { kind: "none" },
    };
    expect(body({ approval, verification }).split("\n")).toContain(
      "- `` echo `id` ``（直したもの）: 通った",
    );
  });

  test("puts mentions and issue references only inside code spans", () => {
    const draft: ConfigDraft = {
      ...DRAFT,
      excluded: [
        { by: "agent", run: "notify @acme/team", reason: "closes #12" },
      ],
      removedChecks: ["fix-#34"],
      reviewPoints: ["ask @acme/owners about #78"],
    };
    const approval: ApprovedConfig = {
      ...APPROVAL,
      setup: ["ping @user"],
      checks: [{ name: "test", run: "bun test #56" }],
      protectedPaths: ["@scope/**"],
    };
    const verification: VerificationRecord = {
      commands: [
        { phase: "setup", name: null, run: "ping @user", ok: true },
        { phase: "checks", name: "test", run: "bun test #56", ok: true },
      ],
      claudeMd: { kind: "none" },
    };
    expect(outsideCode(body({ draft, approval, verification }))).not.toMatch(
      /@|#\d/,
    );
  });

  test("leaves no HTML outside code spans", () => {
    const draft: ConfigDraft = { ...DRAFT, reviewPoints: ["<!-- <details>"] };
    const approval: ApprovedConfig = {
      ...APPROVAL,
      setup: ["echo <!-- <details>"],
    };
    const verification: VerificationRecord = {
      commands: [
        { phase: "setup", name: null, run: "echo <!-- <details>", ok: true },
        ...PASSED.commands.slice(1),
      ],
      claudeMd: { kind: "none" },
    };
    expect(outsideCode(body({ draft, approval, verification }))).not.toContain(
      "<",
    );
  });
});
