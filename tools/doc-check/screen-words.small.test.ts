import { describe, expect, test } from "bun:test";

import {
  FORMER_WORDS,
  formerWordsIn,
  formerWordsInMarkdown,
} from "./screen-words";

const namesIn = (text: string) =>
  formerWordsIn(`const text = ${JSON.stringify(text)};`, "ts").map(
    ({ word }) => word,
  );

// 言葉ごとの、断る文と、似ているが断らない文。
const SAMPLES: Readonly<
  Record<string, { readonly bad: string; readonly good: string }>
> = {
  確かめる: {
    bad: "結果を確かめられませんでした",
    good: "結果を確認できませんでした",
  },
  足す: {
    bad: "タスクを足しました",
    good: "権限が不足しています。補足して満足したら足りない分を書いてください",
  },
  頼む: { bad: "修正を頼みました", good: "信頼しない文です" },
  流す: { bad: "コマンドを流します", good: "作業の流れを見ます" },
  試し直す: { bad: "あとで試し直します", good: "もう一度試してください" },
  "もう〜": {
    bad: "もう始まっています",
    good: "もう一度試すか、もう1つ選ぶか、もう少し待ってください",
  },
  つながる: { bad: "GitHub につながりません", good: "GitHub に接続できません" },
  版: { bad: "新しい版があります", good: "出版した文書です" },
  捨てる: { bad: "下書きを捨てました", good: "下書きを破棄しました" },
  断る: { bad: "GitHub が断りました", good: "判断を中断しました" },
  要る: { bad: "時間が要ります", good: "主要な要素の概要です" },
  落ちる: { bad: "CI が落ちました", good: "動きが落ち着くまで待ちます" },
  道具: { bad: "道具を使えません", good: "ツールを使えません" },
  出番: { bad: "人の出番です", good: "対応が必要です" },
  切れている: {
    bad: "自動進行が切れています",
    good: "ログインの期限が切れています",
  },
  入と切: { bad: "入", good: "有効" },
  上限に当たる: { bad: "上限に当たりました", good: "上限に達しました" },
  "GitHub に書く": {
    bad: "GitHub に書きました",
    good: "GitHub に投稿しました",
  },
  結ぶ: { bad: "Issue を結びます", good: "結果を結合します" },
  ひな形: {
    bad: "ひな形から作ります",
    good: "テンプレートから作ります",
  },
  画面の見本: {
    bad: "画面の見本を見ます",
    good: "見本の通知を送ります",
  },
  見張る: { bad: "CI を見張ります", good: "CI を監視します" },
  持ち主: { bad: "PR の持ち主です", good: "PR の所有者です" },
  そのほか: { bad: "そのほかの設定", good: "その他の設定" },
  いま: { bad: "いまは始められません", good: "書いたまま残しています" },
  お試しください: {
    bad: "もう一度お試しください",
    good: "もう一度試してください",
  },
  送り仮名の省略: { bad: "表示の切替", good: "表示の切り替え" },
  "AFK Factory": {
    bad: "AFK Factory に接続できません",
    good: "afk-factory のフォルダと afktory の画面です",
  },
  afkctl: {
    bad: "afkctl show で確認できます",
    good: "CLI の afktory show で確認できます",
  },
};

describe("formerWordsIn", () => {
  test("has a sample for every word", () => {
    expect(Object.keys(SAMPLES)).toEqual(FORMER_WORDS.map(({ word }) => word));
  });

  test.each(Object.entries(SAMPLES))("finds %s", (word, { bad }) => {
    expect(namesIn(bad)).toEqual([word]);
  });

  test.each(Object.entries(SAMPLES))(
    "leaves a text that only looks like %s",
    (_, { good }) => {
      expect(namesIn(good)).toEqual([]);
    },
  );

  test("gives the whole text and what to write instead", () => {
    expect(formerWordsIn('const text = "タスクを足しました。";', "ts")).toEqual(
      [{ word: "足す", instead: "追加する", text: "タスクを足しました。" }],
    );
  });

  test("leaves the comments", () => {
    expect(
      formerWordsIn(
        "// 確かめる\n/** 足す。 */\nconst a = 1; /* 頼む */",
        "ts",
      ),
    ).toEqual([]);
  });

  test("reads a constant that nothing uses", () => {
    expect(
      formerWordsIn('function f() { const a = "確かめる"; }', "ts"),
    ).toHaveLength(1);
  });

  test("reads a template with a value in it", () => {
    expect(
      formerWordsIn("const a = `${count}件を確かめました`;", "ts"),
    ).toEqual([
      {
        word: "確かめる",
        instead: "確認する",
        text: "${count}件を確かめました",
      },
    ]);
  });

  test("reads the text and the attributes of an element, and not its comments", () => {
    expect(
      formerWordsIn(
        'const a = <p title="版を選ぶ">{/* 頼む */}タスクを\n  足す</p>;',
        "tsx",
      ).map(({ text }) => text),
    ).toEqual(["タスクを 足す", "版を選ぶ"]);
  });
});

describe("formerWordsInMarkdown", () => {
  test("gives the line without its spaces, for a heading, a list and a code block", () => {
    expect(
      formerWordsInMarkdown(
        "# 足す\n\n確認します。\n\n  - 版を選びます\n\n```text\nこれを頼む\n```\n",
      ).map(({ text }) => text),
    ).toEqual(["# 足す", "これを頼む", "- 版を選びます"]);
  });

  test("gives what to write instead", () => {
    expect(formerWordsInMarkdown("結果を確かめます。")).toEqual([
      { word: "確かめる", instead: "確認する", text: "結果を確かめます。" },
    ]);
  });
});
