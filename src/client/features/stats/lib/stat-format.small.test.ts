import { describe, expect, test } from "bun:test";

import {
  amountShareText,
  averageText,
  durationParts,
  durationText,
  NO_VALUE,
  ratioBar,
  ratioParts,
  ratioRowText,
  ratioShortText,
  ratioTile,
  recordedCountValue,
  shortUsdText,
  usdText,
  valueText,
} from "@/client/features/stats/lib/stat-format";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("ratioTile", () => {
  test("shows a dash and no detail when nothing was counted", () => {
    expect(ratioTile({ numerator: 0, denominator: 0 }, "PR")).toEqual({
      value: NO_VALUE,
      detail: undefined,
    });
  });

  test.each([
    ["one", { numerator: 1, denominator: 1 }, "1", " / 1"],
    ["a few", { numerator: 2, denominator: 3 }, "2", " / 3"],
    ["just under the threshold", { numerator: 0, denominator: 4 }, "0", " / 4"],
  ])(
    "shows the count with the base as a small unit for a small base (%s)",
    (_case, ratio, amount, base) => {
      expect(ratioTile(ratio, "PR").value).toEqual([
        { text: amount, kind: "amount" },
        { text: base, kind: "unit" },
      ]);
    },
  );

  test("names only what was counted under a small base", () => {
    expect(ratioTile({ numerator: 2, denominator: 3 }, "実行").detail).toBe(
      "実行",
    );
  });

  test("shows a percentage from five on", () => {
    expect(ratioTile({ numerator: 8, denominator: 12 }, "PR").value).toEqual([
      { text: "67", kind: "amount" },
      { text: "%", kind: "unit" },
    ]);
  });

  test("names what was counted with the count under a percentage", () => {
    expect(ratioTile({ numerator: 8, denominator: 12 }, "PR").detail).toBe(
      "PR 8\u00a0/\u00a012",
    );
  });

  test.each([
    ["almost all", { numerator: 199, denominator: 200 }, "99"],
    ["almost none", { numerator: 1, denominator: 200 }, "1"],
    ["none", { numerator: 0, denominator: 8 }, "0"],
    ["all", { numerator: 8, denominator: 8 }, "100"],
  ])(
    "never rounds a partial count to 0 or 100 (%s)",
    (_case, ratio, amount) => {
      expect(ratioTile(ratio, "PR").value[0]?.text).toBe(amount);
    },
  );

  test("starts the percentage at the threshold", () => {
    expect(ratioTile({ numerator: 1, denominator: 5 }, "実行").detail).toBe(
      "実行 1\u00a0/\u00a05",
    );
  });
});

describe("ratioRowText", () => {
  test.each([
    ["nothing counted", { numerator: 0, denominator: 0 }, "—"],
    ["a small base", { numerator: 2, denominator: 3 }, "2 / 3"],
    ["a large base", { numerator: 8, denominator: 12 }, "67%（8 / 12）"],
  ])("writes the ratio (%s)", (_case, ratio, text) => {
    expect(ratioRowText(ratio)).toBe(text);
  });
});

describe("ratioRowText for edges", () => {
  test.each([
    ["almost all", { numerator: 199, denominator: 200 }, "99%（199 / 200）"],
    ["almost none", { numerator: 1, denominator: 200 }, "1%（1 / 200）"],
  ])(
    "clamps the percentage the same way as the tile (%s)",
    (_case, ratio, text) => {
      expect(ratioRowText(ratio)).toBe(text);
    },
  );
});

describe("ratioShortText", () => {
  test.each([
    ["nothing counted", { numerator: 0, denominator: 0 }, "—"],
    ["a small base", { numerator: 2, denominator: 3 }, "2 / 3"],
    ["a large base", { numerator: 8, denominator: 12 }, "67%"],
    ["almost none", { numerator: 1, denominator: 200 }, "1%"],
  ])(
    "leaves out the counts that the percentage stands for (%s)",
    (_case, ratio, text) => {
      expect(ratioShortText(ratio)).toBe(text);
    },
  );
});

describe("ratioParts", () => {
  test.each([
    ["nothing counted", { numerator: 0, denominator: 0 }, "—", undefined],
    ["a small base", { numerator: 2, denominator: 3 }, "2 / 3", undefined],
    ["a large base", { numerator: 8, denominator: 12 }, "67%", "8 / 12"],
  ])(
    "tells the counts apart from the percentage (%s)",
    (_case, ratio, text, counts) => {
      expect(ratioParts(ratio)).toEqual({ text, counts });
    },
  );
});

