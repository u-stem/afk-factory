import { describe, expect, test } from "bun:test";

import {
  confinementProfile,
  type ConfinementScope,
} from "@/server/infrastructure/confinement/confinement-profile";

const DATA = "/Users/me/.local/share/afktory";

const SCOPE: ConfinementScope = {
  userHome: "/Users/me",
  privatePaths: ["/Users/me/.ssh"],
  dataFolders: [DATA],
  worktree: `${DATA}/runs/r1/worktree`,
  clone: `${DATA}/runs/r1/clone.git`,
  home: `${DATA}/runs/r1/home`,
  outputs: [`${DATA}/runs/r1/report.json`],
  runFolders: [`${DATA}/runs/r1`],
  databaseFiles: [`${DATA}/afktory.db`],
  cacheDir: `${DATA}/cache`,
  readableFolders: [`${DATA}/gh-empty`],
  systemTempFolders: ["/private/var/folders/x/T"],
  claudeTemp: null,
  deniedPorts: [23500, 23501],
};

describe("confinementProfile", () => {
  test("allows everything first, so that the later rules win", () => {
    expect(
      confinementProfile(SCOPE).startsWith("(version 1)\n(allow default)\n"),
    ).toBe(true);
  });

  test("denies every port that it gets", () => {
    expect(confinementProfile(SCOPE)).toContain(
      '(deny network-outbound (remote ip "localhost:23500") (remote ip "localhost:23501"))',
    );
  });

  // 本物の仕組みに触れないと、動きでは確かめられないもの。
  test.each([
    '(global-name "com.apple.SecurityServer")',
    "(deny user-preference-write)",
    "(deny lsopen)",
    "(deny appleevent-send)",
    "(deny job-creation)",
  ])("closes a way out: %s", (rule) => {
    expect(confinementProfile(SCOPE)).toContain(rule);
  });

  test.each(["file-write*", "network-outbound"])(
    "lets the commands use their own folder even among the files of other programs (%s)",
    (operation) => {
      const profile = confinementProfile({
        ...SCOPE,
        worktree: "/private/tmp/claude-1/run",
      });

      expect(
        profile.indexOf(
          `(allow ${operation} (subpath "/private/tmp/claude-1/run")`,
        ),
      ).toBeGreaterThan(
        profile.indexOf(`(deny ${operation} (regex #"^/private/tmp/`),
      );
    },
  );

  test("lets the commands of claude write nothing but the folder that they end in among its own files", () => {
    expect(
      confinementProfile({
        ...SCOPE,
        claudeTemp: `${DATA}/runs/r1/claude/tmp`,
      }),
    ).toContain(
      String.raw`(allow file-write* (regex #"^/Users/me/\.local/share/afktory/runs/r1/claude/tmp/claude-[^/]+-cwd$"))`,
    );
  });

  test("has no rule about the files of claude for the other commands", () => {
    expect(confinementProfile(SCOPE)).not.toContain("-cwd$");
  });

  test("escapes a quote and a backslash in a path", () => {
    expect(
      confinementProfile({ ...SCOPE, worktree: String.raw`/a"b\c` }),
    ).toContain(String.raw`(subpath "/a\"b\\c")`);
  });

  test("escapes the home in the pattern of the visible folders", () => {
    expect(
      confinementProfile({ ...SCOPE, userHome: '/Users/a.b"c' }),
    ).toContain(String.raw`(deny file-read* (regex #"^/Users/a\.b.c/[^.]"))`);
  });
});
