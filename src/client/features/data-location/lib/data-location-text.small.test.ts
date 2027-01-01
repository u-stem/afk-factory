import { describe, expect, test } from "bun:test";

import type { DataLocation } from "@/client/features/data-location/api/data-location-api";
import {
  describeDataLocation,
  type WorkspaceUsage,
} from "@/client/features/data-location/lib/data-location-text";

const LOCATION: DataLocation = {
  database: { path: "/data/afktory.db", bytes: 2_200_000 },
  workspace: { path: "/data", lastBytes: null },
  freeBytes: 418_000_000_000,
  canceledWorkAt: [],
};

const MEASURED: WorkspaceUsage = { kind: "measured", bytes: 4_400_000_000 };
const MEASURING: WorkspaceUsage = { kind: "measuring" };

describe("describeDataLocation", () => {
  test("writes the size of the database", () => {
    expect(describeDataLocation(LOCATION, MEASURED).database.amount).toBe(
      "2.2 MB",
    );
  });

  test("keeps the path of the database", () => {
    expect(describeDataLocation(LOCATION, MEASURED).database.path).toBe(
      "/data/afktory.db",
    );
  });

  test("writes 不明 when the size of the database is not known", () => {
    const location = {
      ...LOCATION,
      database: { ...LOCATION.database, bytes: null },
    };

    expect(describeDataLocation(location, MEASURED).database.amount).toBe(
      "不明",
    );
  });

  test("writes メモリ for a database in memory", () => {
    const location = { ...LOCATION, database: { path: null, bytes: null } };

    expect(describeDataLocation(location, MEASURED).database.amount).toBe(
      "メモリ",
    );
  });

  test("keeps no path for a database in memory", () => {
    const location = { ...LOCATION, database: { path: null, bytes: null } };

    expect(describeDataLocation(location, MEASURED).database.path).toBeNull();
  });

  test("keeps the path of the workspace", () => {
    expect(describeDataLocation(LOCATION, MEASURED).workspace.path).toBe(
      "/data",
    );
  });

  test("writes the size of the workspace", () => {
    expect(describeDataLocation(LOCATION, MEASURED).workspace.amount).toBe(
      "4.4 GB",
    );
  });

  test("writes 計測中 while the workspace is measured for the first time", () => {
    expect(describeDataLocation(LOCATION, MEASURING).workspace.amount).toBe(
      "計測中",
    );
  });

  describe("when the workspace was measured before", () => {
    const MEASURED_BEFORE: DataLocation = {
      ...LOCATION,
      workspace: { path: "/data", lastBytes: 3_300_000_000 },
    };

    test("writes the last size while it is measured again", () => {
      expect(
        describeDataLocation(MEASURED_BEFORE, MEASURING).workspace.amount,
      ).toBe("3.3 GB");
    });

    test("writes the new size once it is measured", () => {
      expect(
        describeDataLocation(MEASURED_BEFORE, MEASURED).workspace.amount,
      ).toBe("4.4 GB");
    });

    test("keeps the last size when it could not be measured again", () => {
      const usage: WorkspaceUsage = { kind: "measured", bytes: null };

      expect(
        describeDataLocation(MEASURED_BEFORE, usage).workspace.amount,
      ).toBe("3.3 GB");
    });
  });

  test("writes 不明 when the workspace could not be measured", () => {
    const usage: WorkspaceUsage = { kind: "measured", bytes: null };

    expect(describeDataLocation(LOCATION, usage).workspace.amount).toBe("不明");
  });

  test("writes the free bytes", () => {
    expect(describeDataLocation(LOCATION, MEASURED).free).toBe("418 GB");
  });

  test("writes 不明 when the free bytes are not known", () => {
    const location = { ...LOCATION, freeBytes: null };

    expect(describeDataLocation(location, MEASURED).free).toBe("不明");
  });

  test("keeps the values that are known when one is not", () => {
    const usage: WorkspaceUsage = { kind: "measured", bytes: null };

    expect(describeDataLocation(LOCATION, usage).database.amount).toBe(
      "2.2 MB",
    );
  });
});
