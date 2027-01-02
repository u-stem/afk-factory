import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import { preReviewPrompt } from "@/server/application/run-work-item-pre-review-prompts";
import { entryRepliesPrompt } from "@/server/application/run-work-item-prompts";
import { requirementsPrompt } from "@/server/application/run-work-item-requirements-prompts";
import { readMockup } from "@/server/domain/design-mockup";
import { readOverview } from "@/server/domain/design-overview";
import { readBrief } from "@/server/domain/input-brief";
import { readItemOverview } from "@/server/domain/item-overview";
import { CI_DIAGNOSIS_FORMAT } from "@/server/infrastructure/agent/ci-diagnosis";
import { CLAIM_JUDGE_FORMAT } from "@/server/infrastructure/agent/claim-judge";
import { ENTRY_REPLIES_FORMAT } from "@/server/infrastructure/agent/entry-replies";
import { FACTORY_STAGE } from "@/server/infrastructure/agent/extension-files";
import { FINDING_ANSWERS_FORMAT } from "@/server/infrastructure/agent/finding-answers";
import { PATTERN_ROUTING_FORMAT } from "@/server/infrastructure/agent/pattern-routing";
import {
  PR_TEXT_FORMAT,
  SETUP_PR_TEXT_FORMAT,
} from "@/server/infrastructure/agent/pr-text";
import { READINESS_FORMAT } from "@/server/infrastructure/agent/readiness";
import { UNSEEN_SCREENS_FORMAT } from "@/server/infrastructure/agent/unseen-screens";
import { DESIGN_FORMAT } from "@/server/infrastructure/design-format";
import { DESIGN_MOCKUP_FORMAT } from "@/server/infrastructure/design-mockup-format";
import { DESIGN_OVERVIEW_FORMAT } from "@/server/infrastructure/design-overview-format";
import { DESIGN_REFUTATION_FORMAT } from "@/server/infrastructure/design-refutation-format";
import { INPUT_BRIEF_FORMAT } from "@/server/infrastructure/input-brief-format";
import { INVESTIGATION_REPORT_FORMAT } from "@/server/infrastructure/investigation-report";
import { ITEM_OVERVIEW_FORMAT } from "@/server/infrastructure/item-overview-format";
import { REQUIREMENTS_FORMAT } from "@/server/infrastructure/requirements-format";
import { REVIEW_COORDINATION_FORMAT } from "@/server/infrastructure/review-coordination";
import {
  REVIEW_REPORT_FORMAT,
  REVIEW_TRIAGE_FORMAT,
} from "@/server/infrastructure/review-report";

import { FAKE_DESIGN } from "./fake-claude";
import { type Fakes, writeFakes } from "./fakes";

// 同梱の手法のファイル。差し替えがない実行と同じものを渡す。
const METHODS = FACTORY_STAGE.methods ?? [];

// サーバーがエージェントに渡す、答えの形のすべてに、偽の claude がどう答えるかを確かめる。
// 答える形は、サーバーの読み方が受ける答えを返す。答えない形は、2 で終わる。
// 答えない形の一覧は、`docs/development/preview.md` の「偽の claude が答えないもの」と、同じでなければならない。
// サーバーに形が増えると、「すべて」の数が合わなくなり、テストが落ちる。増えた形を、下の2つの表のどちらかに足す。

const REPO_ROOT = join(import.meta.dir, "..", "..");

// 偽の claude に流す、読むだけの `-p` の呼び出し。形を渡さなければ、作業の呼び出しになる。
function claudeCall(
  fakes: Fakes,
  cwd: string,
  prompt: string,
  jsonSchema: string | null,
) {
  const mcpConfig = join(cwd, "mcp.json");
  writeFileSync(mcpConfig, '{"mcpServers":{}}');
  return Bun.spawn(
    [
      join(fakes.bin, "claude"),
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "dontAsk",
      "--tools",
      "Read",
      "--mcp-config",
      mcpConfig,
      ...(jsonSchema === null ? [] : ["--json-schema", jsonSchema]),
      "--",
      prompt,
    ],
    { stdout: "pipe", stderr: "ignore", cwd },
  );
}

const resultAnswer = z.object({ structured_output: z.unknown() });

const REVIEW_FACTS = {
  headSha: "a".repeat(40),
  mode: "read_only",
  executed: false,
  ranCommand: false,
  stopReason: null,
  ciFailed: false,
  aspects: ["acceptance", "impact"],
} as const;

