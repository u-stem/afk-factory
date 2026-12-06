import { describe, expect, test } from "bun:test";

import type { CiFileList } from "@/client/features/work-items/api/work-items-api";
import {
  createCiFilesLoader,
  type HeldCandidate,
} from "@/client/features/work-items/lib/ci-files-loader";

const LIST: CiFileList = { head: "b".repeat(40), files: [], omitted: 0 };

// 止めた一時停止の実行。loader が読む項目だけを持つ。
const HELD: HeldCandidate = {
  id: "run-2",
  result: "paused",
  pauseReason: "ci_files_changed",
  resumeRequested: false,
};

// `gone` は、止めた実行でなくなった(409 か 404)ときの答え。`throws` は、読めなかった(通信の失敗か、ほかの応答)ときの答え。
// 既定の引数は undefined を受けると既定の値になるので、名前で渡す。
function setUp(answer: CiFileList | "gone" | "throws" = LIST) {
  const asked: [string, string][] = [];
  const loader = createCiFilesLoader({
    list: async (id, runId) => {
      asked.push([id, runId]);
      if (answer === "throws")
        throw new Error("Failed to load the CI files: 500");
      return answer === "gone" ? undefined : answer;
    },
  });
  return { loader, asked };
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
    const { loader } = setUp("gone");

    expect(await loader.load("item-1", [HELD])).toBeNull();
  });

  test("tells that the CI files could not be read when reading throws", async () => {
    const { loader } = setUp("throws");

    expect(await loader.load("item-1", [HELD])).toEqual({
      kind: "failed",
      runId: "run-2",
    });
  });

  test("keeps the page loading when reading throws", async () => {
    const { loader } = setUp("throws");

    const settled = await loader.load("item-1", [HELD]).then(
      () => "resolved",
      () => "rejected",
    );

    expect(settled).toBe("resolved");
  });
});
