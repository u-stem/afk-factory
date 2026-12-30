import { describe, expect, test } from "bun:test";

import { createOpenConfinement } from "@/server/application/open-confinement";

const RUN = {
  id: "run-2",
  repository: "acme/web",
  originRunId: null,
  continuesRunId: null,
};

function setUp(problem?: string | Error) {
  const checks: unknown[][] = [];
  const open = createOpenConfinement({
    confinement: {
      check: async (...given) => {
        checks.push(given);
        if (problem instanceof Error) throw problem;
        return problem;
      },
    },
    folders: { create: async (id) => `/runs/${id}` },
    clonePath: (repository) => `/repos/${repository}.git`,
  });
  return { open, checks };
}

describe("createOpenConfinement", () => {
  test("lets the commands use the folder of the run and the clone", async () => {
    expect(await setUp().open(RUN)).toEqual({
      ok: true,
      place: {
        kind: "confined",
        folders: ["/runs/run-2", "/repos/acme/web.git"],
      },
    });
  });

  test("adds the folder of the run that owns the worktree", async () => {
    const { open, checks } = setUp();

    await open({ ...RUN, continuesRunId: "run-1" });

    expect(checks).toEqual([
      ["/runs/run-1", ["/runs/run-1", "/runs/run-2", "/repos/acme/web.git"]],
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
