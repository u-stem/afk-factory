import { expect, test } from "bun:test";

import { createSurfaceHistory } from "@/client/lib/surface-history";

type Entry = { state: unknown; url: string };
type Listener = (event: {
  readonly state: unknown;
  readonly hasUAVisualTransition: boolean;
  readonly stopImmediatePropagation: () => void;
}) => void;

const screenState = (index: number) => ({
  __TSR_index: index,
  __TSR_key: `key-${index}`,
});

/** 作り物の履歴。`go` は、本物と同じく、後で着く。 */
class FakeHistory {
  entries: Entry[];
  position: number;
  /** まだ着いていない移動。 */
  trips: number[] = [];

  constructor(entries: readonly Entry[]) {
    this.entries = [...entries];
    this.position = entries.length - 1;
  }

  get entry(): Entry {
    return this.entries[this.position] ?? { state: null, url: "" };
  }

  get state() {
    return this.entry.state;
  }

  pushState(state: unknown, _unused: string, url?: string | URL | null) {
    const entry = { state, url: String(url ?? this.entry.url) };
    this.entries.splice(this.position + 1);
    this.entries.push(entry);
    this.position += 1;
  }

  replaceState(state: unknown, _unused: string, url?: string | URL | null) {
    this.entries[this.position] = {
      state,
      url: String(url ?? this.entry.url),
    };
  }

  go(delta?: number) {
    this.trips.push(delta ?? 0);
  }
}

/** 作り物の履歴を持つブラウザ。 */
class FakeBrowser {
  history: FakeHistory;
  timers: { run: () => void; ms: number }[] = [];
  listener: Listener = () => undefined;
  /** ルーターに伝わった移動の、着いた URL。 */
  told: string[] = [];

  constructor(entries: readonly Entry[]) {
    this.history = new FakeHistory(entries);
  }

  get entry(): Entry {
    return this.history.entry;
  }

  get position(): number {
    return this.history.position;
  }

  get location() {
    return { href: this.entry.url };
  }

  addEventListener(_type: "popstate", listener: Listener) {
    this.listener = listener;
  }

  setTimeout(run: () => void, ms: number) {
    this.timers.push({ run, ms });
  }

  /** 履歴を動かし、`popstate` を知らせる。止められなければ、ルーターに伝わる。 */
  move(delta: number, movedByBrowser = false) {
    const next = this.position + delta;
    if (next < 0 || next >= this.history.entries.length) return;
    this.history.position = next;
    let stopped = false;
    this.listener({
      state: this.entry.state,
      hasUAVisualTransition: movedByBrowser,
      stopImmediatePropagation: () => {
        stopped = true;
      },
    });
    if (!stopped) this.told.push(this.entry.url);
  }

  /** 待ち時間のない予定だけを流す。 */
  tick() {
    const due = this.timers.filter(({ ms }) => ms === 0);
    this.timers = this.timers.filter(({ ms }) => ms > 0);
    for (const { run } of due) run();
  }

  /** 予定と移動を、なくなるまで流す。 */
  settle() {
    while (
      this.history.trips.length > 0 ||
      this.timers.some(({ ms }) => ms === 0)
    ) {
      this.tick();
      const trip = this.history.trips.shift();
      if (trip !== undefined) this.move(trip);
    }
  }

  /** 移動が着かないまま、待つ上限が過ぎる。 */
  expire() {
    this.history.trips = [];
    const due = this.timers;
    this.timers = [];
    for (const { run } of due) run();
  }
}

/** 一覧から詳細へ移った所のブラウザ。 */
function onDetail() {
  const browser = new FakeBrowser([
    { state: screenState(0), url: "/" },
    { state: screenState(1), url: "/items/1" },
  ]);
  const hurried: string[] = [];
  const surfaces = createSurfaceHistory(browser, (close) => {
    hurried.push("hurried");
    close();
  });
  const closed: string[] = [];
  /** 面を開く。戻られたら閉じる。`busy` なら、閉じるのを断る。 */
  const open = (name: string, busy = false) => {
    const surface = surfaces.add(() => {
      if (busy) return;
      closed.push(name);
      surface.remove();
    });
    browser.settle();
    return surface;
  };
  return { browser, surfaces, closed, hurried, open };
}

const urls = (browser: FakeBrowser) =>
  browser.history.entries.map(({ url }) => url);

test("opening a surface adds an entry for the same screen", () => {
  const { browser, open } = onDetail();

  open("sheet");

  expect(urls(browser)).toEqual(["/", "/items/1", "/items/1"]);
});

test("going back closes the surface without telling the router", () => {
  const { browser, closed, open } = onDetail();
  open("sheet");

  browser.move(-1);
  browser.settle();

  expect({ closed, told: browser.told, position: browser.position }).toEqual({
    closed: ["sheet"],
    told: [],
    position: 1,
  });
});

