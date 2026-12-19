import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import {
  cancelledView,
  reservedView,
} from "@/client/features/factory/lib/update-optimistic";

const AVAILABLE: Factory["update"] = {
  kind: "available",
  tag: "v0.22.0",
  blocker: null,
};

function failed(retry: { tag: string } | null): Factory["update"] {
  return {
    kind: "failed",
    outcome: "refused",
    from: null,
    to: null,
    message: null,
    retry,
  };
}

describe("reservedView", () => {
  test("waits for the work when a run is in progress", () => {
    expect(reservedView(AVAILABLE, true)).toEqual({
      kind: "waiting",
      tag: "v0.22.0",
    });
  });

  test("shows the update in progress at once when no run is in progress", () => {
    expect(reservedView(AVAILABLE, false)).toEqual({
      kind: "updating",
      tag: "v0.22.0",
    });
  });

  test("starts again after a failure that can be tried again", () => {
    expect(reservedView(failed({ tag: "v0.22.1" }), false)).toEqual({
      kind: "updating",
      tag: "v0.22.1",
    });
  });

  test.each<[string, Factory["update"]]>([
    [
      "a release that is blocked",
      { kind: "available", tag: "v0.22.0", blocker: "dirty" },
    ],
    ["a failure that cannot be tried again", failed(null)],
    ["a current checkout", { kind: "current" }],
    ["a reservation", { kind: "waiting", tag: "v0.22.0" }],
  ])("is nothing for %s", (_name, update) => {
    expect(reservedView(update, true)).toBeNull();
  });
});

describe("cancelledView", () => {
  test("goes back to the release that can be installed", () => {
    expect(cancelledView({ kind: "waiting", tag: "v0.22.0" })).toEqual(
      AVAILABLE,
    );
  });

  test("is nothing without a reservation", () => {
    expect(cancelledView({ kind: "updating", tag: "v0.22.0" })).toBeNull();
  });
});
