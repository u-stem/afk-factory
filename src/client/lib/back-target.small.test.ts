import { describe, expect, test } from "bun:test";

import {
  consumeUnlinkMark,
  type HistoryEntry,
  linkPreviousScreen,
  type PreviousScreen,
  recordNavigationStart,
  resolveBackTarget,
  retitleScreens,
  screenKey,
  type ScreenLink,
} from "@/client/lib/back-target";

const LIST: HistoryEntry = { key: "list", index: 0, href: "/" };
const DETAIL: HistoryEntry = { key: "detail", index: 1, href: "/items/a" };
const SETTINGS: PreviousScreen = {
  title: "設定",
  href: "/settings",
  steps: 1,
};
const WORK_ITEMS: ScreenLink = { title: "作業項目", href: "/" };

describe("linkPreviousScreen", () => {
  test("links the next entry to the screen being left", () => {
    expect(
      linkPreviousScreen(
        LIST,
        { ...DETAIL, traversal: false },
        "作業項目",
        undefined,
        false,
      ),
    ).toEqual({
      key: "detail",
      previous: { title: "作業項目", href: "/", steps: 1 },
    });
  });

  test("keeps the screen before the page when moving to another tab of it", () => {
    const runsTab = { key: "runs", index: 2, href: "/items/a/runs" };

    const update = linkPreviousScreen(
      DETAIL,
      { ...runsTab, traversal: false },
      "注文の API",
      { title: "作業項目", href: "/", steps: 1 },
      true,
    );

    expect(update).toEqual({
      key: "runs",
      previous: { title: "作業項目", href: "/", steps: 2 },
    });
  });

  test("leaves a tab of a page opened directly unlinked", () => {
    const runsTab = { key: "runs", index: 2, href: "/items/a/runs" };

    const update = linkPreviousScreen(
      DETAIL,
      { ...runsTab, traversal: false },
      "注文の API",
      undefined,
      true,
    );

    expect(update).toEqual({ key: "runs", previous: undefined });
  });

  test("unlinks the next entry when the screen being left has no name yet", () => {
    expect(
      linkPreviousScreen(
        LIST,
        { ...DETAIL, traversal: false },
        undefined,
        undefined,
        false,
      ),
    ).toEqual({
      key: "detail",
      previous: undefined,
    });
  });

  test("carries the previous screen over to a replacing entry", () => {
    expect(
      linkPreviousScreen(
        DETAIL,
        { key: "list-again", index: 1, href: "/", traversal: false },
        "ログインを直す",
        SETTINGS,
        false,
      ),
    ).toEqual({ key: "list-again", previous: SETTINGS });
  });

  test("leaves a screen opened apart from the one being left unlinked", () => {
    const settings = {
      key: "settings",
      index: 1,
      href: "/products/a/settings",
      traversal: false,
      unlinked: true,
    };

    expect(
      linkPreviousScreen(LIST, settings, "作業項目", undefined, false),
    ).toEqual({ key: "settings", previous: undefined });
  });

  test.each<[string, HistoryEntry | undefined, HistoryEntry, boolean]>([
    ["first load", undefined, LIST, false],
    ["same entry", DETAIL, DETAIL, false],
    ["going back", DETAIL, LIST, false],
    ["jumping ahead", LIST, { key: "far", index: 2, href: "/settings" }, false],
    [
      "entry without a key",
      LIST,
      { key: undefined, index: 1, href: "/items/a#note" },
      false,
    ],
    // ページ内のリンクでブラウザが足した項目は、位置が 0 と読まれる。そこから履歴を戻ると、位置が1つ先に見える。
    [
      "moving through history from an entry the browser added",
      { key: "random", index: 0, href: "/items/a#note" },
      DETAIL,
      true,
    ],
  ])("changes nothing (%s)", (_case, from, to, traversal) => {
    expect(
      linkPreviousScreen(
        from,
        { ...to, traversal },
        "作業項目",
        SETTINGS,
        false,
      ),
    ).toBeUndefined();
  });
});

