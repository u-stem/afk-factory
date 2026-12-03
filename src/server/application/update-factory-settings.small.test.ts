import { describe, expect, test } from "bun:test";

import { createUpdateFactorySettings } from "@/server/application/update-factory-settings";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";

function setUp() {
  const saved: Partial<FactorySettings>[] = [];
  const update = createUpdateFactorySettings({
    settings: {
      update: (changes) => {
        saved.push(changes);
        return { ...DEFAULT_FACTORY_SETTINGS, ...changes };
      },
    },
  });
  return { update, saved };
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
});
