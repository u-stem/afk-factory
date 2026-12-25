import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import type { UpdateOutage } from "@/client/features/factory/lib/update-outage";
import {
  autoUpdateIntervalUnavailableReason,
  autoUpdateUnavailableReason,
  describeUpdate,
  OUTAGE_LOST_TEXT,
  updateTagOf,
  updatingText,
} from "@/client/features/factory/lib/update-text";

const FROM = { tag: "v0.21.1", commit: "ab".repeat(20) };
const TO = { tag: "v0.22.0", commit: "cd".repeat(20) };

// 東京の 2026-12-25 12:00。
const NOW = new Date("2026-12-25T03:00:00.000Z");

function display(
  update: Factory["update"],
  options: {
    running?: boolean;
    outage?: UpdateOutage;
    autoUpdate?: boolean;
  } = {},
) {
  return describeUpdate(update, {
    running: options.running ?? false,
    outage: options.outage ?? "none",
    autoUpdate: options.autoUpdate ?? false,
    now: NOW,
    timeZone: "Asia/Tokyo",
  });
}

function textOf(
  update: Factory["update"],
  running = false,
  autoUpdate = false,
): string {
  return display(update, { running, autoUpdate })
    .parts.map((part) => (part.code ? `\`${part.text}\`` : part.text))
    .join("");
}

const AUTOMATIC: Extract<Factory["update"], { kind: "available" }> = {
  kind: "available",
  tag: "v0.22.0",
  blocker: null,
  automatic: true,
};

function failed(
  overrides: Partial<Extract<Factory["update"], { kind: "failed" }>>,
): Factory["update"] {
  return {
    kind: "failed",
    outcome: "rolled-back",
    from: FROM,
    to: TO,
    message: "更新に失敗しました: 新しいサーバーが答えませんでした。",
    retry: { tag: "v0.22.0" },
    ...overrides,
  };
}

