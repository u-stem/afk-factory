/** リポジトリに足す指示のファイルの、リポジトリ直下からのパス。 */
export const CLAUDE_MD_PATH = "CLAUDE.md";

/** Claude Code が `CLAUDE.md` と並べて読む、`.claude/` の下の指示のファイルの、リポジトリ直下からのパス。 */
export const DOT_CLAUDE_MD_PATH = ".claude/CLAUDE.md";

/** Claude Code が、`CLAUDE.md` も `.claude/CLAUDE.md` もないときだけ読む指示のファイルの、リポジトリ直下からのパス。 */
export const AGENTS_MD_PATH = "AGENTS.md";

/**
 * エージェントが書く `CLAUDE.md` の形の上限。
 *
 * 検証(`claudeMdFileViolations`)と、本体の初期設定の skill が、同じ値を持つ。skill の数は、検査(`initial-setup-skill.medium.test.ts`)が、この値と突き合わせる。
 */
export const CLAUDE_MD_LIMITS = {
  /** 空の行を含めた、ファイルの行の数。 */
  lines: 50,
  /** 1行の長さ。 */
  lineLength: 400,
} as const;

// 足さない対象にするファイルの名前。ファクトリーが指示として読むファイルと同じ3つで、パスを小文字にしてから比べる。
// 大文字と小文字を区別しないファイルシステムでは、`claude.md` と `CLAUDE.md` がぶつかるため。
const INSTRUCTION_PATHS: ReadonlySet<string> = new Set(
  [CLAUDE_MD_PATH, DOT_CLAUDE_MD_PATH, AGENTS_MD_PATH].map((path) =>
    path.toLowerCase(),
  ),
);

/**
 * リポジトリのルートにある、人が書いた指示のファイルのパスを答える。
 *
 * `CLAUDE.md`、`.claude/CLAUDE.md`、`AGENTS.md` を、大文字と小文字を区別せずに探す。入れ子のフォルダの中のものは数えない。
 * あれば、`CLAUDE.md` を足さない。人が書いたものを上書きせず、`AGENTS.md` を読む Claude Code が読まなくならないようにするため。
 *
 * @param paths 読んだコミットで追跡しているファイルのパス。
 * @returns 最初に見つけたパス(綴りは読んだまま)。なければ null。
 */
export function existingInstructionPath(
  paths: Iterable<string>,
): string | null {
  for (const path of paths) {
    if (INSTRUCTION_PATHS.has(path.toLowerCase())) return path;
  }
  return null;
}

// 使える文字: 印字できる ASCII、CJK の記号と句読点、ひらがな、カタカナ、漢字、全角と半角の形、全角の記号。
// 範囲は、見える文字だけを選んで挙げる。空白の字体(U+3000 の全角の空白)、結合する印(U+302A〜U+302F、U+3099〜U+309A)、
// 割り当てのない番号(U+3040、U+3097〜U+3098、U+FF00 など)、半角のハングル(U+FFA0〜U+FFDF)は入れない。
// 見えない文字(ゼロ幅、向きの制御、タグの文字、異体字の選択子)と制御文字も、どの範囲にも入らない。
const ALLOWED_TEXT =
  /^[\u0020-\u007E\u3001-\u3029\u3030-\u303D\u3041-\u3096\u309B-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uFF01-\uFF9F\uFFE0-\uFFE6]+$/u;
// リンクになりうる並び。`//`(`://` を含む)、`www.`、リンクの宛先を始める `](`。コードの範囲の中でも断る。
const LINK_LIKE = /\/\/|www\.|\]\(/i;

// 行が破る、文字とリンクとコードの範囲の決まり。長さは、ここには入れない。
type ProseViolation =
  "character" | "backslash_or_link" | "backticks" | "markup";

// 行の、文字とリンクとコードの範囲の決まりを確かめる。守っていれば null。
function proseViolation(sentence: string): ProseViolation | null {
  if (!ALLOWED_TEXT.test(sentence)) return "character";
  if (sentence.includes("\\") || LINK_LIKE.test(sentence)) {
    return "backslash_or_link";
  }
  const parts = sentence.split("`");
  // バッククォートが奇数個なら対にならず、2つ続けば空のコードの範囲ができる。
  if (
    parts.length % 2 === 0 ||
    parts.slice(1, -1).some((part) => part === "")
  ) {
    return "backticks";
  }
  // バッククォートで区切ると、偶数番目がコードの範囲の外になる。
  const outside = parts.filter((_, index) => index % 2 === 0);
  return outside.some((part) => /[@<]/.test(part)) ? "markup" : null;
}

/** エージェントが書いた `CLAUDE.md` が破った決まり。 */
export type ClaudeMdViolation =
  | { readonly rule: "too_many_lines"; readonly max: number }
  | {
      readonly rule: "line_too_long" | ProseViolation;
      /** 1から数えた行の番号。 */
      readonly lines: readonly number[];
    };

/**
 * エージェントが書いた `CLAUDE.md` の中身が、決まりを守っているかを確かめる。
 *
 * 決まりは、次のとおりである。
 * - 行の数は、`CLAUDE_MD_LIMITS.lines` まで
 * - 1行の長さは、`CLAUDE_MD_LIMITS.lineLength` まで
 * - 使える文字、`\`、リンクになりうる並び、バッククォートの対、コードの範囲の外の `@` と `<`
 * 見出しと箇条書きの印は、ファイルの構造なので、断らない。コードの囲い(```)は、バッククォートの決まりで断る。
 * 空の行は、数えない。
 *
 * @param text 検証するコミットの `CLAUDE.md` の中身。
 * @returns 破った決まりの一覧。守っていれば空。行の中身は含めず、番号だけを持つ。
 */
export function claudeMdFileViolations(
  text: string,
): readonly ClaudeMdViolation[] {
  const lines = text.trimEnd().split("\n");
  const violations: ClaudeMdViolation[] = [];
  if (lines.length > CLAUDE_MD_LIMITS.lines) {
    violations.push({ rule: "too_many_lines", max: CLAUDE_MD_LIMITS.lines });
  }
  const numbered = lines.flatMap((line, index) =>
    line.trim() === "" ? [] : [{ line, number: index + 1 }],
  );
  const found = new Map<"line_too_long" | ProseViolation, number[]>();
  for (const { line, number } of numbered) {
    const rule =
      line.length > CLAUDE_MD_LIMITS.lineLength
        ? "line_too_long"
        : proseViolation(line);
    if (rule !== null) found.set(rule, [...(found.get(rule) ?? []), number]);
  }
  for (const [rule, at] of found) violations.push({ rule, lines: at });
  return violations;
}
