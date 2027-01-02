import { describe, expect, test } from "bun:test";

import type {
  CiFileContentAnswer,
  CiFileEntry,
  CiFileList,
} from "@/client/features/work-items/api/work-items-api";
import { PRELOAD_FILES } from "@/client/features/work-items/lib/ci-file-diff";
import {
  createCiFilesLoader,
  type HeldCandidate,
  isLoaded,
} from "@/client/features/work-items/lib/ci-files-loader";

const HEAD = "b".repeat(40);

const SMALL: CiFileEntry = {
  path: ".github/workflows/ci.yml",
  shownPath: ".github/workflows/ci.yml",
  hasHiddenCharacters: false,
  change: "modified",
  kind: "file",
  modeChange: null,
  added: 3,
  deleted: 1,
  binary: false,
  large: false,
  link: null,
  submodule: null,
};

// 畳むファイル。前もって読まない。
const LARGE: CiFileEntry = {
  ...SMALL,
  path: ".github/workflows/big.yml",
  added: null,
  deleted: null,
  binary: null,
  large: true,
};

const LIST: CiFileList = { head: HEAD, files: [SMALL, LARGE], omitted: 0 };

const TEXT: CiFileContentAnswer = {
  kind: "text",
  before: "a: 1\n",
  after: "a: 2\n",
  hasHiddenCharacters: false,
};

// 止めた一時停止の実行。loader が読む項目だけを持つ。
const HELD: HeldCandidate = {
  id: "run-2",
  result: "paused",
  pauseReason: "ci_files_changed",
  resumeRequested: false,
};

// `list` の `gone` は、止めた実行でなくなった(409 か 404)ときの答え。`throws` は、読めなかった(通信の失敗か、ほかの応答)ときの答え。
function setUp(
  options: {
    readonly list?: CiFileList | "gone" | "throws";
    readonly content?: CiFileContentAnswer;
  } = {},
) {
  const asked: [string, string][] = [];
  const read: string[] = [];
  let list = options.list ?? LIST;
  const loader = createCiFilesLoader({
    list: async (id, runId) => {
      asked.push([id, runId]);
      if (list === "throws")
        throw new Error("Failed to load the CI files: 500");
      return list === "gone" ? undefined : list;
    },
    content: async (_id, _runId, path, head) => {
      read.push(`${head.slice(0, 1)} ${path}`);
      return options.content ?? TEXT;
    },
  });
  const changeList = (next: CiFileList | "gone" | "throws") => {
    list = next;
  };
  return { loader, asked, read, changeList };
}