describe("consumeUnlinkMark", () => {
  const SETTINGS_PATH = "/products/a/settings";

  test.each<
    [
      string,
      string | undefined,
      string,
      { unlinked: boolean; mark: string | undefined },
    ]
  >([
    [
      "the marked path consumes the mark",
      SETTINGS_PATH,
      SETTINGS_PATH,
      { unlinked: true, mark: undefined },
    ],
    [
      "a trailing slash still matches",
      SETTINGS_PATH,
      `${SETTINGS_PATH}/`,
      { unlinked: true, mark: undefined },
    ],
    [
      "another path keeps the mark",
      SETTINGS_PATH,
      "/products/a",
      { unlinked: false, mark: SETTINGS_PATH },
    ],
    ["no mark", undefined, SETTINGS_PATH, { unlinked: false, mark: undefined }],
  ])("decides from the mark (%s)", (_case, mark, pathname, expected) => {
    expect(consumeUnlinkMark(mark, pathname)).toEqual(expected);
  });

  test("applies the mark only once", () => {
    const first = consumeUnlinkMark(SETTINGS_PATH, SETTINGS_PATH);

    const second = consumeUnlinkMark(first.mark, SETTINGS_PATH);

    expect(second.unlinked).toBe(false);
  });
});

describe("resolveBackTarget", () => {
  test("goes back through history to a known previous screen", () => {
    expect(resolveBackTarget(SETTINGS, WORK_ITEMS)).toEqual({
      title: "設定",
      href: "/settings",
      historySteps: 1,
    });
  });

  test("moves up to the parent when the previous screen is unknown", () => {
    expect(resolveBackTarget(undefined, WORK_ITEMS)).toEqual({
      title: "作業項目",
      href: "/",
      historySteps: undefined,
    });
  });
});

describe("screenKey", () => {
  const root = { routeId: "__root__", params: {} };
  const page = { routeId: "/items/$id", params: { id: "a" } };

  test("gives two tabs of a page the same screen", () => {
    const description = screenKey(
      [root, page, { routeId: "/items/$id/", params: { id: "a" } }],
      "/items/a",
    );

    const runs = screenKey(
      [root, page, { routeId: "/items/$id/runs", params: { id: "a" } }],
      "/items/a/runs",
    );

    expect(description).toBe(runs);
  });

  test("tells apart the same page for another target", () => {
    const other = { routeId: "/items/$id", params: { id: "b" } };

    expect(screenKey([root, page], "/items/a")).not.toBe(
      screenKey([root, other], "/items/b"),
    );
  });

  test("tells the product settings apart from the product page", () => {
    const productPage = screenKey(
      [
        root,
        { routeId: "/products/$id", params: { id: "a" } },
        { routeId: "/products/$id/", params: { id: "a" } },
      ],
      "/products/a",
    );

    const settings = screenKey(
      [root, { routeId: "/products/$id/settings", params: { id: "a" } }],
      "/products/a/settings",
    );

    expect(settings).not.toBe(productPage);
  });

  test("tells apart pages without a page match by their path", () => {
    expect(screenKey([root], "/nope")).not.toBe(screenKey([root], "/gone"));
  });
});

describe("retitleScreens", () => {
  const PRODUCT: PreviousScreen = {
    title: "ブログ",
    href: "/products/a",
    steps: 1,
  };
  // プロダクトのページだけを「日記」に付け直す。
  const renameProduct = (href: string) =>
    href === "/products/a" ? "日記" : undefined;

  test("gives the new title to a screen whose title changes", () => {
    const screens = new Map([["entry", PRODUCT]]);

    const changes = retitleScreens(screens, renameProduct);

    expect(changes).toEqual([["entry", { ...PRODUCT, title: "日記" }]]);
  });

  test.each<[string, PreviousScreen]>([
    ["another screen", SETTINGS],
    ["already the new title", { ...PRODUCT, title: "日記" }],
  ])("leaves a screen out when its title stays (%s)", (_case, screen) => {
    const screens = new Map([["entry", screen]]);

    const changes = retitleScreens(screens, renameProduct);

    expect(changes).toEqual([]);
  });
});

