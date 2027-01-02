import { describe, expect, test } from "bun:test";

import type {
  CiFileEntry,
  ListCiFiles,
} from "@/server/application/list-ci-files";
import type { Run } from "@/server/application/ports/run-repository";
import {
  createReadWorkflowChanges,
  WORKFLOW_DIFF_MAX_BYTES,
  WORKFLOW_DIFF_MAX_CHARS,
} from "@/server/application/read-workflow-changes";
import { createRunFixture } from "@/server/application/run-fixture.test-support";

const AT = new Date("2026-12-06T09:00:00.000Z");
const START = "a".repeat(40);
const HEAD = "b".repeat(40);
const PATH = ".github/workflows/ci.yml";

const HELD: Run = createRunFixture(AT)({
  id: "run-1",
  workItemId: "item-1",
  result: "paused",
  pauseReason: "ci_files_changed",
  startSha: START,
  heldSha: HEAD,
  heldAt: AT,
});

function entry(overrides: Partial<CiFileEntry> = {}): CiFileEntry {
  return {
    path: PATH,
    shownPath: PATH,
    hasHiddenCharacters: false,
    change: "modified",
    kind: "file",
    modeChange: null,
    added: 1,
    deleted: 1,
    binary: false,
    large: false,
    link: null,
    submodule: null,
    ...overrides,
  };
}