// 答える形。`accepts` は、サーバーの読み方が、答えを受けるか。
const ANSWERED = [
  {
    name: "pull request text",
    jsonSchema: PR_TEXT_FORMAT.jsonSchema,
    prompt: "Write the pull request text.",
    accepts: (value: unknown) => PR_TEXT_FORMAT.parse(value) !== undefined,
  },
  {
    name: "replies to a change request",
    jsonSchema: ENTRY_REPLIES_FORMAT.jsonSchema,
    prompt: entryRepliesPrompt(1, false),
    accepts: (value: unknown) =>
      ENTRY_REPLIES_FORMAT.parse(value, 1) !== undefined,
  },
  {
    name: "pull request body alone",
    jsonSchema: ENTRY_REPLIES_FORMAT.prBodyJsonSchema,
    prompt: "Write the pull request body.",
    accepts: (value: unknown) =>
      ENTRY_REPLIES_FORMAT.parsePrBody(value) !== undefined,
  },
  {
    name: "review report",
    jsonSchema: REVIEW_REPORT_FORMAT.jsonSchema,
    prompt: "Report the review.",
    accepts: (value: unknown) =>
      REVIEW_REPORT_FORMAT.parse(value, REVIEW_FACTS) !== undefined,
  },
  {
    name: "review triage",
    jsonSchema: REVIEW_TRIAGE_FORMAT.jsonSchema,
    prompt: "Judge whether to run the code.",
    accepts: (value: unknown) =>
      REVIEW_TRIAGE_FORMAT.parse(value) !== undefined,
  },
  {
    name: "readiness",
    jsonSchema: READINESS_FORMAT.jsonSchema,
    prompt: "Check the work item.",
    accepts: (value: unknown) => READINESS_FORMAT.parse(value) !== undefined,
  },
  {
    name: "requirements",
    jsonSchema: REQUIREMENTS_FORMAT.jsonSchema,
    prompt: "Write the requirements.",
    accepts: (value: unknown) =>
      REQUIREMENTS_FORMAT.parse(value).kind === "read",
  },
  {
    name: "design",
    jsonSchema: DESIGN_FORMAT.jsonSchema,
    prompt: "Write the design.",
    accepts: (value: unknown) =>
      DESIGN_FORMAT.parse(value, { criteriaCount: 1, splittable: true })
        .kind === "read",
  },
  {
    name: "objections to a design",
    jsonSchema: DESIGN_REFUTATION_FORMAT.objections.jsonSchema,
    prompt: "Refute the design.",
    accepts: (value: unknown) =>
      DESIGN_REFUTATION_FORMAT.objections.parse(value) !== undefined,
  },
  {
    name: "mockup of a design",
    jsonSchema: DESIGN_MOCKUP_FORMAT.jsonSchema,
    prompt: "Draw the mockup.",
    accepts: (value: unknown) =>
      readMockup(DESIGN_MOCKUP_FORMAT.parse(value)).refusal === undefined,
  },
  {
    name: "overview of a design",
    jsonSchema: DESIGN_OVERVIEW_FORMAT.jsonSchema,
    prompt: `Draw the overview of this: ${FAKE_DESIGN.summary}`,
    accepts: (value: unknown) =>
      readOverview(
        DESIGN_OVERVIEW_FORMAT.parse(value),
        { requirements: [], design: [] },
        { text: "", files: [] },
      ) !== undefined,
  },
  {
    name: "overview of a design with a mockup",
    jsonSchema: DESIGN_OVERVIEW_FORMAT.jsonSchemaWithMockup,
    prompt: `Draw the overview of this: ${FAKE_DESIGN.summary}`,
    accepts: (value: unknown) =>
      DESIGN_OVERVIEW_FORMAT.parse(value) !== undefined,
  },
  {
    name: "overview of the description of an item",
    jsonSchema: ITEM_OVERVIEW_FORMAT.jsonSchema,
    prompt: "Draw the description.",
    accepts: (value: unknown) =>
      readItemOverview(ITEM_OVERVIEW_FORMAT.parse(value)) !== undefined,
  },
  {
    name: "brief of a stop that waits for input",
    jsonSchema: INPUT_BRIEF_FORMAT.jsonSchema,
    prompt: "Brief the message.",
    accepts: (value: unknown) =>
      readBrief(INPUT_BRIEF_FORMAT.parse(value)) !== undefined,
  },
  {
    name: "coordination of a pre-PR review",
    jsonSchema: REVIEW_COORDINATION_FORMAT.jsonSchema,
    prompt: "Coordinate the findings.",
    accepts: (value: unknown) =>
      REVIEW_COORDINATION_FORMAT.parse(value) !== undefined,
  },
  {
    name: "pattern judgement",
    jsonSchema: PATTERN_ROUTING_FORMAT.jsonSchema,
    prompt: "Judge the pattern.",
    accepts: (value: unknown) =>
      PATTERN_ROUTING_FORMAT.parse(value) !== undefined,
  },
  {
    name: "causes of a failed CI",
    jsonSchema: CI_DIAGNOSIS_FORMAT.jsonSchema,
    prompt: "次のログは、番号1のジョブのものです。",
    accepts: (value: unknown) => CI_DIAGNOSIS_FORMAT.parse(value)?.length === 1,
  },
  {
    name: "report of an investigation",
    jsonSchema: INVESTIGATION_REPORT_FORMAT.jsonSchema,
    prompt: "次に、調査の報告を書いてください。",
    accepts: (value: unknown) =>
      INVESTIGATION_REPORT_FORMAT.parse(value) !== undefined,
  },
  {
    name: "claims of the pull request body",
    jsonSchema: CLAIM_JUDGE_FORMAT.jsonSchema,
    prompt: "Check the claims of the body.",
    accepts: (value: unknown) => CLAIM_JUDGE_FORMAT.parse(value) !== undefined,
  },
];

