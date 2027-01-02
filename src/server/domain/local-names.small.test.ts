import { describe, expect, test } from "bun:test";

import {
  COMPUTER_PLACEHOLDER,
  DATA_PLACEHOLDER,
  HOME_PLACEHOLDER,
  localFolderMatches,
  type LocalNames,
  localNamesOf,
  LOGIN_PLACEHOLDER,
  PERSON_PLACEHOLDER,
  replaceLocalFolders,
  revealsLocalName,
  SOURCE_PLACEHOLDER,
} from "@/server/domain/local-names";

const names: LocalNames = {
  folders: [
    { path: "/Users/alice", placeholder: HOME_PLACEHOLDER },
    { path: "/Users/alice/Library/afk/", placeholder: DATA_PLACEHOLDER },
  ],
  people: [],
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
    ).toBe("at AFKTORY_DATA/runs/1/a.ts");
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

  test("ignores an empty path", () => {
    expect(
      replaceLocalFolders("/a/b", {
        folders: [{ path: "", placeholder: "x" }],
        people: [],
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
      revealsLocalName("/home/ab/c", {
        folders: [],
        people: [],
        userName: "a.+",
      }),
    ).toBe(false);
  });

  test("ignores an empty path and an empty user name", () => {
    expect(
      revealsLocalName("/a/b", {
        folders: [{ path: "", placeholder: "x" }],
        people: [],
        userName: "",
      }),
    ).toBe(false);
  });
});

describe("localFolderMatches", () => {
  test("gives the range and the name of each folder", () => {
    expect(
      localFolderMatches(
        "a /Users/alice/x b /Users/alice/Library/afk/y",
        names,
      ),
    ).toEqual([
      { start: 2, end: 14, placeholder: HOME_PLACEHOLDER },
      { start: 19, end: 43, placeholder: DATA_PLACEHOLDER },
    ]);
  });

  test("gives nothing when there is no folder", () => {
    expect(
      localFolderMatches("a", { folders: [], people: [], userName: "" }),
    ).toEqual([]);
  });

  test("gives nothing for an empty path", () => {
    expect(
      localFolderMatches("a", {
        folders: [{ path: "/", placeholder: "x" }],
        people: [],
        userName: "",
      }),
    ).toEqual([]);
  });
});

describe("revealsLocalName: another way of writing", () => {
  test.each([
    ["a percent-encoded path", "%2FUsers%2Falice%2Fwork"],
    ["a doubly percent-encoded path", "%252FUsers%252Falice%252Fwork"],
    ["a path with backslashes", "\\/Users\\/alice\\/work"],
    ["a path with decimal references", "&#47;Users&#47;alice&#47;work"],
    ["a path with hex references", "&#x2F;Users&#x2F;alice"],
    ["a path with a named reference", "&sol;Users&sol;alice"],
    ["a path that emphasis splits", "/Users/**alice**/work"],
    ["a path that a code span splits", "/Users/`alice`/work"],
    ["a user name in a percent-encoded segment", "%2Fhome%2Falice%2Fcode"],
  ])("finds %s", (_name, text) => {
    expect(revealsLocalName(text, names)).toBe(true);
  });

  test("does not find a stray percent sign", () => {
    expect(revealsLocalName("100% sure and %zz", names)).toBe(false);
  });

  test("leaves a bad percent sequence as it is", () => {
    expect(revealsLocalName("%E0%A4%A and /Users/alice", names)).toBe(true);
  });
});