describe("the sentence of the state", () => {
  test.each<[string, Factory["update"], string]>([
    ["checking", { kind: "checking" }, "新しい版を確認しています"],
    ["current", { kind: "current" }, "最新です"],
    [
      "a release blocked by changes",
      { kind: "available", tag: "v0.22.0", blocker: "dirty" },
      "v0.22.0 があります。チェックアウトにコミットしていない変更があるため、更新できません。",
    ],
    [
      "a release blocked by commits of the checkout",
      { kind: "available", tag: "v0.22.0", blocker: "diverged" },
      "v0.22.0 があります。チェックアウトに独自のコミットがあるため、更新できません。",
    ],
    [
      "a checkout that waits for a restart",
      { kind: "restart-needed", tag: "v0.22.0", commit: "ab".repeat(20) },
      "チェックアウトは v0.22.0 です。`afkctl service restart` で切り替わります。",
    ],
    [
      "a checkout without a tag that waits for a restart",
      { kind: "restart-needed", tag: null, commit: "ab".repeat(20) },
      "チェックアウトは abababa です。`afkctl service restart` で切り替わります。",
    ],
    [
      "unknown",
      { kind: "unknown" },
      "新しい版を確認できませんでした。ネットワークと gh のログインを確かめてください。",
    ],
    [
      "not-service",
      { kind: "not-service" },
      "サービスとして動かしていないため、ここからは更新を確かめられません。",
    ],
    [
      "a release that can be installed",
      { kind: "available", tag: "v0.22.0", blocker: null },
      "v0.22.0 があります。",
    ],
    [
      "a reserved update",
      { kind: "waiting", tag: "v0.22.0" },
      "進行中の作業が終わるのを待っています。新しい作業は始めません。",
    ],
    [
      "an update in progress",
      { kind: "updating", tag: "v0.22.0" },
      "v0.22.0 に更新しています。その間、サーバーは止まります。",
    ],
    [
      "an update in progress to a version that is not known",
      { kind: "updating", tag: null },
      "更新しています。その間、サーバーは止まります。",
    ],
    [
      "an update that was rolled back",
      failed({}),
      "v0.22.0 に更新できませんでした。v0.21.1 に戻しました。",
    ],
    [
      "an update that was rolled back without a tag",
      failed({
        from: { tag: null, commit: "ab".repeat(20) },
        to: { tag: null, commit: "cd".repeat(20) },
      }),
      "cdcdcdc に更新できませんでした。abababa に戻しました。",
    ],
    [
      "an update that was rolled back without versions",
      failed({ from: null, to: null }),
      "更新できませんでした。元の版に戻しました。",
    ],
    [
      "an update that was refused",
      failed({ outcome: "refused", from: null, to: null }),
      "更新できませんでした。",
    ],
    [
      "an update that stopped in the middle",
      failed({ outcome: "unconfirmed" }),
      "更新が途中で止まりました。`afkctl service status` で確かめてください。",
    ],
  ])("says %s", (_name, update, sentence) => {
    expect(textOf(update)).toBe(sentence);
  });

  test("adds that the update waits for the work when a run is in progress", () => {
    expect(
      textOf({ kind: "available", tag: "v0.22.0", blocker: null }, true),
    ).toBe("v0.22.0 があります。進行中の作業が終わってから更新します。");
  });

  test("says that it updates between the works when the automatic update is on", () => {
    expect(textOf(AUTOMATIC, false, true)).toBe(
      "v0.22.0 があります。作業の合間に更新します。",
    );
  });

  test("says the same when a run is in progress and the automatic update is on", () => {
    expect(textOf(AUTOMATIC, true, true)).toBe(
      "v0.22.0 があります。作業の合間に更新します。",
    );
  });

  test.each<[string, string, string]>([
    [
      "today",
      "2026-12-25T06:20:00.000Z",
      "v0.22.0 があります。15:20 以降に、作業の合間に更新します。",
    ],
    [
      "tomorrow",
      "2026-12-25T16:20:00.000Z",
      "v0.22.0 があります。12月26日 1:20 以降に、作業の合間に更新します。",
    ],
    [
      "just now",
      NOW.toISOString(),
      "v0.22.0 があります。作業の合間に更新します。",
    ],
    [
      "in the past",
      "2026-12-25T02:59:00.000Z",
      "v0.22.0 があります。作業の合間に更新します。",
    ],
  ])(
    "says from when it updates while the interval is not over: %s",
    (_name, automaticNotBefore, sentence) => {
      expect(textOf({ ...AUTOMATIC, automaticNotBefore }, true, true)).toBe(
        sentence,
      );
    },
  );

  test("keeps the button to update at once while the interval is not over", () => {
    expect(
      display(
        { ...AUTOMATIC, automaticNotBefore: "2026-12-25T06:20:00.000Z" },
        { autoUpdate: true },
      ).action,
    ).toBe("start");
  });

  test.each<[string, boolean, boolean]>([
    ["the switch is off", true, false],
    ["the server will not start the release by itself", false, true],
  ])("says no time when %s", (_name, automatic, autoUpdate) => {
    expect(
      textOf(
        {
          ...AUTOMATIC,
          automatic,
          automaticNotBefore: "2026-12-25T06:20:00.000Z",
        },
        false,
        autoUpdate,
      ),
    ).toBe("v0.22.0 があります。");
  });

  test("says nothing about the gap when the server will not start the release by itself", () => {
    expect(textOf({ ...AUTOMATIC, automatic: false }, false, true)).toBe(
      "v0.22.0 があります。",
    );
  });

  test("adds the wait for the work when the server will not start the release by itself", () => {
    expect(textOf({ ...AUTOMATIC, automatic: false }, true, true)).toBe(
      "v0.22.0 があります。進行中の作業が終わってから更新します。",
    );
  });

  test("says nothing about the gap for a server that does not tell whether it will start", () => {
    expect(
      textOf({ kind: "available", tag: "v0.22.0", blocker: null }, false, true),
    ).toBe("v0.22.0 があります。");
  });

  test("says nothing about the gap when the switch is off, even if the server would start", () => {
    expect(textOf(AUTOMATIC, false, false)).toBe("v0.22.0 があります。");
  });

  test("keeps the button to update at once when the automatic update is on", () => {
    expect(display(AUTOMATIC, { autoUpdate: true }).action).toBe("start");
  });

  test("says nothing about the automatic update for a release that is blocked", () => {
    expect(
      textOf(
        { kind: "available", tag: "v0.22.0", blocker: "dirty" },
        false,
        true,
      ),
    ).not.toContain("合間");
  });

  test("says nothing about the work for a release that is blocked, even when a run is in progress", () => {
    expect(
      textOf({ kind: "available", tag: "v0.22.0", blocker: "dirty" }, true),
    ).not.toContain("進行中");
  });
});

