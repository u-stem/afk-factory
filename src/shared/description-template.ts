import type { WorkItemKind } from "@/shared/api-types";

// 見出しの次の行は、書き方の案内を HTML のコメントで添える。プレビューには出ず、保存の前に取り除く(`finishDescription`)。
const PURPOSE = ["## 目的", "<!-- 何を、なぜ変えるか。 -->"];
const SYMPTOM = [
  "## 起きていること",
  "<!-- 再現の手順、今の動き、期待する動き。 -->",
];
const REST = [
  "## 受け入れ条件",
  "<!-- できたと言える条件を確かめられる形で1つずつ。 -->",
  "",
  "## 手がかり",
  "<!-- 関係するファイル、手本にするコード、参考のリンク。 -->",
  "",
  "## 変えないこと",
  "<!-- 触れない範囲、使わないもの、保つ動き、量や速さ、扱う情報の制限。 -->",
];

// 初期設定の説明は、設定を書くエージェントへの指示になる。節は3つで、案内の言葉も初期設定に合わせる。
const SETUP = [
  "## 目的",
  "<!-- 何のためにこのリポジトリを使えるようにするか。 -->",
  "",
  "## 受け入れ条件",
  "<!-- 流したい検証があれば書く。 -->",
  "",
  "## 変えないこと",
  "<!-- 使ってほしくないコマンドや、触れてほしくない場所。 -->",
];

// 調査の説明は、調べるエージェントへの問いになる。PR を作らないので、受け入れ条件と変えないことの節は持たない。
const INVESTIGATION = [
  "## 知りたいこと",
  "<!-- 調べて答えを出したいこと。 -->",
  "",
  "## 背景",
  "<!-- 調べる理由、これまでに分かっていること、手がかり。 -->",
];

/** 種別ごとの公式のテンプレート。`feature` と `chore` は同じで、`bug` は最初の節だけが違い、`setup` は節が3つ、`investigation` は節が2つである。 */
const TEMPLATES = {
  feature: [...PURPOSE, "", ...REST].join("\n"),
  bug: [...SYMPTOM, "", ...REST].join("\n"),
  chore: [...PURPOSE, "", ...REST].join("\n"),
  setup: SETUP.join("\n"),
  investigation: INVESTIGATION.join("\n"),
  // レビューは、説明を持たない。人の入口から足せず、タイトルも説明も、PR からファクトリーが作る。
  review: "",
} as const satisfies Record<WorkItemKind, string>;

// 見出しと案内の行は、テンプレートの文字列から取り出す。テンプレートと二重に持たず、テンプレートを変えても食い違わないようにする。
// プロダクトごとのテンプレート(Issue #48)を足すときは、これらをテンプレートの引数から取り出す形にする。
const TEMPLATE_LINES = Object.values(TEMPLATES).flatMap((template) =>
  template.split("\n"),
);
const HEADINGS: ReadonlySet<string> = new Set(
  TEMPLATE_LINES.filter((line) => line.startsWith("## ")),
);
const HINTS: ReadonlySet<string> = new Set(
  TEMPLATE_LINES.filter(
    (line) => line.startsWith("<!--") && line.endsWith("-->"),
  ),
);

// 節の終わり。次の見出し(1つか2つの `#`)。
const SECTION_START = /^#{1,2} /;

/**
 * 種別の公式のテンプレートを返す。追加のとき、説明の書き出しにする。
 *
 * @param kind タスクの種別。
 * @returns テンプレート。末尾に改行はない。
 */
export function descriptionTemplate(kind: WorkItemKind): string {
  return TEMPLATES[kind];
}

/**
 * テンプレートから書き始めた説明を、送る前に整える。
 *
 * 公式の案内の行と、中身のない公式の節(見出しと空白だけの本文)を取り除き、前後の空行を落とす。
 * 利用者が自分で書いた行は、そのまま残す。行末の `\r` も残し、書いた中身のバイトを変えない。
 * 行の比べ方は前後の空白を除くので、CRLF の保存や、行末の空白を落とすエディタでも合う。
 *
 * @param text テンプレートから書き始めた説明。
 * @returns 送る説明。何も書いていなければ空の文字列。
 */
export function finishDescription(text: string): string {
  const kept: string[] = [];
  // 公式の見出しと、そのすぐ後ろの空白だけの行。本文が見つかれば残し、次の見出しか末尾まで本文がなければ捨てる。
  let held: string[] = [];
  let holding = false;
  for (const line of text.split("\n")) {
    if (HINTS.has(line.trim())) continue;
    if (holding) {
      if (line.trim() === "") {
        held.push(line);
        continue;
      }
      if (!SECTION_START.test(line)) {
        kept.push(...held, line);
        holding = false;
        continue;
      }
      holding = false;
    }
    if (HEADINGS.has(line.trim())) {
      held = [line];
      holding = true;
    } else {
      kept.push(line);
    }
  }
  const first = kept.findIndex((line) => line.trim() !== "");
  return first === -1 ? "" : kept.slice(first).join("\n").trimEnd();
}

/**
 * 整えると何も残らない説明かを判定する。テンプレートのままの説明も、空とみなす。
 *
 * @param text 説明。
 */
export function isBlankDescription(text: string): boolean {
  return finishDescription(text) === "";
}

/**
 * 説明に、テンプレートの見出しがあるかを判定する。見出しをもう一度入れないようにするのに使う。
 *
 * @param text 説明。
 */
export function usesTemplate(text: string): boolean {
  return text.split("\n").some((line) => HEADINGS.has(line.trim()));
}

/**
 * 書いた説明に、種別のテンプレートの見出しを入れる。書いた文は、最初の見出しの下に、案内の行の代わりに置く。
 *
 * @param kind タスクの種別。
 * @param text 見出しのない説明。
 * @returns 見出しを入れた説明。何も書いていなければ、テンプレートそのもの。
 */
export function withTemplate(kind: WorkItemKind, text: string): string {
  const template = descriptionTemplate(kind);
  if (text.trim() === "") return template;
  const [heading, _hint, ...rest] = template.split("\n");
  return [heading, text.trimEnd(), ...rest].join("\n");
}
