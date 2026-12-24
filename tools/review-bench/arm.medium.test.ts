import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  preReviewPrompt,
  preReviewReportPrompt,
} from "@/server/application/run-work-item-pre-review-prompts";
import { FACTORY_STAGE } from "@/server/infrastructure/agent/extension-files";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";

import {
  buildPrompts,
  checkReportReader,
  type PromptSource,
  readFindings,
} from "./arm";
import type { PreparedProblem } from "./prepare";

// 同梱の手法のファイル。差し替えがない実行と同じものを渡す。
const METHODS = FACTORY_STAGE.methods ?? [];

const TIMEOUT_MS = 20_000;
const ROOT = resolve(import.meta.dir, "../..");
const PROMPTS = "src/server/application/run-work-item-pre-review-prompts.ts";

const PREPARED: PreparedProblem = {
  problem: {
    pr: 1,
    base: "b".repeat(40),
    head: "a".repeat(40),
    title: "TITLE",
    description: "DESCRIPTION",
    everyday: true,
    defects: [],
  },
  cwd: "/work",
  patchPath: "/work.patch",
};

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(realpathSync(tmpdir()), "review-bench-arm-"));
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

function source(tree: string): PromptSource {
  return { label: "commit abc", tree, registry: createProcessRegistry() };
}

describe("buildPrompts", () => {
  test(
    "makes the same prompts as the functions of the working tree",
    async () => {
      const prompts = await buildPrompts(source(ROOT), [PREPARED], "nonce");

      expect(prompts).toEqual({
        reviews: [
          preReviewPrompt(
            {
              methods: METHODS,
              item: { title: "TITLE", description: "DESCRIPTION" },
              patchPath: "/work.patch",
              aspects: ["acceptance", "impact"],
              headSha: "a".repeat(40),
              verifiedChecks: [
                "format",
                "lint",
                "typecheck",
                "depcruise",
                "knip",
                "test",
              ].map((name) => ({ name })),
            },
            () => "nonce-0",
          ),
        ],
        reports: [
          preReviewReportPrompt(false, false, true, "text"),
          preReviewReportPrompt(true, false, true, "text"),
        ],
      });
    },
    TIMEOUT_MS,
  );

  test(
    "reads the imports of the tree from the same tree",
    async () => {
      await Bun.write(
        join(folder, "tsconfig.json"),
        JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
      );
      // 作業ツリーにもあるファイルなので、作業ツリーに解決されると、この名前の値が見つからない。
      await Bun.write(
        join(folder, "src/server/application/run-work-item-review-prompts.ts"),
        'export const OLD_LINE = "OLD LINE";',
      );
      await Bun.write(
        join(folder, PROMPTS),
        `import { OLD_LINE } from "@/server/application/run-work-item-review-prompts";
        export const preReviewPrompt = (input) => OLD_LINE + JSON.stringify(input);
        export const preReviewReportPrompt = () => OLD_LINE + "\`json\`";`,
      );
      const prompts = await buildPrompts(source(folder), [PREPARED], "nonce");

      expect(prompts.reviews[0]).toStartWith("OLD LINE{");
      expect(prompts.reports).toEqual(["OLD LINE`json`", "OLD LINE`json`"]);
    },
    TIMEOUT_MS,
  );

  test(
    "fails on a tree without the functions",
    async () => {
      await expect(
        buildPrompts(source(folder), [PREPARED], "nonce"),
      ).rejects.toThrow("The code of commit abc failed");
    },
    TIMEOUT_MS,
  );

  test(
    "fails on a tree whose prompt leaves out what it was given",
    async () => {
      await Bun.write(
        join(folder, PROMPTS),
        'export const preReviewPrompt = () => "review"; export const preReviewReportPrompt = () => "`json`";',
      );

      await expect(
        buildPrompts(source(folder), [PREPARED], "nonce"),
      ).rejects.toThrow("The review prompt of commit abc does not contain");
    },
    TIMEOUT_MS,
  );

  test(
    "fails on a tree whose report prompt does not ask for JSON in text",
    async () => {
      await Bun.write(
        join(folder, PROMPTS),
        'export const preReviewPrompt = (input) => JSON.stringify(input); export const preReviewReportPrompt = () => "report";',
      );

      await expect(
        buildPrompts(source(folder), [PREPARED], "nonce"),
      ).rejects.toThrow("does not ask for JSON in text");
    },
    TIMEOUT_MS,
  );
});

describe("readFindings", () => {
  const finding = {
    path: "a.ts",
    line: 3,
    label: "must",
    depth: null,
    title: "Title",
    body: "Body",
    checked: ["read it"],
  } as const;

  test(
    "reads the findings of a report",
    async () => {
      const report = {
        summary: "Summary",
        findings: [finding],
        unverified: [],
        checked: [],
      };

      expect(await readFindings(source(ROOT), report, "a".repeat(40))).toEqual([
        { ...finding, checked: ["read it"] },
      ]);
    },
    TIMEOUT_MS,
  );

  test(
    "tells that an answer is not a report",
    async () => {
      expect(await readFindings(source(ROOT), null, "a".repeat(40))).toBeNull();
    },
    TIMEOUT_MS,
  );
});

describe("checkReportReader", () => {
  test(
    "accepts the code of the working tree",
    async () => {
      expect(await checkReportReader(source(ROOT))).toBeUndefined();
    },
    TIMEOUT_MS,
  );

  test(
    "fails on a tree that does not take the sample as a report",
    async () => {
      await Bun.write(
        join(folder, "src/server/infrastructure/review-report.ts"),
        "export const REVIEW_REPORT_FORMAT = { parse: () => undefined };",
      );

      await expect(checkReportReader(source(folder))).rejects.toThrow(
        "The code of commit abc cannot read a report for this tool: the finding of the sample was lost",
      );
    },
    TIMEOUT_MS,
  );
});