describe("the reason under the sentence", () => {
  test("is the reason of an update that was rolled back", () => {
    expect(display(failed({})).reason).toBe(
      "更新に失敗しました: 新しいサーバーが答えませんでした。",
    );
  });

  test("is the reason of an update that was refused", () => {
    expect(
      display(failed({ outcome: "refused", message: "実行が進行中です。" }))
        .reason,
    ).toBe("実行が進行中です。");
  });

  test("is not given for an update that was refused for a reason that is not known", () => {
    expect(
      display(failed({ outcome: "refused", message: null })).reason,
    ).toBeNull();
  });

  test("is not given for an update that was rolled back without a reason", () => {
    expect(display(failed({ message: null })).reason).toBeNull();
  });

  test("is not given for an update that stopped in the middle", () => {
    expect(display(failed({ outcome: "unconfirmed" })).reason).toBeNull();
  });

  test("is not given for a state that is not a failure", () => {
    expect(display({ kind: "current" }).reason).toBeNull();
  });
});

describe("the next release under a failure", () => {
  const NEXT = { tag: "v0.23.0", notBefore: "2026-12-25T06:20:00.000Z" };

  test.each(["rolled-back", "refused", "unconfirmed"] as const)(
    "says from when it updates, and keeps the button (%s)",
    (outcome) => {
      const shown = display(failed({ outcome, automaticNext: NEXT }), {
        autoUpdate: true,
      });

      expect([shown.next, shown.action]).toEqual([
        "v0.23.0 があります。15:20 以降に、作業の合間に更新します。",
        "start",
      ]);
    },
  );

  test.each<[string, Factory["update"], boolean]>([
    ["the switch is off", failed({ automaticNext: NEXT }), false],
    ["no release waits", failed({}), true],
    [
      "the time has passed",
      failed({ automaticNext: { ...NEXT, notBefore: NOW.toISOString() } }),
      true,
    ],
  ])("is not given when %s", (_name, update, autoUpdate) => {
    expect(display(update, { autoUpdate }).next).toBeNull();
  });
});

describe("the action under the sentence", () => {
  test.each<[string, Factory["update"], "start" | "cancel" | null]>([
    [
      "a release that can be installed",
      { kind: "available", tag: "v0.22.0", blocker: null },
      "start",
    ],
    [
      "a release that is blocked",
      { kind: "available", tag: "v0.22.0", blocker: "dirty" },
      null,
    ],
    ["a reserved update", { kind: "waiting", tag: "v0.22.0" }, "cancel"],
    ["an update in progress", { kind: "updating", tag: "v0.22.0" }, null],
    ["a rolled back update", failed({}), "start"],
    [
      "a rolled back update that cannot be tried again",
      failed({ retry: null }),
      null,
    ],
    [
      "an update that stopped in the middle",
      failed({ outcome: "unconfirmed" }),
      "start",
    ],
    ["a current checkout", { kind: "current" }, null],
    ["a state that is not known", { kind: "unknown" }, null],
  ])("for %s is %p", (_name, update, action) => {
    expect(display(update).action).toBe(action);
  });
});

describe("the room for the action", () => {
  test.each<[string, Factory["update"], boolean]>([
    [
      "a release that can be installed",
      { kind: "available", tag: "v0.22.0", blocker: null },
      true,
    ],
    ["a reserved update", { kind: "waiting", tag: "v0.22.0" }, true],
    ["an update in progress", { kind: "updating", tag: "v0.22.0" }, true],
    ["a failure", failed({ outcome: "unconfirmed", retry: null }), true],
    ["a current checkout", { kind: "current" }, false],
    [
      "a release that is blocked",
      { kind: "available", tag: "v0.22.0", blocker: "dirty" },
      false,
    ],
    ["checking", { kind: "checking" }, false],
  ])("is kept or not for %s", (_name, update, slot) => {
    expect(display(update).slot).toBe(slot);
  });
});