// `lines` の行(印を含む)を持つ、1つのファイルの節。
function section(path: string, lines: readonly string[]): string {
  const old = lines.filter((line) => !line.startsWith("+")).length;
  const next = lines.filter((line) => !line.startsWith("-")).length;
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${old} +1,${next} @@`,
    ...lines,
    "",
  ].join("\n");
}

const CHANGED = section(PATH, [" on: push", "-old", "+new"]);

function setUp({
  files = [entry()],
  omitted = 0,
  diff = CHANGED,
  run = HELD,
  list,
}: {
  readonly files?: readonly CiFileEntry[];
  readonly omitted?: number;
  /** git の答え。null は、上限を超えたこと。 */
  readonly diff?: string | null;
  readonly run?: Run | null;
  readonly list?: ListCiFiles;
} = {}) {
  const asked: unknown[][] = [];
  const read = createReadWorkflowChanges({
    list:
      list ??
      (async () => ({ ok: true, value: { head: HEAD, files, omitted } })),
    runs: { findById: () => run ?? undefined },
    git: {
      fullContextDiff: async (...args) => {
        asked.push(args);
        return diff ?? undefined;
      },
    },
  });
  return { read, asked };
}

async function filesOf(options: Parameters<typeof setUp>[0] = {}) {
  const result = await setUp(options).read("item-1", "run-1");
  if (!result.ok) throw new Error(result.reason);
  return result.value.files;
}

describe("createReadWorkflowChanges", () => {
  test("returns the whole file with marks", async () => {
    const result = await setUp({ omitted: 2 }).read("item-1", "run-1");

    expect(result).toEqual({
      ok: true,
      value: {
        head: HEAD,
        omitted: 2,
        files: [
          {
            path: PATH,
            change: "modified",
            kind: "file",
            modeChange: null,
            added: 1,
            deleted: 1,
            diff: " on: push\n-old\n+new\n",
            hiddenCharacters: 0,
            unread: null,
          },
        ],
      },
    });
  });

  test("asks git for the range from the base of the run to the held commit", async () => {
    const { read, asked } = setUp();

    await read("item-1", "run-1");

    expect(asked).toEqual([
      ["acme/web", START, HEAD, [PATH], WORKFLOW_DIFF_MAX_BYTES],
    ]);
  });

  test("passes on the reason of the list", async () => {
    const list: ListCiFiles = async () => ({ ok: false, reason: "not_found" });

    const result = await setUp({ list }).read("item-1", "run-1");

    expect(result).toEqual({ ok: false, reason: "not_found" });
  });

  test.each<[string, Run | null, string]>([
    ["the held commit changed", { ...HELD, heldSha: START }, "conflict"],
    ["the run is gone", null, "not_found"],
  ])("fails when %s after the list was made", async (_case, run, reason) => {
    const result = await setUp({ run }).read("item-1", "run-1");

    expect(result).toMatchObject({ ok: false, reason });
  });

  test.each<[string, Partial<CiFileEntry>, string]>([
    ["a submodule", { kind: "submodule", binary: null }, "submodule"],
    ["a symlink", { kind: "symlink", binary: null }, "symlink"],
    ["a name that is not UTF-8", { path: "a\ufffd.yml" }, "unreadable"],
    ["a large file", { large: true, binary: null }, "too_large"],
    ["a binary file", { added: null, deleted: null, binary: true }, "binary"],
  ])("does not ask git for %s", async (_case, overrides, unread) => {
    const { read, asked } = setUp({ files: [entry(overrides)], diff: "" });

    const result = await read("item-1", "run-1");

    expect([result, asked[0]?.[3]]).toMatchObject([
      { value: { files: [{ diff: null, unread }] } },
      [],
    ]);
  });

  test.each<[string, Partial<CiFileEntry>]>([
    ["the added lines", { added: 2 }],
    ["the deleted lines", { deleted: 2 }],
  ])(
    "does not show a diff that disagrees with the list about %s",
    async (_case, overrides) => {
      const [file] = await filesOf({ files: [entry(overrides)] });

      expect(file).toMatchObject({ diff: null, unread: "unreadable" });
    },
  );

  test("does not show a content that is not UTF-8", async () => {
    const [file] = await filesOf({
      diff: section(PATH, [" on: push", "-run: \ufffd", "+run: \ufffd"]),
    });

    expect(file).toMatchObject({ diff: null, unread: "unreadable" });
  });

  test("finds the lines of a deleted file by its old path", async () => {
    const [file] = await filesOf({
      files: [entry({ change: "deleted", added: 0 })],
      diff: [
        `diff --git a/${PATH} b/${PATH}`,
        `--- a/${PATH}`,
        "+++ /dev/null",
        "@@ -1 +0,0 @@",
        "-on: push",
        "",
      ].join("\n"),
    });

    expect(file).toMatchObject({ diff: "-on: push\n", unread: null });
  });

  test("gives an empty diff for a file with no changed line", async () => {
    const [file] = await filesOf({
      files: [entry({ added: 0, deleted: 0 })],
      diff: "",
    });

    expect(file).toMatchObject({ diff: "", unread: null });
  });

  test("marks the characters that cannot be seen, and counts them", async () => {
    const path = ".github/workflows/a\u202e.yml";

    const [file] = await filesOf({
      files: [entry({ path, added: 1, deleted: 0 })],
      diff: section(path, ["+run: a\u200bb"]),
    });

    expect(file).toMatchObject({
      path: ".github/workflows/a<hidden U+202E>.yml",
      diff: "+run: a<hidden U+200B>b\n",
      hiddenCharacters: 2,
    });
  });

  test("does not report the line ends of a CRLF file", async () => {
    const [file] = await filesOf({
      diff: section(PATH, [" on: push\r", "-old\r", "+new\r"]),
    });

    expect(file?.hiddenCharacters).toBe(0);
  });

  test("stops showing diffs once they pass the limit together", async () => {
    const half = `+${"x".repeat(WORKFLOW_DIFF_MAX_CHARS / 2)}`;
    const files = await filesOf({
      files: ["a", "b", "c"].map((name) =>
        entry({ path: name, added: 1, deleted: 0 }),
      ),
      diff: ["a", "b", "c"].map((name) => section(name, [half])).join(""),
    });

    expect(files.map(({ unread }) => unread)).toEqual([
      null,
      "too_large",
      "too_large",
    ]);
  });

  test("shows no diff when the answer of git passes the limit", async () => {
    const files = await filesOf({
      files: [entry(), entry({ path: "link", kind: "symlink" })],
      diff: null,
    });

    expect(files.map(({ unread }) => unread)).toEqual(["too_large", "symlink"]);
  });

  test("still shows a small file after one that passes the limit alone", async () => {
    const diffs = {
      large: `+${"x".repeat(WORKFLOW_DIFF_MAX_CHARS)}`,
      small: "+on: push",
    };

    const files = await filesOf({
      files: Object.keys(diffs).map((path) =>
        entry({ path, added: 1, deleted: 0 }),
      ),
      diff: Object.entries(diffs)
        .map(([path, line]) => section(path, [line]))
        .join(""),
    });

    expect(files.map(({ unread }) => unread)).toEqual(["too_large", null]);
  });
});