describe("localNamesOf", () => {
  const PLACES = {
    data: "/Users/alice/.local/share/afktory-dev",
    login: "/Users/alice/.local/share/afktory/claude",
    source: "/Users/alice/src/afktory",
    home: "/Users/alice",
  };
  const composed = localNamesOf(PLACES, "alice", { person: "", computers: [] });
  const named = localNamesOf(PLACES, "alice", {
    person: "Alice Example",
    computers: ["Alice Example’s MacBook Pro", "alices-macbook"],
  });

  const nameOf = (person: string) =>
    localNamesOf(PLACES, "alice", { person, computers: [] });

  test.each([
    ["by Alice Example.", `by ${PERSON_PLACEHOLDER}.`],
    ["by ALICE EXAMPLE", `by ${PERSON_PLACEHOLDER}`],
    ["by Alice\nExample", `by ${PERSON_PLACEHOLDER}`],
    ["by Alice\u3000Example-san", `by ${PERSON_PLACEHOLDER}-san`],
    ["on Alice Example’s MacBook Pro", `on ${COMPUTER_PLACEHOLDER}`],
    ["on Alice Example's MacBook Pro", `on ${COMPUTER_PLACEHOLDER}`],
    ["ssh alices-macbook.local", `ssh ${COMPUTER_PLACEHOLDER}.local`],
    ["/Users/alice/Alice Example/a", `~/${PERSON_PLACEHOLDER}/a`],
    ["Alice Example in /Users/alice/a", `${PERSON_PLACEHOLDER} in ~/a`],
  ])("replaces the names of the person and the computer in %p", (text, out) => {
    expect(replaceLocalFolders(text, named)).toBe(out);
  });

  test.each(["田中 太郎", "田中太郎", "田中\u3000太郎"])(
    "replaces %p, with or without the space",
    (written) => {
      expect(replaceLocalFolders(written, nameOf("田中 太郎"))).toBe(
        PERSON_PLACEHOLDER,
      );
    },
  );

  test.each(["rename the CLI names", "the public li name", "tommy-machine"])(
    "leaves %p, which only holds the letters of a name",
    (text) => {
      const short = localNamesOf(PLACES, "alice", {
        person: "Li Na",
        computers: ["my-mac"],
      });
      expect([
        replaceLocalFolders(text, short),
        revealsLocalName(text, short),
      ]).toEqual([text, false]);
    },
  );

  test("replaces a folder that holds the name as a folder", () => {
    const names = localNamesOf(
      { ...PLACES, home: "/Users/Alice Example" },
      "alice",
      { person: "Alice Example", computers: [] },
    );
    expect(replaceLocalFolders("/Users/Alice Example/a", names)).toBe("~/a");
  });

  test.each([
    "by Alice **Example**",
    "by Alice&nbsp;Example",
    "> by Alice\n> Example",
    "// by Alice\n  // Example",
    "# by Alice\n# Example",
  ])("finds the name that is split in %p", (text) => {
    expect(revealsLocalName(text, named)).toBe(true);
  });

  test.each(["host alice-dev.corp.test", "ssh alice-dev"])(
    "replaces the name that the network gave to the computer in %p",
    (text) => {
      const names = localNamesOf(PLACES, "alice", {
        person: "",
        computers: ["alice-dev.corp.test"],
      });
      expect(replaceLocalFolders(text, names)).toBe(
        text.replace(/alice\S+/, COMPUTER_PLACEHOLDER),
      );
    },
  );

  test("replaces a name of one word that the network made longer", () => {
    const names = localNamesOf(PLACES, "alice", {
      person: "",
      computers: ["alice.corp.test"],
    });
    expect(replaceLocalFolders("alice.corp.test by alice", names)).toBe(
      `${COMPUTER_PLACEHOLDER} by alice`,
    );
  });

  test("finds no name in a text whose names were replaced", () => {
    expect(
      revealsLocalName(
        replaceLocalFolders("Alice Example on alices-macbook.local", named),
        named,
      ),
    ).toBe(false);
  });

  test.each(["田中太郎", "Zoë Example", "Alice-Example"])(
    "takes the telling name %p",
    (name) => {
      expect(nameOf(name).people).toEqual([
        { name, placeholder: PERSON_PLACEHOLDER },
      ]);
    },
  );

  test.each([
    "",
    "Mark",
    "A-1",
    "太郎",
    "MacBook Pro",
    "MacBook\u00a0Pro",
    "MacBook-Pro-2",
    "MacBook-Pro.local",
    "Mac mini (3)",
    "iMac",
  ])("leaves out %p, which other texts also hold", (name) => {
    expect(
      localNamesOf(PLACES, "alice", { person: name, computers: [name] }).people,
    ).toEqual([]);
  });

  test("names the four places with their own placeholders", () => {
    expect(composed.folders).toEqual([
      {
        path: "/Users/alice/.local/share/afktory-dev",
        placeholder: DATA_PLACEHOLDER,
      },
      {
        path: "/Users/alice/.local/share/afktory/claude",
        placeholder: LOGIN_PLACEHOLDER,
      },
      {
        path: "/Users/alice/src/afktory",
        placeholder: SOURCE_PLACEHOLDER,
      },
      { path: "/Users/alice", placeholder: HOME_PLACEHOLDER },
    ]);
  });

  test("keeps the user name that was given", () => {
    expect(composed.userName).toBe("alice");
  });

  test("rewrites a path inside the source folder to the source name, not to the home", () => {
    expect(
      replaceLocalFolders("see /Users/alice/src/afktory/a.ts", composed),
    ).toBe("see AFKTORY_SOURCE/a.ts");
  });
});