describe("amountShareText", () => {
  test.each([
    ["a part", 1330.9, 2273.19, "59%"],
    ["all of it", 12, 12, "100%"],
    ["almost all", 1999, 2000, "99%"],
    ["almost nothing", 0.19, 2165, "<1%"],
    ["nothing", 0, 2165, "0%"],
  ])("writes the share of %s", (_case, part, total, text) => {
    expect(amountShareText(part, total)).toBe(text);
  });

  test("has no share of nothing", () => {
    expect(amountShareText(0, 0)).toBeUndefined();
  });
});

describe("ratioBar", () => {
  test("draws the share behind a percentage", () => {
    expect(ratioBar({ numerator: 3, denominator: 12 })).toEqual({
      percent: 25,
    });
  });

  test.each([
    ["nothing counted", { numerator: 0, denominator: 0 }],
    ["a small base", { numerator: 1, denominator: 1 }],
  ])("draws nothing that would look surer than it is (%s)", (_case, ratio) => {
    expect(ratioBar(ratio)).toBeUndefined();
  });
});

describe("durationText", () => {
  test.each([
    ["not given", null, "—"],
    ["under a minute", 20_000, "1分未満"],
    ["a negative span from clock drift", -5_000, "1分未満"],
    ["minutes", 42 * MINUTE, "42分"],
    ["minutes rounded to the nearest", 42 * MINUTE + 40_000, "43分"],
    ["an exact hour", HOUR, "1時間"],
    ["a minute short of an hour rounds up", 59.6 * MINUTE, "1時間"],
    ["hours and minutes", 5 * HOUR + 5 * MINUTE, "5時間5分"],
    ["an exact day", DAY, "1日"],
    ["days and hours", 2 * DAY + 3 * HOUR + 40 * MINUTE, "2日3時間"],
  ])("writes %s", (_case, ms, text) => {
    expect(durationText(ms)).toBe(text);
  });
});

describe("durationParts", () => {
  test("separates amounts from units", () => {
    expect(durationParts(2 * DAY + 3 * HOUR)).toEqual([
      { text: "2", kind: "amount" },
      { text: "日", kind: "unit" },
      { text: "3", kind: "amount" },
      { text: "時間", kind: "unit" },
    ]);
  });

  test("shows less than one with a minute unit under a minute", () => {
    expect(durationParts(20_000)).toEqual([
      { text: "<1", kind: "amount" },
      { text: "分", kind: "unit" },
    ]);
  });

  test("shows a single dash when the number is not given", () => {
    expect(durationParts(null)).toEqual(NO_VALUE);
  });
});

describe("usdText", () => {
  test.each([
    ["not given", null, "—"],
    ["a cost", 2.314, "$2.31"],
  ])("writes %s", (_case, usd, text) => {
    expect(usdText(usd)).toBe(text);
  });
});

describe("shortUsdText", () => {
  test.each([
    ["a small cost", 6.214, "$6.21"],
    ["the last cost with cents", 99.99, "$99.99"],
    ["a cost that rounds to a hundred", 99.996, "$100"],
    ["hundreds", 774.6, "$775"],
    ["thousands", 2272.51, "$2,273"],
  ])("drops the cents from a hundred dollars on (%s)", (_case, usd, text) => {
    expect(shortUsdText(usd)).toBe(text);
  });
});

describe("averageText", () => {
  test.each([
    ["not given", null, "—"],
    ["an average", 0.5, "0.5"],
    ["a whole average", 2, "2.0"],
  ])("writes %s", (_case, average, text) => {
    expect(averageText(average)).toBe(text);
  });
});

describe("valueText", () => {
  test("joins the amount and the unit without a space of its own", () => {
    expect(
      valueText([
        { text: "3", kind: "amount" },
        { text: " / 4", kind: "unit" },
      ]),
    ).toBe("3 / 4");
  });

  test("joins the parts of a duration", () => {
    expect(valueText(durationParts(90 * MINUTE))).toBe("1時間30分");
  });

  test("keeps the dash of a number that cannot be given", () => {
    expect(valueText(NO_VALUE)).toBe("—");
  });
});

describe("recordedCountValue", () => {
  const since = "2026-12-10T03:00:00.000Z";

  test("separates the count from a unit that says it is a lower bound", () => {
    expect(
      recordedCountValue({ count: 12, recording: "partial", since }),
    ).toEqual([
      { text: "12", kind: "amount" },
      { text: "件以上", kind: "unit" },
    ]);
  });

  test("shows a period without a record like a number that cannot be given", () => {
    expect(
      recordedCountValue({ count: null, recording: "none", since }),
    ).toEqual([{ text: "記録なし", kind: "none" }]);
  });
});
