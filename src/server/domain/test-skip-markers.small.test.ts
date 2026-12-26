import { describe, expect, test } from "bun:test";

import {
  addsSkipMarker,
  canHoldSkipMarker,
  hasSkipMarker,
} from "@/server/domain/test-skip-markers";

describe("hasSkipMarker", () => {
  test.each([
    ["test.skip", 'test.skip("a", () => {});'],
    ["test.only", 'test.only("a", () => {});'],
    ["test.todo", 'test.todo("a");'],
    ["it.skip", 'it.skip("a", () => {});'],
    ["it.only", 'it.only("a", () => {});'],
    ["describe.skip", 'describe.skip("a", () => {});'],
    ["describe.only", 'describe.only("a", () => {});'],
    ["test.skipIf", 'test.skipIf(isCi)("a", () => {});'],
    ["test.todoIf", 'test.todoIf(isCi)("a");'],
    ["test.failing", 'test.failing("a", () => {});'],
    ["it.fails", 'it.fails("a", () => {});'],
    ["test.fixme", 'test.fixme("a", async () => {});'],
    ["test.fail", 'test.fail("a", async () => {});'],
    ["test.describe.fixme", 'test.describe.fixme("a", () => {});'],
    ["chained modifier", 'test.concurrent.skip("a", () => {});'],
    ["indented", '    it.only("a", () => {});'],
    ["after other code", 'const a = 1; test.skip("a", () => {});'],
    ["xit", 'xit("a", () => {});'],
    ["xtest", 'xtest("a", () => {});'],
    ["xdescribe", 'xdescribe("a", () => {});'],
    ["xit with a space", 'xit ("a", () => {});'],
    ["test.if", 'test.if(isCi)("a", () => {});'],
    ["it.runIf", 'it.runIf(isCi)("a", () => {});'],
    ["xit.each", 'xit.each([1, 2])("a", () => {});'],
    ["xtest.each with a template", "xtest.each`a`('a', () => {});"],
    ["xdescribe with a template", "xdescribe`a`('a', () => {});"],
    ["fit", 'fit("a", () => {});'],
    ["fdescribe", 'fdescribe("a", () => {});'],
    ["ftest", 'ftest("a", () => {});'],
    ["fit.each", 'fit.each([1, 2])("a", () => {});'],
    ["a chained call on the next line", '  .skip("a", () => {});'],
    ["a chained only on the next line", "\t.only('a', () => {});"],
    ["a chained skipIf on the next line", '  .skipIf(isCi)("a", () => {});'],
    ["a namespace before test", 'bt.test.skip("a", () => {});'],
    ["a namespace before describe", 'ns.sub.describe.only("a", () => {});'],
    [
      "a chained skip.each on the next line",
      '  .skip.each([1])("a", () => {});',
    ],
    [
      "a name before the modifier on the next line",
      '  .concurrent.skip("a", () => {});',
    ],
    [
      "a name after the modifier on the next line",
      '  .only.concurrent("a", () => {});',
    ],
  ])("matches %s", (_case, line) => {
    expect(hasSkipMarker(line)).toBe(true);
  });

  test.each([
    ["a plain test", 'test("a", () => {});'],
    ["a plain describe", 'describe("a", () => {});'],
    ["only on another receiver", "const first = items.only(1);"],
    ["skip on another receiver", "const rest = array.skip(2);"],
    ["only on a word that ends with it", "const a = bit.only;"],
    ["a word that ends with exit", "process.exit(1);"],
    ["exit called alone", "exit(1);"],
    ["a longer modifier name", 'test.skipped("a");'],
    ["a method named xit", "player.xit(1);"],
    ["a similar name", "xitem(1);"],
    ["an empty line", ""],
    ["benefit", "benefit(1);"],
    ["outfit", "outfit(1);"],
    ["profit only", "profit.only(1);"],
    ["fit as a word that ends a name", "const bestfit = fit;"],
    ["fit without a call", "const a = fit + 1;"],
    ["a method named fit", "curve.fit(1);"],
    ["a chained call that is not a skip", "  .map((a) => a);"],
    ["a chained skip name without a call", "  .skipped(1);"],
    ["a receiver that only ends with test", 'foo.contest.skip("a");'],
    ["a receiver that only ends with it", 'foo.bit.only("a");'],
    ["a namespace before a receiver that is not a test", "foo.bar.skip(1);"],
    ["a continuation with a longer name", "  .onlyChild(1);"],
    ["a continuation with a longer name after a chain", "  .a.skipped(1);"],
    ["a continuation that is only a property", "  .only;"],
  ])("does not match %s", (_case, line) => {
    expect(hasSkipMarker(line)).toBe(false);
  });
});

