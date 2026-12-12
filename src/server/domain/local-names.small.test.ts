import { describe, expect, test } from "bun:test";

import {
  DATA_PLACEHOLDER,
  HOME_PLACEHOLDER,
  type LocalNames,
  replaceLocalFolders,
  revealsLocalName,
} from "@/server/domain/local-names";

const names: LocalNames = {
  folders: [
    { path: "/Users/alice", placeholder: HOME_PLACEHOLDER },
    { path: "/Users/alice/Library/afk/", placeholder: DATA_PLACEHOLDER },
  ],
  userName: "alice",
};

describe("replaceLocalFolders", () => {
  test("replaces the home folder with a tilde", () => {
    expect(replaceLocalFolders("see /Users/alice/work/a.ts", names)).toBe(
      "see ~/work/a.ts",
    );
  });

  test("replaces the data folder inside the home folder with its own name", () => {
    expect(
      replaceLocalFolders("at /Users/alice/Library/afk/runs/1/a.ts", names),
    ).toBe("at AFK_FACTORY_DATA/runs/1/a.ts");
  });

  test("replaces a path in another case", () => {
    expect(replaceLocalFolders("see /users/ALICE/work", names)).toBe(
      "see ~/work",
    );
  });

  test("replaces every occurrence", () => {
    expect(
      replaceLocalFolders("/Users/alice/a and /Users/alice/b", names),
    ).toBe("~/a and ~/b");
  });

  test("replaces a path that ends a sentence", () => {
    expect(replaceLocalFolders("it is in /Users/alice.", names)).toBe(
      "it is in ~.",
    );
  });

  test("replaces a path inside inline code", () => {
    expect(replaceLocalFolders("`/Users/alice/a.ts`", names)).toBe("`~/a.ts`");
  });

  test("leaves a folder whose name only starts with the same letters", () => {
    expect(replaceLocalFolders("/Users/alice2/work", names)).toBe(
      "/Users/alice2/work",
    );
  });

  test("leaves a folder whose name continues with a dot and a letter", () => {
    expect(replaceLocalFolders("/Users/alice.bak/work", names)).toBe(
      "/Users/alice.bak/work",
    );
  });

  test("does not replace the name that it wrote", () => {
    expect(
      replaceLocalFolders("/Users/alice/Library/afk", {
        folders: [
          { path: "/Users/alice/Library/afk", placeholder: "/Users/alice" },
          { path: "/Users/alice", placeholder: "~" },
        ],
        userName: "",
      }),
    ).toBe("/Users/alice");
  });

  test("ignores an empty path", () => {
    expect(
      replaceLocalFolders("/a/b", {
        folders: [{ path: "", placeholder: "x" }],
        userName: "",
      }),
    ).toBe("/a/b");
  });

  test("leaves ordinary text", () => {
    expect(replaceLocalFolders("src/server/a.ts を直しました", names)).toBe(
      "src/server/a.ts を直しました",
    );
  });
});

describe("revealsLocalName", () => {
  test("finds the home folder", () => {
    expect(revealsLocalName("see /Users/alice/work/a.ts", names)).toBe(true);
  });

  test("finds the home folder in another case", () => {
    expect(revealsLocalName("see /users/ALICE/work", names)).toBe(true);
  });

  test("finds the data folder written with a trailing slash", () => {
    expect(revealsLocalName("at /Users/alice/Library/afk", names)).toBe(true);
  });

  test("finds the user name as a segment of another path", () => {
    expect(revealsLocalName("in /home/alice/code", names)).toBe(true);
  });

  test("finds the user name as a segment of a Windows path", () => {
    expect(revealsLocalName("in C:\\Users\\alice\\code", names)).toBe(true);
  });

  test("finds the user name as the last segment", () => {
    expect(revealsLocalName("in /home/alice", names)).toBe(true);
  });

  test("does not find the user name inside a longer word", () => {
    expect(
      revealsLocalName("the alice-chan and malice in /x/alicex/y", names),
    ).toBe(false);
  });

  test("does not find ordinary text", () => {
    expect(revealsLocalName("src/server/a.ts を直しました", names)).toBe(false);
  });

  test("does not find the names after they were replaced", () => {
    expect(
      revealsLocalName(
        replaceLocalFolders("/Users/alice/Library/afk/a /Users/alice/b", names),
        names,
      ),
    ).toBe(false);
  });

  test("still finds a name that the replacement left alone", () => {
    expect(
      revealsLocalName(
        replaceLocalFolders("/Users/alice2/x and /home/alice/y", names),
        names,
      ),
    ).toBe(true);
  });

  test("treats a user name with regular expression characters literally", () => {
    expect(
      revealsLocalName("/home/ab/c", { folders: [], userName: "a.+" }),
    ).toBe(false);
  });

  test("ignores an empty path and an empty user name", () => {
    expect(
      revealsLocalName("/a/b", {
        folders: [{ path: "", placeholder: "x" }],
        userName: "",
      }),
    ).toBe(false);
  });
});
