import { describe, expect, test } from "bun:test";

import { createGetDataLocation } from "@/server/application/get-data-location";
import type { DataLocation } from "@/server/application/ports/data-location";

const LOCATION: DataLocation = {
  database: { path: "/data/afktory.db", bytes: 2_200_000 },
  workspace: { path: "/data" },
  freeBytes: 418_000_000_000,
};

function locationWith(lastBytes: number | null) {
  return createGetDataLocation({
    source: { read: () => Promise.resolve(LOCATION) },
    store: { read: () => Promise.resolve(lastBytes) },
    cleanups: { listCanceledAt: () => [new Date(1000), new Date(2000)] },
  })();
}

describe("createGetDataLocation", () => {
  test("returns what the source read, with the last measured size of the folder and the kept work", async () => {
    expect(await locationWith(4_400_000_000)).toEqual({
      ...LOCATION,
      workspace: { path: "/data", lastBytes: 4_400_000_000 },
      canceledWorkAt: [new Date(1000), new Date(2000)],
    });
  });

  test("has no size of the folder before the first measurement", async () => {
    expect((await locationWith(null)).workspace.lastBytes).toBeNull();
  });
});
