import { CONFIG_DIR, FORMER_CONFIG_DIR } from "@/server/domain/config-rules";
import {
  DESIGN_SECTION_KINDS,
  type DesignSectionKind,
} from "@/server/domain/design-sections";
import { isOneOf } from "@/server/domain/is-one-of";
import {
  REVIEW_ASPECTS,
  type ReviewAspect,
} from "@/server/domain/review-aspect";
import { countGraphemes } from "@/server/domain/validation";

/** 手法のファイルを置くフォルダの名前。本体、プロダクトの拡張、実行のために書いた `ext/` で、同じ名前を使う。 */
export const METHODS_DIR = "methods";

/**
 * リポジトリの拡張の、手法のファイルを置くフォルダ。
 *
 * `.claude/skills/` に置かない。人の手元のセッションにも、skill として現れるためである。
 * `.afktory/` の変更は、注意が必要な変更として、PR に出る(`REVIEW_FLAG_KINDS` の `factory_config`)。
 */
export const REPOSITORY_METHODS_DIR = `${CONFIG_DIR}/${METHODS_DIR}`;

/** 前の名前のフォルダにある、手法のファイルを置くフォルダ。 */
export const FORMER_REPOSITORY_METHODS_DIR = `${FORMER_CONFIG_DIR}/${METHODS_DIR}`;

/** 手法のファイル1つの長さの上限(見た目の文字の数)。頼みと一緒に読ませるので、長い手順書を置かせない。 */
export const METHOD_MAX_LENGTH = 4000;

/**
 * レビューの観点の手法のファイル1つの長さの上限(見た目の文字の数)。
 *
 * PR のレビューは、1人がすべての観点を読み、当てはまる観点の分を1つの頼みに入れるので、ほかの手法より短くする。
 */
export const REVIEW_METHOD_MAX_LENGTH = 1500;

/** 工程の手法のファイル1つ。後の段の同じ名前のものが、まるごと置き換える。 */
export type MethodFile = {
  /** ファイルの名前(`afk-design-data.md` など)。 */
  readonly name: string;
  readonly content: string;
};

/** 差し替えられる手法のファイルの名前。 */
export type MethodName =
  | "afk-requirements.md"
  | "afk-design.md"
  | `afk-design-${DesignSectionKind}.md`
  | "afk-implement.md"
  | ReviewMethodName;

// レビューの観点の、見方のファイルの名前。
type ReviewMethodName = `afk-review-${ReviewAspect}.md`;

// 設計の節の、書き方のファイルの名前。
const designMethodName = (kind: DesignSectionKind): MethodName =>
  `afk-design-${kind}.md`;

const reviewMethodName = (aspect: ReviewAspect): ReviewMethodName =>
  `afk-review-${aspect}.md`;

const REVIEW_METHOD_NAMES: readonly ReviewMethodName[] =
  REVIEW_ASPECTS.map(reviewMethodName);

/** 差し替えられる手法のファイルの名前。この一覧にない名前は、どの段でも読まない。 */
export const METHOD_NAMES: readonly MethodName[] = [
  "afk-requirements.md",
  "afk-design.md",
  ...DESIGN_SECTION_KINDS.map(designMethodName),
  "afk-implement.md",
  ...REVIEW_METHOD_NAMES,
];

/**
 * 手法のファイルを読めない理由。
 *
 * - `unknown_method`: 名前が一覧(`METHOD_NAMES`)にない。書き違いが、黙って効かないのを防ぐ
 * - `method_too_long`: 長さの上限を超える
 */
export type MethodProblem = "unknown_method" | "method_too_long";

/**
 * 手法のファイルを、渡してよいかを確かめる。
 *
 * @param file 手法のファイル。
 * @returns 渡せない理由。渡せるなら undefined。
 */
export function methodProblem(file: MethodFile): MethodProblem | undefined {
  if (!isOneOf(METHOD_NAMES, file.name)) return "unknown_method";
  const limit = isOneOf(REVIEW_METHOD_NAMES, file.name)
    ? REVIEW_METHOD_MAX_LENGTH
    : METHOD_MAX_LENGTH;
  return countGraphemes(file.content) > limit ? "method_too_long" : undefined;
}

/**
 * 手法のファイルが、空白だけかを答える。
 *
 * 空白だけのファイルは、ないものとして扱い、前の段のものを使う。手法を消したつもりの人が気づけるよう、呼ぶ側が記録に残す。
 *
 * @param file 手法のファイル。
 */
export function isBlankMethod(file: MethodFile): boolean {
  return file.content.trim() === "";
}

/** 節と、その書き方のファイルの絶対パス。 */
export type DesignMethods = Partial<Record<DesignSectionKind, string>>;

/**
 * 設計の節ごとの、書き方のファイルの場所を答える。
 *
 * いつもは要らないので、頼みの文に入れず、当てはまる節を書く前に、エージェントに読ませる。
 * 書き方のない節は、持たない。
 *
 * @param extensionDir 実行のために書いた拡張のフォルダ(`ext/`)の絶対パス。
 * @param methods この実行に渡した手法のファイル。
 */
export function designMethodsIn(
  extensionDir: string,
  methods: readonly MethodFile[],
): DesignMethods {
  return Object.fromEntries(
    DESIGN_SECTION_KINDS.flatMap((kind) => {
      const name = designMethodName(kind);
      return methods.some((method) => method.name === name)
        ? [[kind, `${extensionDir}/${METHODS_DIR}/${name}`]]
        : [];
    }),
  );
}

/**
 * 手法のファイルの中身を答える。
 *
 * @param name ファイルの名前。
 * @param methods この実行に渡した手法のファイル。
 * @returns 中身。ファイルがなければ undefined。
 */
export function methodTextOf(
  name: MethodName,
  methods: readonly MethodFile[],
): string | undefined {
  return methods.find((method) => method.name === name)?.content;
}

/**
 * レビューの観点の、見方の文を答える。
 *
 * 当てはまる観点の分だけを、頼みの文に入れる。読む道具の呼び出しを、観点の数だけ増やさないためである。
 *
 * @param aspect 観点。
 * @param methods この実行に渡した手法のファイル。
 * @returns 見方の文。ファイルがなければ undefined。
 */
export function reviewMethodOf(
  aspect: ReviewAspect,
  methods: readonly MethodFile[],
): string | undefined {
  return methodTextOf(reviewMethodName(aspect), methods);
}
