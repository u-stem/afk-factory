import {
  COMMAND_LENGTH_LIMIT,
  COMMAND_PATTERN,
  hasShellSymbols,
} from "@/server/domain/command-rules";
import { codeSpan } from "@/server/domain/markdown-code";

/** リポジトリに足す指示のファイルの、リポジトリ直下からのパス。 */
export const CLAUDE_MD_PATH = "CLAUDE.md";

/** Claude Code が `CLAUDE.md` と並べて読む、`.claude/` の下の指示のファイルの、リポジトリ直下からのパス。 */
export const DOT_CLAUDE_MD_PATH = ".claude/CLAUDE.md";

/** Claude Code が、`CLAUDE.md` も `.claude/CLAUDE.md` もないときだけ読む指示のファイルの、リポジトリ直下からのパス。 */
export const AGENTS_MD_PATH = "AGENTS.md";

/**
 * `CLAUDE.md` の案の部品の上限。
 *
 * エージェントに渡す形(infrastructure)と、ファクトリーの仕上げ(`finishClaudeMd`)が、同じ値を読む。
 * `commands` の `run` の上限は、設定のコマンドと同じ `COMMAND_LENGTH_LIMIT` である。
 */
export const CLAUDE_MD_LIMITS = {
  overviewLength: 400,
  commands: 12,
  purposeLength: 120,
  conventions: 15,
  conventionLength: 300,
  pointers: 10,
  aboutLength: 120,
} as const;

// 案を組み立てたときの最大の行数。題、頭の段落、3つの節(見出しと空の行を含む)、その中の行を足したもの。
export const CLAUDE_MD_FILE_MAX_LINES =
  4 +
  3 * 3 +
  CLAUDE_MD_LIMITS.commands +
  CLAUDE_MD_LIMITS.conventions +
  CLAUDE_MD_LIMITS.pointers;

/**
 * エージェントが返した `CLAUDE.md` の案の部品。形だけを確かめていて、文の中身と長さは確かめていない。
 *
 * 文の中身は、ファクトリーの仕上げ(`finishClaudeMd`)が確かめる。
 */
