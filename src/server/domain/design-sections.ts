/**
 * 設計の節の種類。設計は、どれが当てはまるかを、すべて考えてから書く。書くのは、当てはまるものだけである。
 *
 * 並びは、画面と頼みに出す順である。節を足すときは、呼び名と、当てはまる変更(`DESIGN_SECTIONS`)と、画面の写し(`src/shared/gate-document-text.ts`)にも足す。
 */
export const DESIGN_SECTION_KINDS = [
  "screen",
  "data",
  "interface",
  "flow",
  "security",
  "migration",
  "operation",
  "test",
] as const;

export type DesignSectionKind = (typeof DESIGN_SECTION_KINDS)[number];

/** 節の呼び名と、当てはまる変更。頼みの文が使う。 */
export const DESIGN_SECTIONS = {
  screen: { title: "画面と出力", applies: "見た目、操作、出力の形を変える" },
  data: { title: "データ", applies: "表、列、保存する値の形を変える" },
  interface: {
    title: "外部とのつなぎ目",
    applies: "API、外部のサービス、ファイルの形式を変える",
  },
  flow: {
    title: "処理の流れ",
    applies: "分岐、状態、やりとり、失敗の扱いが複雑である",
  },
  security: {
    title: "セキュリティ",
    applies: "認証、権限、外からの入力、秘密の値、個人情報に触れる",
  },
  migration: {
    title: "移行と戻し方",
    // 足すだけの変更を除くのは、この節がある設計は、必ず人の承認で止まるため(`GateReviewNeeds`)。
    applies:
      "今あるデータや使い方との互換が崩れるか、間違えると戻しにくい(空でもよい欄を足すだけなら、当てはまらない)",
  },
  operation: {
    title: "性能と運用",
    applies: "量や頻度が大きいか、監視や設定が要る",
  },
  test: { title: "テスト", applies: "振る舞いを変える" },
} as const satisfies Record<
  DesignSectionKind,
  { readonly title: string; readonly applies: string }
>;

/** 設計の節の1つ。 */
export type DesignSection = {
  readonly kind: DesignSectionKind;
  /** 節の中身。Markdown を使ってよい。エージェントが書いた、信頼しない文である。 */
  readonly text: string;
};

/** 設計の、影響の範囲と、当てはまる節。 */
export type DesignDetails = {
  /** この変更で動きが変わる、ほかの場所、状態、場合と、その扱い。Markdown を使ってよい。空にならない。 */
  readonly impact: string;
  /** 当てはまる節。`DESIGN_SECTION_KINDS` の順で、同じ種類は1つだけである。 */
  readonly sections: readonly DesignSection[];
};

/**
 * 影響の範囲と節を受け取らない理由の一覧。
 *
 * - `no_impact`: 影響の範囲が空である
 * - `blank_section`: 中身が空の節がある
 * - `repeated_section`: 同じ種類を、2回以上答えた(節の並び、当てはまらない節の並び、その両方のどれでも)
 * - `missing_section`: 節にも、当てはまらない節にもない種類がある。考えずに飛ばしたかもしれない
 */
const DESIGN_SECTION_PROBLEMS = [
  "no_impact",
  "blank_section",
  "repeated_section",
  "missing_section",
] as const;

/** 影響の範囲と節を受け取らない理由。 */
export type DesignSectionProblem = (typeof DESIGN_SECTION_PROBLEMS)[number];

/** 影響の範囲と節を受け取らなかったこと。`kinds` は、理由に当たる節の種類で、頼み直しで直す所を伝えるために持つ。影響の範囲の理由では空である。 */
type DesignSectionRefusal = {
  readonly problem: DesignSectionProblem;
  readonly kinds: readonly DesignSectionKind[];
};

/**
 * 影響の範囲と節が、決まりに合うかを確かめる。長さの上限は見ない(`readDesign` が見る)。
 *
 * 当てはまらない節も答えさせて照らすのは、書き忘れと、考えた上で当てはまらないことを、見分けるためである。
 *
 * @param answer 影響の範囲と、書いた節と、当てはまらない節の種類。前後の空白は除いてある。
 * @returns 受け取らない理由と、それに当たる節の種類。理由が複数あるときは、一覧(`DESIGN_SECTION_PROBLEMS`)の順で最初のもの。受け取れるなら undefined。
 */
export function checkSections(
  answer: DesignDetails & {
    readonly notApplicable: readonly DesignSectionKind[];
  },
): DesignSectionRefusal | undefined {
  const { impact, sections, notApplicable } = answer;
  if (impact === "") return { problem: "no_impact", kinds: [] };
  const blank = sections.filter(({ text }) => text === "");
  if (blank.length > 0) {
    return { problem: "blank_section", kinds: blank.map(({ kind }) => kind) };
  }
  const answered = [...sections.map(({ kind }) => kind), ...notApplicable];
  const timesOf = (kind: DesignSectionKind) =>
    answered.filter((one) => one === kind).length;
  const repeated = DESIGN_SECTION_KINDS.filter((kind) => timesOf(kind) > 1);
  if (repeated.length > 0) {
    return { problem: "repeated_section", kinds: repeated };
  }
  const missing = DESIGN_SECTION_KINDS.filter((kind) => timesOf(kind) === 0);
  return missing.length === 0
    ? undefined
    : { problem: "missing_section", kinds: missing };
}

/**
 * 節を、決まった順に並べる。
 *
 * @param sections 節。同じ種類は、1つだけである。
 */
export function orderedSections(
  sections: readonly DesignSection[],
): readonly DesignSection[] {
  return DESIGN_SECTION_KINDS.flatMap((kind) =>
    sections.filter((section) => section.kind === kind),
  );
}

/** `ext/` の、手法のファイルを置くフォルダ。本体が同梱したフォルダの写しである。 */
export const METHODS_DIR = "methods";

/**
 * 節の書き方のファイル。見落としやすい点だけを書いてある。
 *
 * いつもは要らないので、頼みの文に入れず、当てはまる節を書く前に、エージェントに読ませる。
 * 書くことがない節には、ファイルを置かない。
 */
const DESIGN_METHOD_FILES = {
  data: "afk-design-data.md",
  flow: "afk-design-flow.md",
  security: "afk-design-security.md",
  migration: "afk-design-migration.md",
} as const satisfies Partial<Record<DesignSectionKind, string>>;

/** 節と、その書き方のファイルの絶対パス。 */
export type DesignMethods = Partial<Record<DesignSectionKind, string>>;

/**
 * 節ごとの、書き方のファイルの場所を答える。
 *
 * @param extensionDir 実行のために書いた拡張のフォルダ(`ext/`)の絶対パス。
 */
export function designMethodsIn(extensionDir: string): DesignMethods {
  return Object.fromEntries(
    Object.entries(DESIGN_METHOD_FILES).map(([kind, file]) => [
      kind,
      `${extensionDir}/${METHODS_DIR}/${file}`,
    ]),
  );
}
