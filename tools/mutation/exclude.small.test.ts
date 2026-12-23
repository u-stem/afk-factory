import { describe, expect, test } from "bun:test";

import {
  chooseSurvivors,
  MUTATION_TEST_LIMITS,
} from "@/server/domain/mutation-test";

import {
  applyMutant,
  excludeCaught,
  type MutantCheck,
  type ReplaceableMutant,
  survivorsOf,
} from "./exclude";
import type { Mutant, MutationReport } from "./report";

const never = new AbortController().signal;

function mutantAt(line: number, fields: Partial<Mutant> = {}): Mutant {
  return {
    status: "Survived",
    mutatorName: "Regex",
    replacement: "x",
    location: { start: { line, column: 1 }, end: { line, column: 2 } },
    ...fields,
  };
}

function reportOf(files: Readonly<Record<string, Mutant[]>>): MutationReport {
  return {
    files: Object.fromEntries(
      Object.entries(files).map(([path, mutants]) => [path, { mutants }]),
    ),
  };
}

const catches: MutantCheck = async () => "caught";

describe("survivorsOf", () => {
  test("takes the same statuses as the review of the factory", () => {
    // mutation-testing-report-schema が決める、すべての状態。
    const statuses = [
      "Killed",
      "Survived",
      "NoCoverage",
      "CompileError",
      "RuntimeError",
      "Timeout",
      "Ignored",
      "Pending",
    ];
    const mutants = statuses.map((status, index) =>
      mutantAt(index + 1, { status }),
    );
    const { chosen } = chooseSurvivors(
      mutants.map((mutant) => ({ ...mutant, path: "a.ts" })),
      new Map([["a.ts", new Set(statuses.map((_, index) => index + 1))]]),
    );
    expect(
      survivorsOf(reportOf({ "a.ts": mutants })).map((s) => s.mutant.status),
    ).toEqual(chosen.map((mutant) => mutant.status));
  });

  test("starts with the ones that the factory hands to the review", () => {
    const lines = Array.from({ length: 40 }, (_, index) => 40 - index);
    const files = {
      "b.ts": lines.map((line) => mutantAt(line)),
      "a.ts": lines.slice(35).map((line) => mutantAt(line)),
    };
    const { chosen } = chooseSurvivors(
      Object.entries(files).flatMap(([path, mutants]) =>
        mutants.map((mutant) => ({ ...mutant, path })),
      ),
      new Map(Object.keys(files).map((path) => [path, new Set(lines)])),
    );
    const placeOf = (path: string, mutant: Pick<Mutant, "location">) =>
      `${path}:${mutant.location.start.line}`;
    expect(
      survivorsOf(reportOf(files))
        .slice(0, MUTATION_TEST_LIMITS.survivors)
        .map(({ path, mutant }) => placeOf(path, mutant))
        .toSorted(),
    ).toEqual(chosen.map((m) => placeOf(m.path, m)).toSorted());
  });
});

describe("excludeCaught", () => {
  test("drops what the check catches and keeps the rest", async () => {
    const killed = mutantAt(1, { status: "Killed" });
    const passed = mutantAt(2);
    const report = reportOf({
      "a.ts": [killed, passed, mutantAt(3)],
      "b.ts": [mutantAt(3, { status: "NoCoverage" })],
    });
    const check: MutantCheck = async (_path, { location }) =>
      location.start.line === 3 ? "caught" : "passed";
    expect(await excludeCaught(report, [check, check], never)).toEqual({
      report: reportOf({ "a.ts": [killed, passed] }),
      excluded: 2,
      unchecked: 0,
    });
  });

  test("keeps a mutant without a replacement and one that could not be checked", async () => {
    const report = reportOf({
      "a.ts": [mutantAt(1, { replacement: undefined })],
      "b.ts": [mutantAt(2)],
    });
    expect(await excludeCaught(report, [async () => "unknown"], never)).toEqual(
      { report, excluded: 0, unchecked: 2 },
    );
  });

  test("keeps the rest after the signal", async () => {
    const stop = new AbortController();
    const check: MutantCheck = async () => {
      stop.abort();
      return "caught";
    };
    const report = reportOf({ "a.ts": [mutantAt(1), mutantAt(2)] });
    expect(await excludeCaught(report, [check], stop.signal)).toEqual({
      report: reportOf({ "a.ts": [mutantAt(2)] }),
      excluded: 1,
      unchecked: 1,
    });
  });

  test("stops using a broken check and goes on with the others", async () => {
    let calls = 0;
    const broken: MutantCheck = () => {
      calls += 1;
      return Promise.reject(new Error("broken"));
    };
    const slow: MutantCheck = async (...args) => {
      await Bun.sleep(10);
      return catches(...args);
    };
    const result = await excludeCaught(
      reportOf({ "a.ts": [mutantAt(1), mutantAt(2), mutantAt(3)] }),
      [broken, slow],
      never,
    );
    expect({ ...result, calls }).toEqual({
      report: reportOf({ "a.ts": [mutantAt(1)] }),
      excluded: 2,
      unchecked: 1,
      calls: 1,
    });
  });
});

describe("applyMutant", () => {
  function replace(
    source: string,
    [startLine, startColumn, endLine, endColumn]: readonly [
      number,
      number,
      number,
      number,
    ],
    replacement: string,
    mutatorName: string,
  ) {
    const mutant: ReplaceableMutant = {
      status: "Survived",
      mutatorName,
      replacement,
      location: {
        start: { line: startLine, column: startColumn },
        end: { line: endLine, column: endColumn },
      },
    };
    return applyMutant(source, mutant);
  }

  test("replaces a range over several lines", () => {
    expect(
      replace(
        "if (a) {\n  b();\n}\nc;\n",
        [1, 8, 3, 2],
        "{}",
        "BlockStatement",
      ),
    ).toBe("if (a) {}\nc;\n");
  });

  test("counts CRLF as one line break", () => {
    expect(replace("a;\r\nb;\r\n", [2, 1, 2, 2], "c", "Regex")).toBe(
      "a;\r\nc;\r\n",
    );
  });

  test("keeps the operands together in the surrounding expression", () => {
    expect(
      replace("!(a ?? b) || c", [1, 1, 1, 10], "a ?? b", "BooleanLiteral"),
    ).toBe("(a ?? b) || c");
  });

  // 元の式、その置き換えの文、後ろに続くコード、当てた後の式。
  test.each([
    ["(a ?? b).trim()", "a ?? b", " || c", "(a ?? b) || c"],
    ["(await a).trim()", "await a", ".b", "(await a).b"],
    ["((a ?? b) || c).trim()", "(a ?? b) || c", ".d", "((a ?? b) || c).d"],
    ["(a?.b).trim()", "a?.b", ".slice(1)", "(a?.b).slice(1)"],
    ["a?.b.trim()", "a?.b", ".slice(1)", "a?.b.slice(1)"],
    ["(a ?? b)?.c.trim()", "(a ?? b)?.c", ".d", "(a ?? b)?.c.d"],
    ["a?.b.trimEnd()", "a?.b.trimStart()", ".c", "a?.b.trimStart().c"],
  ])("replaces the call %s with %s before %s", (call, text, rest, expected) => {
    expect(
      replace(
        call + rest,
        [1, 1, 1, call.length + 1],
        text,
        "MethodExpression",
      ),
    ).toBe(expected);
  });
});
