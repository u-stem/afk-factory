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
  home: "/runs/run-2/home",
  outputs: [
    "/runs/run-2/mutation-report.json",
    "/runs/run-2/recording.webm",
    "/runs/run-2/screenshots",
  ],
  runFolders: ["/runs/run-2", "/runs/run-2"],
};

const AUTHOR = { name: "Taro", email: "taro@example.com" };

function setUp(problem?: string | Error) {
  const prepared: unknown[] = [];
  const steps: string[] = [];
  const open = createOpenConfinement({
    confinement: {
      prepare: async (paths, author) => {
        prepared.push([paths, author]);
        steps.push("prepare");
        if (problem instanceof Error) throw problem;
        return problem;
      },
    },
    git: { readIdentity: async () => AUTHOR },
    folders: { dropHome: (ownerId) => steps.push(`drop ${ownerId}`) },
    dirs: { runs: "/runs" },
    clonePath: (repository) => `/repos/${repository}.git`,
  });
  return { open, prepared, steps };
}

describe("createOpenConfinement", () => {
  test("lets the commands use the worktree, the clone and the files that they report to", async () => {
    expect(await setUp().open(RUN, "new")).toEqual({
      ok: true,
      place: { kind: "confined", paths: PATHS },
    });
  });

  test("uses the worktree and the home of the run that owns them", async () => {
    const { open, prepared } = setUp();

    await open({ ...RUN, continuesRunId: "run-1" }, "resume");

    expect(prepared).toEqual([
      [
        {
          ...PATHS,
          worktree: "/runs/run-1/worktree",
          home: "/runs/run-1/home",
          runFolders: ["/runs/run-1", "/runs/run-2"],
        },
        AUTHOR,
      ],
    ]);
  });

  test.each([
    [
      "starts with a new home when the preparation starts over",
      "new",
      ["drop run-2", "prepare"],
    ],
    ["keeps the home when the work goes on", "resume", ["prepare"]],
    ["keeps the home when the work is taken up again", "reuse", ["prepare"]],
  ] as const)("%s", async (_what, mode, expected) => {
    const { open, steps } = setUp();

    await open(RUN, mode);

    expect(steps).toEqual([...expected]);
  });

  test("tells why the confinement does not work", async () => {
    expect(await setUp("still readable").open(RUN, "new")).toEqual({
      ok: false,
      detail: "still readable",
    });
  });

  test("does not throw when the preparation throws", async () => {
    expect(await setUp(new Error("disk full")).open(RUN, "new")).toEqual({
      ok: false,
      detail: "Error: disk full",
    });
  });
});