describe("createCiFilesLoader", () => {
  test("reads the CI files of the latest run held for its CI files", async () => {
    const { loader } = setUp();

    expect(
      await loader.load("item-1", [HELD, { ...HELD, id: "run-1" }]),
    ).toEqual({
      kind: "loaded",
      runId: "run-2",
      list: LIST,
      contents: { ".github/workflows/ci.yml": TEXT },
    });
  });

  test("asks with the item and the held run", async () => {
    const { loader, asked } = setUp();

    await loader.load("item-1", [HELD]);

    expect(asked).toEqual([["item-1", "run-2"]]);
  });

  test.each<[string, readonly HeldCandidate[]]>([
    ["no run", []],
    ["running", [{ ...HELD, result: "running", pauseReason: null }]],
    ["paused by the user", [{ ...HELD, pauseReason: "user" }]],
    ["resume requested", [{ ...HELD, resumeRequested: true }]],
  ])(
    "reads nothing for a run not held for its CI files (%s)",
    async (_case, runs) => {
      const { loader, asked } = setUp();

      await loader.load("item-1", runs);

      expect(asked).toEqual([]);
    },
  );

  test("gives nothing when the run is no longer held", async () => {
    const { loader } = setUp({ list: "gone" });

    expect(await loader.load("item-1", [HELD])).toBeNull();
  });

  test("tells that the CI files could not be read when reading throws", async () => {
    const { loader } = setUp({ list: "throws" });

    expect(await loader.load("item-1", [HELD])).toEqual({
      kind: "failed",
      runId: "run-2",
    });
  });

  test("keeps the last list of the same held run when a later read throws", async () => {
    const { loader, changeList } = setUp();
    const first = await loader.load("item-1", [HELD]);
    changeList("throws");

    expect(await loader.load("item-1", [HELD])).toEqual(first);
  });

  test("tells that the CI files could not be read when a later read throws for another run", async () => {
    const { loader, changeList } = setUp();
    await loader.load("item-1", [HELD]);
    changeList("throws");

    expect(await loader.load("item-1", [{ ...HELD, id: "run-3" }])).toEqual({
      kind: "failed",
      runId: "run-3",
    });
  });

  test("forgets the last list once the run is no longer held", async () => {
    const { loader, changeList } = setUp();
    await loader.load("item-1", [HELD]);
    await loader.load("item-1", [{ ...HELD, resumeRequested: true }]);
    changeList("throws");

    expect(await loader.load("item-1", [HELD])).toEqual({
      kind: "failed",
      runId: "run-2",
    });
  });

  test("forgets the last list once the run is gone", async () => {
    const { loader, changeList } = setUp();
    await loader.load("item-1", [HELD]);
    changeList("gone");
    await loader.load("item-1", [HELD]);
    changeList("throws");

    expect(await loader.load("item-1", [HELD])).toEqual({
      kind: "failed",
      runId: "run-2",
    });
  });

  test("keeps the page loading when reading throws", async () => {
    const { loader } = setUp({ list: "throws" });

    const settled = await loader.load("item-1", [HELD]).then(
      () => "resolved",
      () => "rejected",
    );

    expect(settled).toBe("resolved");
  });

  test("reads only the contents of the diffs shown open", async () => {
    const { loader, read } = setUp();

    await loader.load("item-1", [HELD]);

    expect(read).toEqual(["b .github/workflows/ci.yml"]);
  });

  test("reads at most the first contents, even across reloads", async () => {
    const files = Array.from({ length: PRELOAD_FILES + 3 }, (_, i) => ({
      ...SMALL,
      path: `.github/workflows/${i}.yml`,
    }));
    const { loader, read } = setUp({ list: { ...LIST, files } });

    await loader.load("item-1", [HELD]);
    await loader.load("item-1", [HELD]);

    expect(read).toHaveLength(PRELOAD_FILES);
  });

  test("reads each content once across reloads", async () => {
    const { loader, read } = setUp();

    await loader.load("item-1", [HELD]);
    await loader.load("item-1", [HELD]);

    expect(read).toEqual(["b .github/workflows/ci.yml"]);
  });

  test("reads again after the held commit changes", async () => {
    const { loader, read, changeList } = setUp();

    await loader.load("item-1", [HELD]);
    changeList({ ...LIST, head: "c".repeat(40) });
    await loader.load("item-1", [HELD]);

    expect(read).toEqual([
      "b .github/workflows/ci.yml",
      "c .github/workflows/ci.yml",
    ]);
  });

  test("leaves out a content it could not read", async () => {
    const { loader } = setUp({
      content: { kind: "failed", reason: "network" },
    });

    const data = await loader.load("item-1", [HELD]);

    expect(data?.kind === "loaded" ? data.contents : undefined).toEqual({});
  });
});

describe("isLoaded", () => {
  test.each<[string, CiFileContentAnswer, boolean]>([
    ["text", TEXT, true],
    ["binary", { kind: "binary" }, true],
    ["too large", { kind: "too_large" }, true],
    ["stale", { kind: "stale" }, false],
    ["failed", { kind: "failed", reason: "server" }, false],
  ])("keeps only the answers worth showing (%s)", (_case, answer, loaded) => {
    expect(isLoaded(answer)).toBe(loaded);
  });
});
