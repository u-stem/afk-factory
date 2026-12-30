import { describe, expect, test } from "bun:test";

import {
  confinementProfile,
  type ConfinementScope,
} from "@/server/infrastructure/confinement/confinement-profile";

const SCOPE: ConfinementScope = {
  home: "/Users/me",
  dataFolders: ["/Users/me/.local/share/afktory"],
  ownFolders: ["/Users/me/.local/share/afktory/runs/r1"],
  readableFolders: ["/Users/me/.local/share/afktory/gh-empty"],
  systemTempFolders: ["/private/var/folders/x/T"],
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

  test("allows a folder of the run after it denies the folders of the factory", () => {
    const profile = confinementProfile(SCOPE);

    expect(
      profile.indexOf(
        '(allow file-read* (subpath "/Users/me/.local/share/afktory/runs/r1")',
      ),
    ).toBeGreaterThan(
      profile.indexOf('(subpath "/Users/me/.local/share/afktory"))'),
    );
  });

  test.each(["file-write*", "network-outbound"])(
    "lets the run use its own folder even among the files of other programs (%s)",
    (operation) => {
      const profile = confinementProfile({
        ...SCOPE,
        ownFolders: ["/private/tmp/claude-1/run"],
      });

      expect(
        profile.indexOf(
          `(allow ${operation} (subpath "/private/tmp/claude-1/run"))`,
        ),
      ).toBeGreaterThan(profile.lastIndexOf(`(deny ${operation} (regex`));
    },
  );

  test("escapes a quote and a backslash in a path", () => {
    expect(
      confinementProfile({ ...SCOPE, ownFolders: [String.raw`/a"b\c`] }),
    ).toContain(String.raw`(subpath "/a\"b\\c")`);
  });

  test("escapes the home in the pattern of the visible folders", () => {
    expect(confinementProfile({ ...SCOPE, home: '/Users/a.b"c' })).toContain(
      String.raw`(deny file-read* (regex #"^/Users/a\.b.c/[^.]"))`,
    );
  });
});
