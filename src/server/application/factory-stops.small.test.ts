import { describe, expect, test } from "bun:test";

import {
  type FactoryStop,
  factoryStopsOf,
  gateStopOf,
  usageStopOf,
} from "@/server/application/factory-stops";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";

const NOW = new Date("2026-12-10T09:00:00.000Z");
const LATER = new Date("2026-12-10T12:00:00.000Z");

type Facts = {
  readonly autoRun?: boolean;
  readonly humanWork?: boolean;
  readonly held?: boolean;
  readonly updatePending?: boolean;
  /** 枠を使っている実行の数。同時に進める数は2である。 */
  readonly occupied?: number;
  readonly usage?: "limited" | "high";
};

function stopsOf(facts: Facts): readonly FactoryStop[] {
  return factoryStopsOf(
    {
      hold: { active: () => facts.held ?? false },
      update: { canReserveAutomatic: () => facts.updatePending ?? false },
      status: {
        lastRateLimit: () =>
          facts.usage === undefined
            ? null
            : {
                recordedAt: NOW,
                info: {
                  status:
                    facts.usage === "limited" ? "rejected" : "allowed_warning",
                  resetsAt: LATER,
                  limitType: "seven_day",
                  observedAt: NOW,
                  windows: [
                    { key: "seven_day", utilization: 0.99, resetsAt: LATER },
                  ],
                },
              },
      },
      clock: { now: () => NOW },
      runs: { listRunning: () => [], findById: () => undefined },
      control: {
        activeRunIds: () =>
          Array.from({ length: facts.occupied ?? 0 }, (_, i) => `run-${i}`),
      },
    },
    {
      humanWork: facts.humanWork ?? false,
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        autoRun: facts.autoRun ?? true,
        parallelRuns: 2,
      },
      paused: [],
    },
  );
}

describe("factoryStopsOf", () => {
  test.each<[string, Facts, readonly FactoryStop[]]>([
    ["nothing", {}, []],
    ["a free slot next to a run", { occupied: 1 }, []],
    ["all slots taken", { occupied: 2 }, ["busy"]],
    ["the hold", { held: true }, ["held"]],
    [
      "an update that can be reserved",
      { updatePending: true },
      ["update_pending"],
    ],
    ["the auto run being off", { autoRun: false }, ["auto_run_off"]],
    ["the usage limit", { usage: "limited" }, ["usage_limited"]],
    ["a high usage", { usage: "high" }, ["usage_threshold"]],
  ])("tells %s", (_case, facts, expected) => {
    expect(stopsOf(facts)).toEqual(expected);
  });

  test("tells every reason, in the order to say them", () => {
    expect(
      stopsOf({
        usage: "limited",
        held: true,
        autoRun: false,
        updatePending: true,
        occupied: 2,
      }),
    ).toEqual([
      "usage_limited",
      "held",
      "auto_run_off",
      "update_pending",
      "busy",
    ]);
  });

  test("does not stop work of a person for the auto run and a high usage", () => {
    expect(stopsOf({ humanWork: true, autoRun: false, usage: "high" })).toEqual(
      [],
    );
  });

  test("stops work of a person for the other reasons", () => {
    expect(
      stopsOf({
        humanWork: true,
        usage: "limited",
        held: true,
        updatePending: true,
        occupied: 2,
      }),
    ).toEqual(["usage_limited", "held", "update_pending", "busy"]);
  });
});

describe("gateStopOf and usageStopOf", () => {
  test.each<
    [
      readonly FactoryStop[],
      ReturnType<typeof gateStopOf>,
      ReturnType<typeof usageStopOf>,
    ]
  >([
    [[], undefined, undefined],
    [["usage_limited"], undefined, "usage_limited"],
    [
      ["usage_threshold", "auto_run_off", "busy"],
      "auto_run_off",
      "usage_threshold",
    ],
    [["update_pending", "busy"], "update_pending", undefined],
    [["held"], "held", undefined],
  ])("split %p into %p and %p", (stops, gate, usage) => {
    expect([gateStopOf(stops), usageStopOf(stops)]).toEqual([gate, usage]);
  });
});
