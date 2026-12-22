import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createMutationReportFile } from "@/server/infrastructure/mutation-report";

let folder: string;
let path: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "mutation-report-"));
  path = join(folder, "report.json");
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const LOCATION = {
  start: { line: 3, column: 5 },
  end: { line: 3, column: 9 },
};

// mutation-testing-report-schema の形の報告。使わない欄も持つ。
function reportOf(mutant: Record<string, unknown> = {}) {
  return {
    schemaVersion: "2",
    thresholds: { high: 80, low: 60 },
    files: {
      "src/a.ts": {
        language: "typescript",
        source: "const a = 1;",
        mutants: [
          {
            id: "1",
            mutatorName: "ConditionalExpression",
            status: "Survived",
            location: LOCATION,
            replacement: "true",
            coveredBy: ["t1"],
            ...mutant,
          },
        ],
      },
    },
  };
}

const MUTANT = {
  path: "src/a.ts",
  mutatorName: "ConditionalExpression",
  status: "Survived",
  location: LOCATION,
  replacement: "true",
};

describe("read", () => {
  test("reads the mutants with the path of their file", async () => {
    writeFileSync(path, JSON.stringify(reportOf()));

    expect(await createMutationReportFile().read(path)).toEqual({
      kind: "report",
      mutants: [MUTANT],
    });
  });

  test("reads a mutant without a replacement", async () => {
    writeFileSync(path, JSON.stringify(reportOf({ replacement: undefined })));

    const { replacement: _replacement, ...rest } = MUTANT;

    expect(await createMutationReportFile().read(path)).toEqual({
      kind: "report",
      mutants: [rest],
    });
  });

  test("tells that there is no report", async () => {
    expect(await createMutationReportFile().read(path)).toEqual({
      kind: "missing",
    });
  });

  test.each([
    ["text that is not JSON", "{"],
    ["an empty file", ""],
    ["JSON without the files", "{}"],
    [
      "a line that is not a number",
      JSON.stringify(
        reportOf({
          location: { ...LOCATION, start: { line: "3", column: 5 } },
        }),
      ),
    ],
    [
      "a line before the first",
      JSON.stringify(
        reportOf({ location: { ...LOCATION, start: { line: 0, column: 1 } } }),
      ),
    ],
  ])("refuses %s", async (_case, text) => {
    writeFileSync(path, text);

    expect(await createMutationReportFile().read(path)).toEqual({
      kind: "invalid",
    });
  });

  test("does not read a report above the limit", async () => {
    const text = JSON.stringify(reportOf());
    writeFileSync(path, text);

    expect(await createMutationReportFile(text.length - 1).read(path)).toEqual({
      kind: "unreadable",
    });
  });

  test("reads a report as large as the limit", async () => {
    const text = JSON.stringify(reportOf());
    writeFileSync(path, text);

    const read = await createMutationReportFile(text.length).read(path);

    expect(read.kind).toBe("report");
  });

  test("does not read a folder", async () => {
    mkdirSync(path);

    expect(await createMutationReportFile().read(path)).toEqual({
      kind: "unreadable",
    });
  });

  test("does not follow a symbolic link", async () => {
    writeFileSync(join(folder, "other.json"), JSON.stringify(reportOf()));
    symlinkSync(join(folder, "other.json"), path);

    expect(await createMutationReportFile().read(path)).toEqual({
      kind: "unreadable",
    });
  });

  test("does not wait for a named pipe", async () => {
    Bun.spawnSync(["mkfifo", path]);

    expect(await createMutationReportFile().read(path)).toEqual({
      kind: "unreadable",
    });
  });
});

describe("clear", () => {
  test("removes the report of an earlier command", async () => {
    writeFileSync(path, JSON.stringify(reportOf()));

    await createMutationReportFile().clear(path);

    expect(existsSync(path)).toBe(false);
  });

  test("removes a folder of the same name", async () => {
    mkdirSync(path);

    await createMutationReportFile().clear(path);

    expect(existsSync(path)).toBe(false);
  });

  test("does nothing without a report", async () => {
    await createMutationReportFile().clear(path);

    expect(existsSync(path)).toBe(false);
  });
});