test("going back once more leaves the screen", () => {
  const { browser, open } = onDetail();
  open("sheet");

  browser.move(-1);
  browser.settle();
  browser.move(-1);

  expect(browser.told).toEqual(["/"]);
});

test("a surface closed in another way takes its entry away quietly", () => {
  const { browser, open } = onDetail();

  open("sheet").remove();
  browser.settle();

  expect({ told: browser.told, position: browser.position }).toEqual({
    told: [],
    position: 1,
  });
});

test("removing a surface twice does not take away another one", () => {
  const { browser, open } = onDetail();
  const first = open("first");
  first.remove();
  browser.settle();
  open("second");

  first.remove();
  browser.settle();

  expect(browser.position).toBe(2);
});

test("a surface that refuses to close gets its entry again", () => {
  const { browser, open } = onDetail();
  open("sheet", true);

  browser.move(-1);
  browser.settle();

  expect(browser.position).toBe(2);
});

test("going back closes only the surface on top", () => {
  const { browser, closed, open } = onDetail();
  open("dialog");
  open("sheet");

  browser.move(-1);
  browser.settle();

  expect({ closed, position: browser.position }).toEqual({
    closed: ["sheet"],
    position: 2,
  });
});

test("going back two steps closes both surfaces from the top", () => {
  const { browser, closed, open } = onDetail();
  open("dialog");
  open("sheet");

  browser.move(-2);

  expect(closed).toEqual(["sheet", "dialog"]);
});

test("surfaces closed together leave in one trip", () => {
  const { browser, open } = onDetail();
  const dialog = open("dialog");
  const sheet = open("sheet");

  sheet.remove();
  dialog.remove();
  browser.tick();

  expect(browser.history.trips).toEqual([-2]);
});

test("a surface that opens as another closes takes over its entry", () => {
  const { browser, surfaces, open } = onDetail();
  const menu = open("menu");

  menu.remove();
  surfaces.add(() => undefined);
  browser.tick();

  expect({ trips: browser.history.trips, position: browser.position }).toEqual({
    trips: [],
    position: 2,
  });
});

test("a surface that opens while an entry is being taken away gets its own", () => {
  const { browser, surfaces, open } = onDetail();
  open("sheet").remove();
  browser.tick();

  surfaces.add(() => undefined);
  browser.settle();

  expect(browser.position).toBe(2);
});

test("a state that is not an object is replaced by the depth alone", () => {
  const { browser } = onDetail();

  browser.history.replaceState("text", "");

  expect(browser.entry.state).toEqual({ surfaceDepth: 0 });
});

test("a screen opened from a surface takes the place of its entry", () => {
  const { browser, open } = onDetail();
  open("sheet");

  browser.history.pushState(screenState(2), "", "/items/2");

  expect(urls(browser)).toEqual(["/", "/items/1", "/items/2"]);
});

test("the surface that closes after its screen was left moves nothing", () => {
  const { browser, open } = onDetail();
  const sheet = open("sheet");
  browser.history.pushState(screenState(2), "", "/items/2");

  sheet.remove();
  browser.settle();

  expect(browser.entry.url).toBe("/items/2");
});

test("a screen opened while an entry is being taken away waits for it", () => {
  const { browser, open } = onDetail();
  open("sheet").remove();
  browser.tick();

  browser.history.pushState(screenState(2), "", "/items/2");
  browser.settle();

  expect(urls(browser)).toEqual(["/", "/items/1", "/items/2"]);
});

test("an address changed behind a surface stays after it closes", () => {
  const { browser, open } = onDetail();
  const sheet = open("sheet");

  browser.history.replaceState(screenState(1), "", "/items/1?tab=log");
  sheet.remove();
  browser.settle();

  expect(browser.entry.url).toBe("/items/1?tab=log");
});

test("an address changed behind a surface stays after going back", () => {
  const { browser, open } = onDetail();
  open("sheet");

  browser.history.replaceState(screenState(1), "", "/items/1?tab=log");
  browser.move(-1);

  expect(browser.entry.url).toBe("/items/1?tab=log");
});

test("an address changed behind two surfaces reaches every entry", () => {
  const { browser, open } = onDetail();
  open("dialog");
  open("sheet");

  browser.history.replaceState(screenState(1), "", "/items/1?tab=log");
  browser.move(-1);
  browser.settle();
  browser.move(-1);

  expect(urls(browser).slice(0, 2)).toEqual(["/", "/items/1?tab=log"]);
});

test("a state changed without an address keeps the address", () => {
  const { browser, open } = onDetail();
  open("sheet");

  browser.history.replaceState(screenState(1), "");
  browser.move(-1);

  expect(browser.entry.url).toBe("/items/1");
});

