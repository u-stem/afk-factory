import { describe, expect, test } from "bun:test";

import type { RepositoryCandidateList } from "@/client/features/products/api/products-api";
import {
  addedAnnouncement,
  type CandidateState,
  extensionBoundAnnouncement,
  failLoading,
  fullNameParts,
  hidesPicker,
  pickableRepositories,
  type PickerView,
  pickerView,
  readAtText,
  startLoading,
} from "@/client/features/products/lib/repository-picker";

const WEB = { githubId: "R_1", fullName: "acme/Web", isPrivate: false };
const API = { githubId: "R_2", fullName: "acme/api", isPrivate: true };
const OWN = { githubId: "R_3", fullName: "kumo-labs/site", isPrivate: false };
const LIST: RepositoryCandidateList = {
  items: [API, WEB, OWN],
  fetchedAt: "2026-12-05T09:00:00.000Z",
};
const LOADED: CandidateState = {
  kind: "loaded",
  list: LIST,
  refreshing: false,
  refreshFailure: undefined,
};
const FETCHED_MS = Date.parse(LIST.fetchedAt);

describe("pickableRepositories", () => {
  test.each([
    ["empty query keeps all", "", ["R_2", "R_1", "R_3"]],
    ["matches part of the name", "we", ["R_1"]],
    ["ignores case", "WEB", ["R_1"]],
    ["matches the owner", "kumo", ["R_3"]],
    ["matches across the slash", "acme/a", ["R_2"]],
    ["trims spaces", "  site ", ["R_3"]],
  ])("filters by the query (%s)", (_case, query, ids) => {
    expect(
      pickableRepositories(LIST.items, [], query).map((c) => c.githubId),
    ).toEqual(ids);
  });

  test.each([
    ["same id", { fullName: "acme/renamed", githubId: "R_1" }],
    ["same name without an id", { fullName: "ACME/web", githubId: null }],
  ])("leaves out a repository of this product (%s)", (_case, registered) => {
    expect(
      pickableRepositories(LIST.items, [registered], "").map((c) => c.githubId),
    ).toEqual(["R_2", "R_3"]);
  });
});

describe("fullNameParts", () => {
  test("splits the owner with its slash from the name", () => {
    expect(fullNameParts("acme/store-web")).toEqual({
      owner: "acme/",
      name: "store-web",
    });
  });
});

describe("readAtText", () => {
  test.each([
    ["just now", 59_999, "今読みました"],
    ["one minute", 60_000, "1分前に読みました"],
    ["three minutes", 3 * 60_000 + 59_999, "3分前に読みました"],
    ["one hour", 60 * 60_000, "1時間前に読みました"],
    ["hours and minutes", 125 * 60_000, "2時間5分前に読みました"],
    ["one day", 1440 * 60_000, "1日前に読みました"],
    ["days and hours", 52 * 60 * 60_000, "2日4時間前に読みました"],
    ["clock behind", -5_000, "今読みました"],
  ])("tells how long ago the list was read (%s)", (_case, ageMs, text) => {
    expect(readAtText(LIST.fetchedAt, FETCHED_MS + ageMs)).toBe(text);
  });
});

