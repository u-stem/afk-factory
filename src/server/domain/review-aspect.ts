import { isCiPath } from "@/server/domain/ci-files";
import type { DesignSectionKind } from "@/server/domain/design-sections";
import { matchesGlob } from "@/server/domain/glob";
import { isOneOf } from "@/server/domain/is-one-of";
import { touchedFlagKinds } from "@/server/domain/review-flags";
import { touchesUiCode } from "@/server/domain/ui-code";

/**
 * レビューの観点の ID。変更を、だれの立場で読むかを表す。並びは、読む順である。
 *
 * 保存する値で、効果を数える鍵なので、一度使った ID の意味は変えない。変えるなら、新しい ID を足す。
 */
export const REVIEW_ASPECTS = [
  "acceptance",
  "impact",
  "design",
  "ui",
  "security",
  "migration",
  "interface",
  "operation",
] as const;

/** レビューの観点。 */
export type ReviewAspect = (typeof REVIEW_ASPECTS)[number];

/** 観点の立場の名前。頼みの文と、PR のファクトリーの記録が使う。 */
export const REVIEW_ASPECT_STANCES = {
  acceptance: "受け入れる人",
  impact: "今ある機能を守る人",
  design: "設計した人",
  ui: "使う人",
  security: "攻撃する人",
  migration: "切り替え作業をする人",
  interface: "連携先の開発者",
  operation: "運用する人",
} as const satisfies Record<ReviewAspect, string>;

/** 影響の一覧の行を見分ける。`impact` の頼みの文が、この始まりで書かせる。強調の印は、エージェントが省くことがある。 */
export const IMPACT_NOTE = /^(\*\*)?影響/;

/** 変更の前からある、重い問題の行を見分ける。指摘にしない代わりに、`REVIEW_SCOPE_LINE` が、この始まりで書かせる。 */
export const EARLIER_PROBLEM_NOTE = /^(\*\*)?前からある問題/;

/** 値が `ReviewAspect` かを答える。保存した値を読み戻すときに使う。 */
export function isReviewAspect(value: string): value is ReviewAspect {
  return isOneOf(REVIEW_ASPECTS, value);
}

// 設計の節が当てはまる変更で、足す観点。いつも見る観点(`acceptance`)が見る節は、足す観点を持たない。
const SECTION_ASPECTS = {
  screen: "ui",
  data: "migration",
  interface: "interface",
  flow: null,
  security: "security",
  migration: "migration",
  operation: "operation",
  test: null,
} as const satisfies Record<DesignSectionKind, ReviewAspect | null>;

// 外部とのつなぎ目と見なすファイル。どのリポジトリにも当てはまるように、広く使われる置き場と、定義の形式だけを挙げる。
const INTERFACE_PATTERNS: readonly string[] = [
  "**/api/**",
  "**/routes/**",
  "**/webhooks/**",
  "**/openapi*",
  "**/swagger*",
  "**/*.proto",
  "**/*.graphql",
];

// パスに含むと、認証か権限のコードと見なす語。`sign-in` のように分けて書く語は、つないだ形で挙げる。
// `session` と `token` は、認証のほかの意味で使うリポジトリが多いので、含めない。
const SECURITY_WORDS: ReadonlySet<string> = new Set([
  "auth",
  "authentication",
  "authorization",
  "oauth",
  "login",
  "signin",
  "signup",
  "password",
  "permission",
  "permissions",
  "csrf",
  "cors",
  "credential",
  "credentials",
  "accesskey",
  "apikey",
  "sanitize",
]);

// パスのフォルダとファイルの名前ごとに、区切りと大文字の境で分けた語と、隣り合う2語をつないだ語。末尾の数字は除く。
const wordsOf = (path: string): readonly string[] =>
  path.split("/").flatMap((name) => {
    const words = name
      .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .map((word) => word.replace(/\d+$/, ""));
    return words.flatMap((word, index) => [
      word,
      `${word}${words[index + 1] ?? ""}`,
    ]);
  });

// 変えたファイルから足す観点。目安であり、当たらない変更も、当たりすぎる変更もある。
function aspectsOfFiles(files: readonly string[]): readonly ReviewAspect[] {
  const flags = touchedFlagKinds(files);
  const some = (matches: (path: string) => boolean, aspect: ReviewAspect) =>
    files.some(matches) ? [aspect] : [];
  return [
    ...(touchesUiCode(files) ? (["ui"] as const) : []),
    ...(flags.has("claude_settings") ||
    flags.has("mcp_config") ||
    flags.has("implicit_commands") ||
    files.some((path) => wordsOf(path).some((word) => SECURITY_WORDS.has(word)))
      ? (["security"] as const)
      : []),
    ...(flags.has("migrations") ? (["migration"] as const) : []),
    ...some(
      (path) =>
        INTERFACE_PATTERNS.some((pattern) => matchesGlob(pattern, path)),
      "interface",
    ),
    ...(flags.has("deploy_config") ||
    flags.has("infra_config") ||
    files.some((path) => isCiPath(path.toLowerCase()))
      ? (["operation"] as const)
      : []),
  ];
}

/**
 * 変更に当てはまる観点を選ぶ。
 *
 * `acceptance` と `impact` は、いつも選ぶ。`design` は、設計があるときに選ぶ。
 * ほかは、設計の節か、変えたファイルの、どちらかに当たれば選ぶ。設計が挙げなかった所を変えたときも、見落とさないためである。
 *
 * @param change `files` は、変えたファイルのパス。範囲を決められなければ空。`sections` は、変更に当てはまる設計の節の種類。設計がなければ null。
 * @returns 観点。`REVIEW_ASPECTS` の順で、重なりはない。
 */
export function aspectsOf(change: {
  readonly files: readonly string[];
  readonly sections: readonly DesignSectionKind[] | null;
}): readonly ReviewAspect[] {
  const picked = new Set<ReviewAspect | null>([
    "acceptance",
    "impact",
    ...(change.sections === null ? [] : (["design"] as const)),
    ...(change.sections ?? []).map((kind) => SECTION_ASPECTS[kind]),
    ...aspectsOfFiles(change.files),
  ]);
  return REVIEW_ASPECTS.filter((aspect) => picked.has(aspect));
}
