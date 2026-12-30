import { describe, expect, test } from "bun:test";

import {
  type ComposerChip,
  composerChipsOf,
} from "@/client/features/work-items/lib/composer-chips";

type Input = Parameters<typeof composerChipsOf>[0];

const NOW = new Date("2026-12-28T10:00:00+09:00");

// どの欄も出て、どれも選んでいないところ。
const UNSET: Input = {
  shown: {
    productId: true,
    repository: true,
    causedBy: true,
    pattern: true,
    recording: true,
    docker: true,
    startAfter: true,
  },
  values: {
    kind: "bug",
    causedBy: null,
    pattern: null,
    startAfter: "",
    recording: false,
  },
  factoryChooses: true,
  docker: false,
  product: undefined,
  repository: null,
  imageCount: 0,
  now: NOW,
};

const CHOSEN: Input = {
  ...UNSET,
  values: {
    kind: "bug",
    causedBy: { id: "w1", number: 12, title: "検索を直す" },
    pattern: "requirements_design_first",
    startAfter: "2026-12-29T09:00",
    recording: true,
  },
  factoryChooses: false,
  docker: true,
  product: { id: "p1", name: "ストア", repositories: ["acme/web"] },
  repository: "acme/web",
  imageCount: 2,
};

function partsOf(
  input: Input,
  part: (chip: ComposerChip) => unknown,
): unknown[] {
  return composerChipsOf(input).map(part);
}

describe("composerChipsOf", () => {
  test("puts the fields in the order of the form", () => {
    expect(partsOf(UNSET, ({ field }) => field)).toEqual([
      "productId",
      "repository",
      "kind",
      "causedBy",
      "pattern",
      "images",
      "startAfter",
      "recording",
      "docker",
    ]);
  });

  test("shows the name of a field that is not chosen", () => {
    expect(partsOf(UNSET, ({ text }) => text)).toEqual([
      "プロダクト",
      "リポジトリ",
      "不具合",
      "原因",
      "おまかせ",
      "画像",
      "開始日時",
      "録画",
      "Docker",
    ]);
  });

  test("marks only the kind as chosen when nothing else is", () => {
    expect(
      composerChipsOf(UNSET)
        .filter(({ chosen }) => chosen)
        .map(({ field }) => field),
    ).toEqual(["kind"]);
  });

  test("shows what was chosen", () => {
    expect(partsOf(CHOSEN, ({ text }) => text)).toEqual([
      "ストア",
      "web",
      "不具合",
      "AFK-12",
      "要件、設計",
      "2枚",
      "12月29日 9:00 から",
      "録画を残す",
      "Docker を使う",
    ]);
  });

  test("reads the field with what was chosen", () => {
    expect(partsOf(CHOSEN, ({ name }) => name)).toEqual([
      "プロダクト: ストア",
      "リポジトリ: acme/web",
      "種別: 不具合",
      "原因のタスク: AFK-12 検索を直す",
      "流れ: 要件、設計",
      "画像を付ける（2枚）",
      "開始日時: 12月29日 9:00 から",
      "録画を残す: 有効",
      "Docker を使う: 有効",
    ]);
  });

  test("reads what a field that is not chosen is for", () => {
    expect(partsOf(UNSET, ({ name }) => name)).toEqual([
      "プロダクト: 未定",
      "リポジトリ: 未定",
      "種別: 不具合",
      "原因のタスク: なし",
      "流れ: おまかせ",
      "画像を付ける",
      "開始日時",
      "録画を残す",
      "Docker を使う",
    ]);
  });

  test("says that the implementation starts at once when no document is written", () => {
    const [chip] = composerChipsOf({
      ...UNSET,
      factoryChooses: false,
    }).filter(({ field }) => field === "pattern");

    expect(chip?.text).toBe("すぐに実装");
  });

  test("leaves out the fields that are not shown", () => {
    const shown = {
      productId: false,
      repository: false,
      causedBy: false,
      pattern: false,
      recording: false,
      docker: false,
      startAfter: false,
    };

    expect(
      partsOf({ ...UNSET, shown, imageCount: undefined }, ({ field }) => field),
    ).toEqual(["kind"]);
  });
});