test("an address changed while an entry is being taken away is kept", () => {
  const { browser, open } = onDetail();
  open("sheet").remove();
  browser.tick();

  browser.history.replaceState(screenState(1), "", "/items/1?tab=log");
  browser.settle();

  expect(urls(browser).slice(0, 2)).toEqual(["/", "/items/1?tab=log"]);
});

test("an address changed behind a surface is right after coming back later", () => {
  const { browser, open } = onDetail();
  open("sheet");
  browser.history.replaceState(screenState(1), "", "/items/1?tab=log");
  browser.history.pushState(screenState(2), "", "/items/2");

  browser.move(-1);

  expect(browser.told).toEqual(["/items/1?tab=log"]);
});

test("an address of a screen that is gone is not written over another", () => {
  const { browser, open } = onDetail();
  open("sheet");
  browser.history.replaceState(screenState(1), "", "/items/1?tab=log");
  browser.history.pushState(screenState(2), "", "/items/2");
  browser.move(-2);
  browser.history.pushState(screenState(1), "", "/items/3");
  browser.history.pushState(screenState(2), "", "/items/4");

  browser.move(-1);

  expect(browser.entry.url).toBe("/items/3");
});

test("the app goes back by screens, not by surfaces", () => {
  const { browser, open } = onDetail();
  open("sheet");

  browser.history.go(-1);
  browser.settle();

  expect(browser.told).toEqual(["/"]);
});

test("the app goes back after an entry has been taken away", () => {
  const { browser, open } = onDetail();
  open("sheet").remove();
  browser.tick();

  browser.history.go(-1);
  browser.settle();

  expect(browser.told).toEqual(["/"]);
});

test("the app goes forward and reloads as before", () => {
  const { browser, open } = onDetail();
  open("sheet");

  browser.history.go(1);
  browser.history.go();

  expect(browser.history.trips).toEqual([1, 0]);
});

test("going forward to a closed surface returns to the screen", () => {
  const { browser, open } = onDetail();
  open("sheet");
  browser.move(-1);
  browser.settle();

  browser.move(1);
  browser.settle();

  expect({ told: browser.told, position: browser.position }).toEqual({
    told: [],
    position: 1,
  });
});

test("leaving the screen by several steps adds no entry there", () => {
  const { browser, open } = onDetail();
  open("sheet", true);

  browser.move(-2);
  browser.settle();

  expect({ told: browser.told, position: browser.position }).toEqual({
    told: ["/"],
    position: 0,
  });
});

test("a page reloaded with a surface open returns to its screen", () => {
  const browser = new FakeBrowser([
    { state: screenState(0), url: "/" },
    { state: { ...screenState(0), surfaceDepth: 1 }, url: "/?q=1" },
  ]);

  createSurfaceHistory(browser, (close) => close());
  browser.settle();

  expect({ told: browser.told, entry: browser.entry }).toEqual({
    told: [],
    entry: { state: { ...screenState(0), surfaceDepth: 0 }, url: "/?q=1" },
  });
});

test("the screen can be left when taking an entry away never ends", () => {
  const { browser, open } = onDetail();
  open("sheet").remove();
  browser.tick();
  browser.history.pushState(screenState(2), "", "/items/2");

  browser.expire();

  expect(browser.entry.url).toBe("/items/2");
});

test("the limit of a trip that has ended does nothing", () => {
  const { browser, open } = onDetail();
  open("sheet").remove();
  browser.settle();
  open("sheet");

  browser.expire();

  expect(browser.position).toBe(2);
});

test("a surface the browser has slid away closes at once", () => {
  const { browser, hurried, open } = onDetail();
  open("sheet");

  browser.move(-1, true);

  expect(hurried).toEqual(["hurried"]);
});

test("a surface closes with its own motion otherwise", () => {
  const { browser, hurried, open } = onDetail();
  open("sheet");

  browser.move(-1);

  expect(hurried).toEqual([]);
});

test("an entry the browser made by itself is left to the router", () => {
  const { browser } = onDetail();
  browser.history.entries.push({ state: null, url: "/items/1#part" });

  browser.move(1);
  browser.move(-1);

  expect(browser.told).toEqual(["/items/1#part", "/items/1"]);
});

test("a screen opened from two surfaces leaves one entry to pass over", () => {
  const { browser, open } = onDetail();
  const dialog = open("dialog");
  const sheet = open("sheet");
  browser.history.pushState(screenState(2), "", "/items/2");
  sheet.remove();
  dialog.remove();
  browser.settle();

  browser.move(-1);
  browser.settle();

  expect({ told: browser.told, position: browser.position }).toEqual({
    told: ["/items/1"],
    position: 1,
  });
});