describe("hasSkipMarker on a very long line", () => {
  test.each([
    ["repeated receivers", "test.".repeat(200_000)],
    ["repeated modifiers on a continuation line", ".skip".repeat(200_000)],
  ])("finishes and does not match %s", (_case, line) => {
    expect(hasSkipMarker(line)).toBe(false);
  });
});

describe("addsSkipMarker", () => {
  test("is true when a new file has a marker", () => {
    expect(addsSkipMarker(null, 'test.skip("a", () => {});\n')).toBe(true);
  });

  test("is false when a new file has no marker", () => {
    expect(addsSkipMarker(null, 'test("a", () => {});\n')).toBe(false);
  });

  test("is true when a changed file gets a marker line", () => {
    const before = 'test("a", () => {});\n';
    const after = 'test("a", () => {});\ntest.only("b", () => {});\n';

    expect(addsSkipMarker(before, after)).toBe(true);
  });

  test("is true when a changed line becomes a marker line", () => {
    const before = 'test("a", () => {});\n';
    const after = 'test.skip("a", () => {});\n';

    expect(addsSkipMarker(before, after)).toBe(true);
  });

  test("is false when the marker line was already there", () => {
    const before = 'test.skip("a", () => {});\n';
    const after = 'test.skip("a", () => {});\ntest("b", () => {});\n';

    expect(addsSkipMarker(before, after)).toBe(false);
  });

  test("is false when a marker line is only indented differently", () => {
    const before = 'test.skip("a", () => {});\n';
    const after = '  test.skip("a", () => {});\n';

    expect(addsSkipMarker(before, after)).toBe(false);
  });

  test("is true when a marker line is added again", () => {
    const before = 'test.skip("a", () => {});\n';
    const after = 'test.skip("a", () => {});\ntest.skip("a", () => {});\n';

    expect(addsSkipMarker(before, after)).toBe(true);
  });

  test("is false when a marker line is removed", () => {
    const before = 'test.skip("a", () => {});\ntest("b", () => {});\n';
    const after = 'test("b", () => {});\n';

    expect(addsSkipMarker(before, after)).toBe(false);
  });

  test("handles Windows line endings", () => {
    const before = 'test("a", () => {});\r\n';
    const after = 'test("a", () => {});\r\ntest.todo("b");\r\n';

    expect(addsSkipMarker(before, after)).toBe(true);
  });
});

describe("canHoldSkipMarker", () => {
  test.each([
    "src/a.test.ts",
    "src/a.test.tsx",
    "src/a.spec.js",
    "src/a.test.jsx",
    "src/a.test.mjs",
    "src/a.test.cjs",
    "src/a.test.mts",
    "src/a.test.cts",
    "src/__tests__/a.ts",
  ])("is true for %s", (path) => {
    expect(canHoldSkipMarker(path)).toBe(true);
  });

  test.each([
    "src/a.test.ts.snap",
    "src/__tests__/a.md",
    "src/a.test.py",
    "src/a.test.json",
    "src/a.test.tsx.map",
    "src/a.test.d.ts.snap",
    "src/ts",
  ])("is false for %s", (path) => {
    expect(canHoldSkipMarker(path)).toBe(false);
  });
});
