import { describe, expect, test } from "bun:test";

import { createUpdateFactorySettings } from "@/server/application/update-factory-settings";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";

function setUp(autoRun = false) {
  const saved: Partial<FactorySettings>[] = [];
  const events: string[] = [];
  const update = createUpdateFactorySettings({
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, autoRun }),
      update: (changes) => {
        events.push("saved");
        saved.push(changes);
        return { ...DEFAULT_FACTORY_SETTINGS, ...changes };
      },
    },
    onAutoRunEnabled: () => {
      events.push("enabled");
    },
  });
  return { update, saved, events };
}

describe("createUpdateFactorySettings", () => {
  test("saves the valid changes", () => {
    const { update, saved } = setUp();

    update({ autoRun: true, reviewBacklogLimit: 5 });

    expect(saved).toEqual([{ autoRun: true, reviewBacklogLimit: 5 }]);
  });

  test("returns the saved settings", () => {
    const { update } = setUp();

    expect(update({ autoRun: true })).toEqual({
      ok: true,
      value: { ...DEFAULT_FACTORY_SETTINGS, autoRun: true },
    });
  });

  test("returns the reasons for invalid changes", () => {
    const { update } = setUp();

    expect(update({ autoRun: true, reviewBacklogLimit: 0 })).toEqual({
      ok: false,
      errors: [
        {
          field: "reviewBacklogLimit",
          code: "out_of_range",
          min: 1,
          max: 20,
          integer: true,
        },
      ],
    });
  });

  test("saves nothing when a change is invalid", () => {
    const { update, saved } = setUp();

    update({ autoRun: true, reviewBacklogLimit: 0 });

    expect(saved).toEqual([]);
  });

  test("reports auto run enabled after saving it", () => {
    const { update, events } = setUp(false);

    update({ autoRun: true });

    expect(events).toEqual(["saved", "enabled"]);
  });

  test.each([
    ["auto run was already on", true, { autoRun: true }],
    ["auto run is turned off", false, { autoRun: false }],
    ["auto run was on and is turned off", true, { autoRun: false }],
    ["only other settings change", false, { reviewBacklogLimit: 5 }],
    ["the change is invalid", false, { autoRun: true, reviewBacklogLimit: 0 }],
  ])("does not report auto run enabled (%s)", (_case, autoRun, input) => {
    const { update, events } = setUp(autoRun);

    update(input);

    expect(events).not.toContain("enabled");
  });
});
