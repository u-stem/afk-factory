import { describe, expect, test } from "bun:test";

import { createOpenConfinement } from "@/server/application/open-confinement";

const RUN = {
  id: "run-2",
  repository: "acme/web",
  originRunId: null,
  continuesRunId: null,
};

const PATHS = {
  worktree: "/runs/run-2/worktree",
  clone: "/repos/acme/web.git",
  outputs: [
    "/runs/run-2/mutation-report.json",
    "/runs/run-2/recording.webm",
    "/runs/run-2/screenshots",
  ],
  runFolders: ["/runs/run-2", "/runs/run-2"],
};

function setUp(problem?: string | Error) {
  const checked: unknown[] = [];
  const open = createOpenConfinement({
    confinement: {
      check: async (paths) => {
        checked.push(paths);
        if (problem instanceof Error) throw problem;
        return problem;
      },
    },
    dirs: { runs: "/runs" },
    clonePath: (repository) => `/repos/${repository}.git`,
  });
  return { open, checked };
}

describe("createOpenConfinement", () => {
  test("lets the commands use the worktree, the clone and the files that they report to", async () => {
    expect(await setUp().open(RUN)).toEqual({
      ok: true,
      place: { kind: "confined", paths: PATHS },
    });
  });

  test("uses the worktree of the run that owns it", async () => {
    const { open, checked } = setUp();

    await open({ ...RUN, continuesRunId: "run-1" });

    expect(checked).toEqual([
      {
        ...PATHS,
        worktree: "/runs/run-1/worktree",
        runFolders: ["/runs/run-1", "/runs/run-2"],
      },
    ]);
  });

  test("tells why the confinement does not work", async () => {
    expect(await setUp("still readable").open(RUN)).toEqual({
      ok: false,
      detail: "still readable",
    });
  });

  test("does not throw when the check throws", async () => {
    expect(await setUp(new Error("disk full")).open(RUN)).toEqual({
      ok: false,
      detail: "Error: disk full",
    });
  });
});