describe("recordNavigationStart", () => {
  // 置き換えが起きる移動の入力。形は、`navigation-start.small.test.ts` が実物のルーターで確かめた値に合わせてある。
  // 移る前の項目は位置 0。置き換える前の先と、置き換えた後の先は、同じ位置 1 で、鍵が違う。
  const BEFORE: HistoryEntry = { key: "before", index: 0, href: "/" };
  const REDIRECTING: HistoryEntry = {
    key: "redirecting",
    index: 1,
    href: "/redirecting",
  };
  const TARGET: HistoryEntry = { key: "target", index: 1, href: "/target" };

  function move(to: HistoryEntry, overrides: { traversal?: boolean } = {}) {
    return {
      from: BEFORE,
      to,
      toPathname: to.href,
      traversal: overrides.traversal ?? false,
      fromTitle: "作業項目",
      sameScreen: false,
    };
  }

  function redirectingMove(screens: Map<string, PreviousScreen>) {
    recordNavigationStart(screens, undefined, move(REDIRECTING));
    recordNavigationStart(screens, undefined, move(TARGET));
  }

  test("links the redirect target to the screen before the move", () => {
    const screens = new Map<string, PreviousScreen>();

    redirectingMove(screens);

    expect(screens.get("target")).toEqual({
      title: "作業項目",
      href: "/",
      steps: 1,
    });
  });

  test("never points the redirect target back at the redirecting path", () => {
    const screens = new Map<string, PreviousScreen>();

    redirectingMove(screens);

    expect(screens.get("target")?.href).not.toBe("/redirecting");
  });

  test("leaves a record under the pre-redirect key that nothing reads", () => {
    const screens = new Map<string, PreviousScreen>();

    redirectingMove(screens);

    expect(Array.from(screens.keys())).toEqual(["redirecting", "target"]);
  });

  test("keeps the same link when the notification repeats", () => {
    const screens = new Map<string, PreviousScreen>();
    redirectingMove(screens);

    recordNavigationStart(screens, undefined, move(TARGET));

    expect(screens.get("target")).toEqual({
      title: "作業項目",
      href: "/",
      steps: 1,
    });
  });

  test("reports a change when it links", () => {
    const screens = new Map<string, PreviousScreen>();

    const result = recordNavigationStart(screens, undefined, move(TARGET));

    expect(result.changed).toBe(true);
  });

  test("reports no change and writes nothing for a traversal", () => {
    const screens = new Map<string, PreviousScreen>();

    const result = recordNavigationStart(
      screens,
      undefined,
      move(TARGET, { traversal: true }),
    );

    expect([result.changed, screens.size]).toEqual([false, 0]);
  });

  test("removes the link when the screen left has no name yet", () => {
    const screens = new Map<string, PreviousScreen>([
      ["target", { title: "古い画面", href: "/old", steps: 1 }],
    ]);

    recordNavigationStart(screens, undefined, {
      ...move(TARGET),
      fromTitle: undefined,
    });

    expect(screens.has("target")).toBe(false);
  });

  test("links nothing on the first load, when there is no entry to leave", () => {
    const screens = new Map<string, PreviousScreen>();

    const result = recordNavigationStart(screens, undefined, {
      ...move(TARGET),
      from: undefined,
    });

    expect(result.changed).toBe(false);
  });

  test("spends the unlink mark on the first notification of a move", () => {
    const screens = new Map<string, PreviousScreen>();

    const result = recordNavigationStart(
      screens,
      "/redirecting",
      move(REDIRECTING),
    );

    expect(result.mark).toBeUndefined();
  });

  test("keeps an unlink mark for another path", () => {
    const screens = new Map<string, PreviousScreen>();

    const result = recordNavigationStart(
      screens,
      "/products/x/settings",
      move(TARGET),
    );

    expect(result.mark).toBe("/products/x/settings");
  });

  test("links nothing for the entry the mark names", () => {
    const screens = new Map<string, PreviousScreen>();

    recordNavigationStart(screens, "/target", move(TARGET));

    expect(screens.has("target")).toBe(false);
  });
});