// 答えない形。`label` は、`docs/development/preview.md` に書く名前。
const UNANSWERED = [
  { label: "初期設定の PR の文", jsonSchema: SETUP_PR_TEXT_FORMAT.jsonSchema },
  {
    label: "PR 前のレビューの指摘への答え",
    jsonSchema: FINDING_ANSWERS_FORMAT.jsonSchema,
  },
  {
    label: "見ていない画面の一覧",
    jsonSchema: UNSEEN_SCREENS_FORMAT.jsonSchema,
  },
  {
    label: "設計への反論の答え",
    jsonSchema: DESIGN_REFUTATION_FORMAT.answers.jsonSchema,
  },
];

// サーバーのコードが、答えの形を作る呼び出し(`toAgentJsonSchema`)の数。定義と、テストは数えない。
async function countServerSchemas(): Promise<number> {
  let count = 0;
  for await (const path of new Bun.Glob("src/server/**/*.ts").scan({
    cwd: REPO_ROOT,
  })) {
    if (path.endsWith(".test.ts") || path.endsWith(".test-support.ts"))
      continue;
    const source = readFileSync(join(REPO_ROOT, path), "utf8");
    count += source.match(/(?<!function )toAgentJsonSchema\(/g)?.length ?? 0;
  }
  return count;
}

// 文書の「偽の claude が答えないもの」の、最初の箇条書きの子の一覧。
function documentedUnanswered(): string[] {
  const document = readFileSync(
    join(REPO_ROOT, "docs/development/preview.md"),
    "utf8",
  );
  const section = document
    .split("\n## ")
    .find((part) => part.startsWith("偽の claude が答えないもの\n"));
  if (section === undefined) throw new Error("The section is missing");
  const lines = section.split("\n");
  const start = lines.findIndex((line) => line.startsWith("- "));
  const names: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const name = /^ {2}- (.+)$/.exec(line)?.[1];
    if (name === undefined) break;
    names.push(name);
  }
  return names;
}

let root: string;
let fakes: Fakes;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "fake-claude-schemas-"));
  const git = Bun.which("git");
  if (git === null) throw new Error("git is not on the PATH");
  fakes = await writeFakes(join(root, "fakes"), git);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("the answers of the fake claude to every shape that the server passes", () => {
  test.each(ANSWERED)(
    "answers the $name in a shape that the server accepts",
    async ({ jsonSchema, prompt, accepts }) => {
      const child = claudeCall(fakes, root, prompt, jsonSchema);
      const lines = (await new Response(child.stdout).text())
        .split("\n")
        .filter((line) => line !== "");
      const result = resultAnswer.parse(JSON.parse(lines.at(-1) ?? ""));

      expect(accepts(result.structured_output)).toBe(true);
    },
  );

  test.each(UNANSWERED)(
    "exits with 2 for the shape of $label",
    async ({ jsonSchema }) => {
      const child = claudeCall(fakes, root, "Answer.", jsonSchema);

      expect(await child.exited).toBe(2);
    },
  );

  test("has every shape that the server passes in one of the two tables", async () => {
    expect(await countServerSchemas()).toBe(
      ANSWERED.length + UNANSWERED.length,
    );
  });

  test("lists the shapes that it does not answer in the preview document", () => {
    expect(documentedUnanswered().toSorted()).toEqual(
      UNANSWERED.map((entry) => entry.label).toSorted(),
    );
  });
});

describe("the read of the change before a pull request", () => {
  test("makes no commit", async () => {
    writeFileSync(join(root, "fake-agent.json"), '{"mode":"commit"}\n');
    const prompt = preReviewPrompt(
      {
        methods: METHODS,
        item: { title: "Show the stock", description: "Details" },
        patchPath: "/work/change.patch",
        aspects: ["acceptance", "impact"],
        headSha: "a".repeat(40),
      },
      () => "n1",
    );
    const child = claudeCall(fakes, root, prompt, null);
    await new Response(child.stdout).text();

    expect(existsSync(join(root, "fake-changes"))).toBe(false);
  });
});

describe("the read before the requirements", () => {
  test("makes no commit", async () => {
    writeFileSync(join(root, "fake-agent.json"), '{"mode":"commit"}\n');
    const prompt = requirementsPrompt(
      { title: "Show the stock", description: "Details" },
      () => "n1",
    );
    const child = claudeCall(fakes, root, prompt, null);
    await new Response(child.stdout).text();

    expect(existsSync(join(root, "fake-changes"))).toBe(false);
  });
});