describe("while the server does not answer", () => {
  test("says that the update is in progress, with the version", () => {
    expect(
      display({ kind: "updating", tag: "v0.22.0" }, { outage: "restarting" })
        .parts[0]?.text,
    ).toBe("v0.22.0 に更新しています。その間、サーバーは止まります。");
  });

  test("says that the update is in progress for a reserved update too", () => {
    expect(
      display({ kind: "waiting", tag: "v0.22.0" }, { outage: "restarting" })
        .parts[0]?.text,
    ).toBe("v0.22.0 に更新しています。その間、サーバーは止まります。");
  });

  test("has no action, and keeps the room, while the update is in progress", () => {
    const shown = display(
      { kind: "waiting", tag: "v0.22.0" },
      { outage: "restarting" },
    );

    expect([shown.action, shown.slot]).toEqual([null, true]);
  });

  test("says that the server does not answer, after the limit", () => {
    expect(
      display({ kind: "updating", tag: "v0.22.0" }, { outage: "lost" })
        .parts.map((part) => part.text)
        .join(""),
    ).toBe(OUTAGE_LOST_TEXT);
  });

  test("puts the command in the code face, after the limit", () => {
    expect(
      display({ kind: "updating", tag: "v0.22.0" }, { outage: "lost" })
        .parts.filter((part) => part.code)
        .map((part) => part.text),
    ).toEqual(["afkctl service status"]);
  });

  test("has no action, and keeps the room, after the limit", () => {
    const shown = display(
      { kind: "updating", tag: "v0.22.0" },
      { outage: "lost" },
    );

    expect([shown.action, shown.slot]).toEqual([null, true]);
  });
});

describe("the code face", () => {
  test("puts only the command in the code face for a checkout that waits for a restart", () => {
    expect(
      display({ kind: "restart-needed", tag: null, commit: "ab".repeat(20) })
        .parts.filter((part) => part.code)
        .map((part) => part.text),
    ).toEqual(["afkctl service restart"]);
  });

  test("puts only the command in the code face for an update that stopped", () => {
    expect(
      display(failed({ outcome: "unconfirmed" }))
        .parts.filter((part) => part.code)
        .map((part) => part.text),
    ).toEqual(["afkctl service status"]);
  });
});

describe("updatingText", () => {
  test("names the version", () => {
    expect(updatingText("v0.22.0")).toBe(
      "v0.22.0 に更新しています。その間、サーバーは止まります。",
    );
  });
});

describe("updateTagOf", () => {
  test.each<[string, Factory["update"], string | null]>([
    ["a reserved update", { kind: "waiting", tag: "v0.22.0" }, "v0.22.0"],
    ["an update in progress", { kind: "updating", tag: null }, null],
    ["a current checkout", { kind: "current" }, null],
  ])("for %s is %p", (_name, update, tag) => {
    expect(updateTagOf(update)).toBe(tag);
  });
});

describe("autoUpdateIntervalUnavailableReason", () => {
  const AVAILABLE_NOW: Factory["update"] = {
    kind: "available",
    tag: "v0.22.0",
    blocker: null,
  };

  test("lets the interval be chosen while the automatic update is on", () => {
    expect(
      autoUpdateIntervalUnavailableReason(AVAILABLE_NOW, true),
    ).toBeUndefined();
  });

  test("says how to make it choosable while the automatic update is off", () => {
    expect(autoUpdateIntervalUnavailableReason(AVAILABLE_NOW, false)).toBe(
      "「自動で更新する」を入れると選べます。",
    );
  });

  test.each([true, false])(
    "says that the server is not the service first (automatic update %p)",
    (autoUpdate) => {
      expect(
        autoUpdateIntervalUnavailableReason(
          { kind: "not-service" },
          autoUpdate,
        ),
      ).toBe("サービスとして動かしていないため、更新を始められません。");
    },
  );
});

describe("autoUpdateUnavailableReason", () => {
  test("says why the switch cannot be pressed when the server does not run as the service", () => {
    expect(autoUpdateUnavailableReason({ kind: "not-service" })).toBe(
      "サービスとして動かしていないため、更新を始められません。",
    );
  });

  test.each<[string, Factory["update"]]>([
    ["checking", { kind: "checking" }],
    ["current", { kind: "current" }],
    ["unknown", { kind: "unknown" }],
    ["available", { kind: "available", tag: "v0.22.0", blocker: null }],
  ])("lets the switch be pressed for %s", (_name, update) => {
    expect(autoUpdateUnavailableReason(update)).toBeUndefined();
  });
});