export type ClaudeMdParts = {
  /** 見出しの言葉。`ja` なら日本語、ほかの文字列はすべて英語の見出しにする。 */
  readonly language: string;
  readonly overview: string;
  readonly commands: readonly {
    readonly purpose: string;
    readonly run: string;
  }[];
  readonly conventions: readonly string[];
  readonly pointers: readonly {
    readonly path: string;
    readonly about: string;
  }[];
};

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
// Markdown が、行の頭で特別に読む印。
// 見出し、箇条書き、引用、表、番号つきの行に加え、コードの囲い(`~`)、区切り線(`_`)、見出しの下線(`=`)。
const LINE_START_MARKER = /^(?:[#\-*+>|~_=]|\d+[.)])/;
// リンクになりうる並び。`//`(`://` を含む)、`www.`、リンクの宛先を始める `](`。コードの範囲の中でも断る。
const LINK_LIKE = /\/\/|www\.|\]\(/i;

// 文によくある組版の記号を、ASCII に直す。使える文字の外で、文ごと外れるのを避けるため。
const TYPOGRAPHIC_ASCII: readonly (readonly [RegExp, string])[] = [
  [/[\u2018\u2019]/g, "'"],
  [/[\u201C\u201D]/g, '"'],
  [/[\u2013\u2014]/g, "-"],
  [/\u2026/g, "..."],
  [/\u00A0/g, " "],
];

// 地の文が破る決まり。長さと、行の頭の印は、文ごとの決まりで、ここには入れない。
type ProseViolation =
  "character" | "backslash_or_link" | "backticks" | "markup";

// 地の文の、文字とリンクとコードの範囲の決まりを確かめる。守っていれば null。
// `CLAUDE.md` の案の文(`cleanSentence`)と、エージェントが書いた `CLAUDE.md` の各行(`claudeMdFileViolations`)が、同じ決まりを使う。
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

// 地の文を確かめる。通れば、改行を空白に直し、組版の記号を ASCII に直して前後の空白を落とした文を、通らなければ null を返す。
// 長さは、直した後の文で数える。
function cleanSentence(text: string, maxLength: number): string | null {
  const sentence = TYPOGRAPHIC_ASCII.reduce(
    (current, [pattern, ascii]) => current.replaceAll(pattern, ascii),
    text.replaceAll(/[\r\n]+/g, " "),
  ).trim();
  if (sentence === "" || sentence.length > maxLength) return null;
  if (proseViolation(sentence) !== null) return null;
  return LINE_START_MARKER.test(sentence) ? null : sentence;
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
 * エージェントが書いた `CLAUDE.md` の中身が、案の `CLAUDE.md` と同じ決まりを守っているかを確かめる。
 *
 * 決まりは、`finishClaudeMd` が案の文に掛けるものと同じである。
 * - 行の数は、案を組み立てたときの最大の行数まで
 * - 1行の長さは、`overview` の上限まで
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
  if (lines.length > CLAUDE_MD_FILE_MAX_LINES) {
    violations.push({ rule: "too_many_lines", max: CLAUDE_MD_FILE_MAX_LINES });
  }
  const numbered = lines.flatMap((line, index) =>
    line.trim() === "" ? [] : [{ line, number: index + 1 }],
  );
  const found = new Map<"line_too_long" | ProseViolation, number[]>();
  for (const { line, number } of numbered) {
    const rule =
      line.length > CLAUDE_MD_LIMITS.overviewLength
        ? "line_too_long"
        : proseViolation(line);
    if (rule !== null) found.set(rule, [...(found.get(rule) ?? []), number]);
  }
  for (const [rule, at] of found) violations.push({ rule, lines: at });
  return violations;
}

// コマンドの形。設定のコマンドと同じ形で、シェルの記号と URL(`://`)を含まない。
function isPlainCommand(run: string): boolean {
  return (
    run.length <= COMMAND_LENGTH_LIMIT &&
    COMMAND_PATTERN.test(run) &&
    !hasShellSymbols(run) &&
    !run.includes("://")
  );
}

// 読んだコミットのフォルダ(そのパスの下にファイルがある)の一覧。末尾は `/` で終える。
function trackedFolders(paths: ReadonlySet<string>): ReadonlySet<string> {
  const folders = new Set<string>();
  for (const path of paths) {
    for (
      let end = path.indexOf("/");
      end !== -1;
      end = path.indexOf("/", end + 1)
    ) {
      folders.add(path.slice(0, end + 1));
    }
  }
  return folders;
}

// 順に確かめ、通った行を件数の上限まで集める。上限に届いたら、残りは調べない。
function takeAccepted<T, R>(
  items: readonly T[],
  limit: number,
  accept: (item: T) => R | null,
): R[] {
  const accepted: R[] = [];
  for (const item of items) {
    if (accepted.length >= limit) break;
    const result = accept(item);
    if (result !== null) accepted.push(result);
  }
  return accepted;
}

/**
 * エージェントの `CLAUDE.md` の部品を、確かめて組み立てた文にする。
 *
 * 読んだコミットに、人が書いた指示のファイル(`existingInstructionPath`)があれば、null にする。
 * 地の文は、改行を空白に直し、前後の空白を落としてから確かめ、通らない行を外す。
 * `commands` の `run` は、設定のコマンドの形で、シェルの記号を含まないものだけを残す。
 * `pointers` の `path` は、読んだコミットのファイルかフォルダだけを残す。
 * 件数の上限に届いたら、残りの行は調べずに落とす。
 * `overview` が外れたら、その段落なしで組み立てる。`commands` と `conventions` がどちらも空なら、null にする。
 * 外した行は、案に残さない。
 *
 * @param parts エージェントの部品。なければ null。
 * @param paths 読んだコミットで追跡しているファイルのパス。
 * @param repositoryName リポジトリの名前(owner を除く)。見出しになる。
 * @returns 組み立てた `CLAUDE.md` の中身。足さないときは null。
 */
export function finishClaudeMd(
  parts: ClaudeMdParts | null,
  paths: ReadonlySet<string>,
  repositoryName: string,
): string | null {
  if (parts === null || existingInstructionPath(paths) !== null) return null;
  const overview = cleanSentence(
    parts.overview,
    CLAUDE_MD_LIMITS.overviewLength,
  );
  const commands = takeAccepted(
    parts.commands,
    CLAUDE_MD_LIMITS.commands,
    ({ purpose, run }) => {
      const cleaned = cleanSentence(purpose, CLAUDE_MD_LIMITS.purposeLength);
      return cleaned !== null && isPlainCommand(run)
        ? { purpose: cleaned, run }
        : null;
    },
  );
  const conventions = takeAccepted(
    parts.conventions,
    CLAUDE_MD_LIMITS.conventions,
    (sentence) => cleanSentence(sentence, CLAUDE_MD_LIMITS.conventionLength),
  );
  if (commands.length === 0 && conventions.length === 0) return null;
  const folders = trackedFolders(paths);
  const pointers = takeAccepted(
    parts.pointers,
    CLAUDE_MD_LIMITS.pointers,
    ({ path, about }) => {
      const cleaned = cleanSentence(about, CLAUDE_MD_LIMITS.aboutLength);
      const folder = path.endsWith("/") ? path : `${path}/`;
      return cleaned !== null &&
        ALLOWED_TEXT.test(path) &&
        (paths.has(path) || folders.has(folder))
        ? { path, about: cleaned }
        : null;
    },
  );
  return renderClaudeMd(
    { language: parts.language, overview, commands, conventions, pointers },
    repositoryName,
  );
}

const HEADINGS = {
  ja: { commands: "コマンド", conventions: "規約", pointers: "参照先" },
  en: {
    commands: "Commands",
    conventions: "Conventions",
    pointers: "References",
  },
} as const;

/**
 * 確かめた部品を、`CLAUDE.md` の Markdown に組み立てる。
 *
 * 見出しは、`language` が `ja` でなければ英語にする。`overview` が null なら、その段落を出さない。空の節は出さない。`run` と `path` はコードの範囲で包む。
 * 部品は、`finishClaudeMd` が確かめた後のものを渡す。ここでは確かめない。
 *
 * @param parts 確かめた部品。
 * @param repositoryName リポジトリの名前(owner を除く)。
 * @returns 末尾が改行1つの Markdown。
 */
export function renderClaudeMd(
  parts: Omit<ClaudeMdParts, "overview"> & { readonly overview: string | null },
  repositoryName: string,
): string {
  const headings = parts.language === "ja" ? HEADINGS.ja : HEADINGS.en;
  const sections = [`# ${repositoryName}`];
  if (parts.overview !== null) sections.push(parts.overview);
  const section = (heading: string, items: readonly string[]) => {
    if (items.length > 0) {
      sections.push(
        `## ${heading}`,
        items.map((item) => `- ${item}`).join("\n"),
      );
    }
  };
  section(
    headings.commands,
    parts.commands.map(({ purpose, run }) => `${purpose}: ${codeSpan(run)}`),
  );
  section(headings.conventions, parts.conventions);
  section(
    headings.pointers,
    parts.pointers.map(({ path, about }) => `${codeSpan(path)}: ${about}`),
  );
  return `${sections.join("\n\n")}\n`;
}
