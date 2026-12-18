import { describe, expect, test } from "bun:test";

import {
  currentPhase,
  outputTail,
} from "@/server/application/run-work-item-context";
import { fakeContext } from "@/server/application/run-work-item-context.test-support";

const NOW = new Date("2026-12-12T09:00:00.000Z");

describe("currentPhase", () => {
  test("reads the phase from the record of the run, not from the run held since the start", () => {
    const base = fakeContext(NOW);
    const context = fakeContext(NOW, {
      run: { ...base.run, phase: "preparing" },
      deps: {
        runs: {
          ...base.deps.runs,
          findById: () => ({ ...base.run, phase: "fixing" }),
        },
      },
    });

    expect(currentPhase(context)).toBe("fixing");
  });

  test("falls back to the phase of the run it holds when the record cannot be read", () => {
    const base = fakeContext(NOW);
    const context = fakeContext(NOW, {
      run: { ...base.run, phase: "verifying" },
      deps: { runs: { ...base.deps.runs, findById: () => undefined } },
    });

    expect(currentPhase(context)).toBe("verifying");
  });
});

describe("outputTail", () => {
  test("returns a short output as it is", () => {
    expect(outputTail("a\nb\n")).toBe("a\nb\n");
  });

  test("returns an output of exactly the limit as it is", () => {
    const output = "x".repeat(4000);

    expect(outputTail(output)).toBe(output);
  });

  test("starts at the head of a line", () => {
    const output = `${"0123456789\n".repeat(1000)}`;

    expect(outputTail(output).split("\n")[1]).toBe("0123456789");
  });

  test("says how many lines it left out", () => {
    const output = "0123456789\n".repeat(1000);

    expect(outputTail(output)).toMatch(/^\.\.\. \d+ earlier lines omitted\n/);
  });

  test("counts the lines it left out", () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `line ${i}`);
    const tail = outputTail(lines.join("\n"));
    const [marker, firstKept] = tail.split("\n");
    const kept = tail.split("\n").length - 1;

    expect([marker, firstKept, 1000 - kept]).toEqual([
      `... ${1000 - kept} earlier lines omitted`,
      `line ${1000 - kept}`,
      1000 - kept,
    ]);
  });

  test("stays within the limit", () => {
    const output = "0123456789\n".repeat(10_000);

    expect(outputTail(output).length).toBeLessThanOrEqual(4000);
  });

  test("keeps the end of the output", () => {
    const output = `${"0123456789\n".repeat(1000)}last line`;

    expect(outputTail(output).endsWith("\nlast line")).toBe(true);
  });

  test("says it left out one line in the singular", () => {
    const output = `${"a".repeat(39)}\n${"b".repeat(3969)}\nend`;

    expect(outputTail(output).startsWith("... 1 earlier line omitted\n")).toBe(
      true,
    );
  });

  test("moves on to the next line when the first line head leaves no room for the marker", () => {
    // 最初に見つける行の頭の後ろが、上限には収まるが、省いた行を言う1行を足すと収まらない。
    const output = `${"a".repeat(39)}\n${`${"c".repeat(99)}\n`.repeat(40)}`;

    expect(outputTail(output)).toBe(
      `... 2 earlier lines omitted\n${output.slice(140)}`,
    );
  });

  test("keeps the end of a long line that is not the last line", () => {
    const tail = outputTail(`${"x".repeat(5000)}\nok\n`);

    expect(tail.endsWith("xxx\nok\n")).toBe(true);
  });

  test("says that it cut a long line that is not the last line in the middle", () => {
    const tail = outputTail(`${"x".repeat(5000)}\nok\n`);

    expect(tail.split("\n")[0]).toMatch(
      /^\.\.\. \d+ earlier characters omitted \(cut in the middle of a line\)$/,
    );
  });

  test("cuts by characters when the lines it could start at keep less than half of the limit", () => {
    const output = `${"x".repeat(2500)}\n${"y".repeat(1600)}\nend`;

    expect(outputTail(output).endsWith(`${"y".repeat(1600)}\nend`)).toBe(true);
  });

  test("keeps the lines when they fill at least half of the limit", () => {
    const output = `${"x".repeat(2000)}\n${"y".repeat(2100)}\nend`;

    expect(outputTail(output)).toBe(
      `... 1 earlier line omitted\n${"y".repeat(2100)}\nend`,
    );
  });

  test("starts at the first kept line when the cut falls on a line head", () => {
    // 切る位置の直前が改行なので、最初に見つける行の頭が、切る位置そのものになる。
    const lines = "b".repeat(99);
    const output = `${"a".repeat(9)}\n${`${lines}\n`.repeat(40)}`;

    expect(outputTail(output)).toBe(
      `... 2 earlier lines omitted\n${output.slice(110)}`,
    );
  });

  test("cuts a last line longer than the limit by characters and says so", () => {
    const output = `HEAD${"x".repeat(5000)}TAIL`;
    const tail = outputTail(output);

    expect([tail.startsWith("... "), tail.endsWith("xTAIL")]).toEqual([
      true,
      true,
    ]);
  });

  test("names the characters it cut off a long last line", () => {
    const tail = outputTail("x".repeat(5000));

    expect(tail.split("\n")[0]).toMatch(
      /^\.\.\. \d+ earlier characters omitted \(cut in the middle of a line\)$/,
    );
  });

  test("keeps the fallback within the limit", () => {
    expect(outputTail("x".repeat(50_000)).length).toBeLessThanOrEqual(4000);
  });
});
