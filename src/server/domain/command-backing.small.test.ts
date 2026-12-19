import { describe, expect, test } from "bun:test";

import { unbackedParts } from "@/server/domain/command-backing";

// 記録の文で、本文のコマンドが裏づけられていない部分。
function unbacked(recorded: readonly string[], written: string) {
  return unbackedParts(recorded)(written);
}

function backed(recorded: string, written: string): boolean {
  return unbacked([recorded], written).length === 0;
}

describe("unbackedParts", () => {
  test("backs a command that the record holds as it is", () => {
    expect(backed("bun test src/a.test.ts", "bun test src/a.test.ts")).toBe(
      true,
    );
  });

  test("returns the command that the record does not hold", () => {
    expect(unbacked(["bun test"], "bun run e2e")).toEqual(["bun run e2e"]);
  });

  test("returns the command when the record is empty", () => {
    expect(unbacked([], "bun run e2e")).toEqual(["bun run e2e"]);
  });

  test.each([
    ["different spaces", "bun   test\tsrc/a.test.ts", "bun test src/a.test.ts"],
    ["quotes", 'bun test "src/a.test.ts"', "bun test src/a.test.ts"],
    ["a different case", "Bun Test", "bun test"],
    [
      "a flag the record lacks",
      "bun test --coverage src/a.test.ts",
      "bun test src/a.test.ts",
    ],
    [
      "a flag only the record has",
      "bun test src/a.test.ts",
      "bun test --bail src/a.test.ts",
    ],
    ["a run of a script", "bun run test:parallel", "bun test:parallel"],
    ["bun run and bunx", "bunx tsc --noEmit", "bun run tsc"],
    [
      "bunx and a binary path",
      "bunx tsc --noEmit",
      "./node_modules/.bin/tsc -p tsconfig.json",
    ],
    [
      "a working directory flag",
      "bun run test:parallel",
      "bun run --cwd /work/tree test:parallel",
    ],
    [
      "a working directory flag with an equal sign",
      "bun run test",
      "bun --cwd=/work/tree run test",
    ],
    [
      "an environment variable",
      "bun test a.test.ts",
      "COVERAGE=off bun test a.test.ts",
    ],
    [
      "a quoted environment variable",
      "bun test a.test.ts",
      'COVERAGE="of f" bun test a.test.ts',
    ],
    [
      "a cd before",
      "bun test a.test.ts",
      "cd /work/tree && bun test a.test.ts",
    ],
    [
      "a cd in the written command",
      "cd /work/tree && bun test a.test.ts",
      "bun test a.test.ts",
    ],
    ["a pipe after", "bun test", "bun test 2>&1 | tail -20"],
    ["a redirect of a file descriptor", "bun test", "bun test 2>&1"],
    ["a redirect to a file", "bun test", "bun test > /tmp/out.txt"],
    ["a redirect that appends", "bun test", "bun test >> /tmp/out.txt"],
    ["a redirect from a file", "bun test", "bun test < /tmp/in.txt"],
    ["a redirect with no space", "bun test", "bun test>out.txt"],
    ["a redirect of both outputs", "bun test", "bun test &> out.txt"],
    ["a here document", "bun test", "bun test <<EOF\nx\nEOF"],
    [
      "a path in front of an argument",
      "bun test src/a.test.ts",
      "bun test /work/tree/src/a.test.ts",
    ],
    [
      "a dot slash in front of an argument",
      "bun test ./src/a.test.ts",
      "bun test src/a.test.ts",
    ],
    [
      "a command on a later line",
      "git diff --stat",
      "git status\ngit diff --stat",
    ],
    [
      "a written command that adds an argument",
      "bun test src/a.test.ts",
      "bun test",
    ],
    ["a recorded command that adds an argument", "bun test", "bun test a.ts"],
    ["a sudo before", "git status", "sudo git status"],
    ["a command that runs in the background", "bun dev", "bun dev &"],
    ["a command in a shell", "bun test", 'bash -c "cd web && bun test"'],
    ["a command in a shell with a login", "bun test", "sh -lc 'bun test'"],
    [
      "a command in a shell with a variable",
      "bun test",
      "FOO=1 bash -c 'bun test'",
    ],
    [
      "a command in a shell that has a flag before",
      "bun test",
      "bash -e -c 'bun test'",
    ],
    ["a command in a subshell", "bun test", "(cd web; bun test)"],
    [
      "a command in a loop over quoted commands",
      "bun test",
      'for c in "bun run lint" "bun test"; do $c; done',
    ],
  ])("backs a command across %s", (_case, written, recorded) => {
    expect(backed(recorded, written)).toBe(true);
  });

  test("backs a command by the name of a check", () => {
    expect(backed("lint", "bun run lint")).toBe(true);
  });

  test("backs a command by the command of a check", () => {
    expect(backed("bunx oxlint --deny-warnings", "bunx oxlint")).toBe(true);
  });

  test("backs a command that holds no word to compare", () => {
    expect(unbacked(["bun test"], "cd /work/tree")).toEqual([]);
  });

  test.each([
    ["only an environment variable", "FOO=bar"],
    ["only variables", "FOO=bar && BAZ=1"],
    ["only a launcher", "bun --version"],
    ["an echo", "echo done"],
    ["only an empty part", ";"],
  ])(
    "backs a command that is %s, because it holds no word to compare",
    (_case, written) => {
      expect(unbacked(["git status"], written)).toEqual([]);
    },
  );

  test("ignores the empty part after a separator", () => {
    expect(unbacked(["bun test"], "bun test &&")).toEqual([]);
  });

  describe("the position of a word", () => {
    test.each([
      ["an argument of another command", "ls e2e", "bun run e2e"],
      [
        "a word in a quoted message",
        "git commit -m 'fix the audit of build'",
        "bun audit",
      ],
      ["an argument of echo", "echo test", "bun test"],
      [
        "a word in a double-quoted message",
        'git commit -m "bun test"',
        "bun test",
      ],
      ["a word after a flag", "grep -r test src", "bun test"],
      ["a word of a path", "cat docs/test", "bun test"],
    ])("does not back a command by %s", (_case, recorded, written) => {
      expect(backed(recorded, written)).toBe(false);
    });

    test("does not back a command by a single word of a longer one", () => {
      expect(backed("bun test", "git test")).toBe(false);
    });

    test("does not back a command that differs in the first word", () => {
      expect(backed("git diff --stat", "svn diff --stat")).toBe(false);
    });

    test("does not back a command whose argument differs", () => {
      expect(backed("bun test src/a.test.ts", "bun test src/b.test.ts")).toBe(
        false,
      );
    });

    test("does not back a command by a longer path that only ends the same", () => {
      expect(backed("bun test src/xa.test.ts", "bun test a.test.ts")).toBe(
        false,
      );
    });

    test("does not back a command by a loop over words that are not commands", () => {
      expect(
        backed(
          'for c in "fix the audit" "build it"; do echo $c; done',
          "bun audit",
        ),
      ).toBe(false);
    });

    test("reads a shell without -c as an ordinary command", () => {
      expect(backed("bash run.sh", "bash run.sh")).toBe(true);
    });

    test("does not read the script of a shell without -c as a command", () => {
      expect(backed("bash bun-test.sh", "bun test")).toBe(false);
    });

    test("backs a command that stands in the body of a loop without a list", () => {
      expect(backed("for c; do bun test; done", "bun test")).toBe(true);
    });

    test("does not read a separator in quotes as the start of a command", () => {
      expect(backed("echo 'x; bun test'", "bun test")).toBe(false);
    });

    test("does not read a separator in double quotes as the start of a command", () => {
      expect(backed('git commit -m "a && bun test"', "bun test")).toBe(false);
    });

    test("does not read a command after a backslash that escapes the separator", () => {
      expect(backed("echo a\\; bun test", "bun test")).toBe(false);
    });

    test("reads a command in a shell that is nested twice, but not three times", () => {
      const nested = 'bash -c "bash -c \'bash -c \\"bun test\\"\'"';

      expect(backed(nested, "bun test")).toBe(false);
    });
  });

  describe("the parts of a joined command", () => {
    test("returns the part that no record backs, not the whole command", () => {
      expect(unbacked(["bun test"], "bun test && bun run e2e")).toEqual([
        "bun run e2e",
      ]);
    });

    test("returns every part that no record backs", () => {
      expect(unbacked(["git status"], "bun run a; bun run b")).toEqual([
        "bun run a",
        "bun run b",
      ]);
    });

    test("returns the part of an or without the part that is backed", () => {
      expect(unbacked(["bun test"], "bun test || bun run e2e")).toEqual([
        "bun run e2e",
      ]);
    });

    test("returns the part after a cd, written as it is in the command", () => {
      expect(
        unbacked(["bun test"], "cd web && FOO=Bar bun run E2E --flag"),
      ).toEqual(["FOO=Bar bun run E2E --flag"]);
    });

    test("returns the same part once", () => {
      expect(unbacked([], "bun run e2e; bun run e2e")).toEqual(["bun run e2e"]);
    });

    test("backs every part when each is backed", () => {
      expect(
        unbacked(["bun test", "lint"], "bun test && bun run lint"),
      ).toEqual([]);
    });

    test("does not count the part after a pipe", () => {
      expect(unbacked(["bun test"], "bun test | tail -5 | grep ok")).toEqual(
        [],
      );
    });

    test("counts a part after an or, not read as a pipe", () => {
      expect(unbacked(["bun test"], "bun test || tail -5")).toEqual([
        "tail -5",
      ]);
    });

    test("returns the part with the quotes that it was written with", () => {
      expect(unbacked([], "echo a && git commit -m 'a b'")).toEqual([
        "git commit -m 'a b'",
      ]);
    });

    test("returns the part of a command in a shell as the whole part of the shell", () => {
      expect(unbacked([], "bash -c 'bun run e2e'")).toEqual([
        "bash -c 'bun run e2e'",
      ]);
    });
  });

  describe("the work that it does", () => {
    // 1文字ずつ、同じ長さのどの区切りにも当たる文字を並べる。正規表現の探し直しが、文の長さの2乗になる形を含む。
    const HOSTILE = [
      "9".repeat(1_000_000),
      " ".repeat(1_000_000),
      "9 ".repeat(500_000),
      ">&".repeat(500_000),
      "9>&".repeat(333_333),
      `"'\`9 >& `.repeat(125_000),
      "\\".repeat(1_000_000),
      "=".repeat(1_000_000),
      "a=b ".repeat(250_000),
      "&&;|".repeat(250_000),
    ];

    test.each(HOSTILE.map((text, index) => [index, text] as const))(
      "reads a record of 1,000,000 characters in a short time (%s)",
      (_index, text) => {
        const started = Date.now();
        unbackedParts([text])("bun run e2e");

        expect(Date.now() - started).toBeLessThan(1_000);
      },
    );

    test.each(HOSTILE.map((text, index) => [index, text] as const))(
      "reads a written command of 1,000,000 characters in a short time (%s)",
      (_index, text) => {
        const started = Date.now();
        unbackedParts(["bun test"])(`bun run e2e ${text}`);

        expect(Date.now() - started).toBeLessThan(1_000);
      },
    );

    test("does not read a command after the limit of the length", () => {
      expect(backed(`${"x ".repeat(6_000)}&& bun test`, "bun test")).toBe(
        false,
      );
    });

    test("reads a command before the limit of the length", () => {
      expect(backed(`bun test && ${"x ".repeat(6_000)}`, "bun test")).toBe(
        true,
      );
    });
  });
});