describe("pickerView", () => {
  test("shows the loading rows while loading", () => {
    expect(pickerView({ kind: "loading" }, [], "", "work")).toEqual({
      kind: "loading",
    });
  });

  test("shows the failure in the list", () => {
    expect(
      pickerView({ kind: "failed", message: "x" }, [], "", "work"),
    ).toEqual({
      kind: "message",
      text: "x",
    });
  });

  test("tells that there is nothing to register", () => {
    const empty: CandidateState = { ...LOADED, list: { ...LIST, items: [] } };

    expect(pickerView(empty, [], "", "work")).toEqual({
      kind: "message",
      text: "push できるリポジトリがありません。",
    });
  });

  test("tells that every candidate is already registered", () => {
    const registered = LIST.items.map((item) => ({
      fullName: item.fullName,
      githubId: item.githubId,
    }));

    expect(pickerView(LOADED, registered, "", "work")).toEqual({
      kind: "message",
      text: "push できるリポジトリはすべて登録済みです。",
    });
  });

  test("tells that there is nothing to bind as the extension repository", () => {
    const empty: CandidateState = { ...LOADED, list: { ...LIST, items: [] } };

    expect(pickerView(empty, [], "", "extension")).toEqual({
      kind: "message",
      text: "push できるリポジトリがありません。",
    });
  });

  test("tells that no other repository can be bound as the extension repository", () => {
    const registered = LIST.items.map((item) => ({
      fullName: item.fullName,
      githubId: item.githubId,
    }));

    expect(pickerView(LOADED, registered, "", "extension")).toEqual({
      kind: "message",
      text: "ほかに設定できるリポジトリはありません。",
    });
  });

  test("tells that nothing matches", () => {
    expect(pickerView(LOADED, [], "zzz", "work")).toEqual({
      kind: "message",
      text: "一致するリポジトリはありません。",
    });
  });

  test("shows the matching candidates", () => {
    expect(pickerView(LOADED, [], "web", "work")).toEqual({
      kind: "items",
      items: [WEB],
    });
  });
});

describe("startLoading", () => {
  test("keeps the list on screen while refreshing", () => {
    expect(startLoading(LOADED, true)).toEqual({ ...LOADED, refreshing: true });
  });

  test("keeps the list on screen when opening again", () => {
    expect(startLoading(LOADED, false)).toEqual(LOADED);
  });

  test.each<[string, CandidateState, boolean]>([
    ["first open", { kind: "loading" }, false],
    ["open after a failure", { kind: "failed", message: "x" }, false],
    ["refresh before a list", { kind: "loading" }, true],
  ])("waits for a list without one on screen (%s)", (_case, state, refresh) => {
    expect(startLoading(state, refresh)).toEqual({ kind: "loading" });
  });
});

describe("failLoading", () => {
  test.each<[string, CandidateState]>([
    ["refresh", { ...LOADED, refreshing: true }],
    ["open again", LOADED],
  ])("keeps the list and shows the failure (%s)", (_case, state) => {
    expect(failLoading(state, "x")).toEqual({
      ...LOADED,
      refreshFailure: "x",
    });
  });

  test("shows the failure in place of the list on open", () => {
    expect(failLoading({ kind: "loading" }, "x")).toEqual({
      kind: "failed",
      message: "x",
    });
  });
});

describe("hidesPicker", () => {
  test.each<[string, PickerView, boolean, boolean]>([
    ["loading, short wait", { kind: "loading" }, false, true],
    ["loading, long wait", { kind: "loading" }, true, false],
    ["list", { kind: "items", items: [WEB] }, false, false],
    ["message", { kind: "message", text: "x" }, false, false],
  ])(
    "hides the list box only during a short wait (%s)",
    (_case, view, waitedLong, hidden) => {
      expect(hidesPicker(view, waitedLong)).toBe(hidden);
    },
  );
});

describe("addedAnnouncement", () => {
  test("names the registered repository", () => {
    expect(addedAnnouncement("r", [{ id: "r", fullName: "acme/web" }])).toBe(
      "acme/web を追加しました。",
    );
  });

  test("still tells it was added when the row is gone", () => {
    expect(addedAnnouncement("r", [])).toBe("リポジトリを追加しました。");
  });
});

describe("extensionBoundAnnouncement", () => {
  test("names the repository once the product shows it", () => {
    expect(
      extensionBoundAnnouncement("R_1", {
        fullName: "acme/kit",
        githubId: "R_1",
      }),
    ).toBe("acme/kit を拡張リポジトリに設定しました。");
  });

  test.each([
    ["another repository", { fullName: "acme/other", githubId: "R_9" }],
    ["none", null],
  ])("leaves the name out when the product shows %s", (_case, extension) => {
    expect(extensionBoundAnnouncement("R_1", extension)).toBe(
      "拡張リポジトリを設定しました。",
    );
  });
});
