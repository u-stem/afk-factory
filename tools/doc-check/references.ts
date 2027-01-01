/**
 * 文書が名指しする、リポジトリのパス、シンボル、リンクを取り出す。
 *
 * 文書の指す先がコードの変更で消えても、気づけないことを防ぐための検査の部品。
 * 存在の確かめ方は `references.medium.test.ts` にある。
 */

// このリポジトリのパスとみなす、先頭のフォルダ。
const REPOSITORY_FOLDERS = [
  "src/",
  "tools/",
  "docs/",
  "bin/",
  ".github/",
  "templates/",
];

/**
 * このリポジトリの直下にあるファイルのうち、文書が名前で指すもの。
 *
 * ただの単語と区別するため、名前の完全な一致だけをパスとみなす。ファイルを足したり消したりしたら、ここも直す。
 */
export const ROOT_FILES: readonly string[] = [
  ".commitlintrc.json",
  ".dependency-cruiser.cjs",
  ".gitignore",
  ".oxlintrc.json",
  ".textlintrc.desumasu.json",
  ".textlintrc.json",
  "ACCESSIBILITY.md",
  "CLAUDE.md",
  "CONTRIBUTING.md",
  "LICENSE",
  "README.md",
  "SECURITY.md",
  "THIRD_PARTY_NOTICES.txt",
  "bun.lock",
  "bunfig.toml",
  "components.json",
  "drizzle.config.ts",
  "knip.json",
  "knip.production.json",
  "lefthook.yml",
  "mise.toml",
  "package.json",
  "prh-notation.yml",
  "prh.yml",
  "tsconfig.json",
];

// 1つのパスを指さない書き方。ワイルドカード、置き場の名前(`<name>`)、ルートのパラメータ(`/:id`)。
const PLACEHOLDER = /[*<]|\/:/;

// パスの後ろに付く、行の指定(`:12`、`:12-30`、`#L12`、`#L12-L30`)。
const LINE_SUFFIX = /(?::\d+(?:-\d+)?|#L\d+(?:-L?\d+)?)$/;

// 同じ長さのバッククォートで囲んだ文字列。長さの違う並びは、閉じるものとみなさない。
const INLINE_CODE = /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;

// `<パス>` の `<シンボル>` の並び。の の前後の空白は、あってもなくてもよい。
const SYMBOL_REFERENCE = /(?<!`)`([^`\s]+)` ?の ?`([^`\n]+)`/g;

// Markdown のリンクと画像の行き先、HTML の src。行き先の後ろの題(`"title"`)は読まない。
const LINK_TARGET =
  /!?\[[^\]\n]*\]\(([^)\s]+)(?:\s+"[^"\n]*")?\)|\bsrc="([^"\n]+)"/g;

// 見出しの行。
const HEADING = /^#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/;

/** 文書が、あるファイルの中のシンボルを指している。 */
export type SymbolReference = {
  readonly path: string;
  readonly symbol: string;
};

/** 文書の中の、相対のリンクの行き先。 */
export type LinkReference = {
  /** 文書のあるフォルダからのパス。同じ文書の見出しへのリンクなら空。 */
  readonly target: string;
  /** `#` の後ろ。ないときは undefined。 */
  readonly anchor: string | undefined;
};

// フェンス付きのコードブロックの行を、空の行にする。
// 閉じるフェンスは、開いたものと同じ文字で、同じかそれ以上の長さ。閉じないときは、文書の終わりまでが中。
export function withoutFences(markdown: string): string {
  let open: { readonly char: string; readonly length: number } | undefined;
  return markdown
    .split("\n")
    .map((line) => {
      if (open === undefined) {
        const start = /^[ \t]*(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(line);
        const fence = start?.[1] ?? start?.[2];
        if (fence === undefined) return line;
        open = { char: fence.charAt(0), length: fence.length };
        return "";
      }
      const close = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (
        close !== undefined &&
        close.charAt(0) === open.char &&
        close.length >= open.length
      ) {
        open = undefined;
      }
      return "";
    })
    .join("\n");
}

// コードの文字列を、前後の空白1つを除いて返す。空白だけのときは、そのまま。
function codeText(raw: string): string {
  return raw.length > 2 && raw.startsWith(" ") && raw.endsWith(" ")
    ? raw.slice(1, -1)
    : raw;
}

// インラインコードの中身を、文書の順に返す。
export function inlineCodes(markdown: string): string[] {
  return Array.from(markdown.matchAll(INLINE_CODE)).flatMap((match) =>
    match[2] === undefined ? [] : [codeText(match[2])],
  );
}

// このリポジトリの1つのパスなら、行の指定を除いて返す。コマンド、置き場の名前、ほかのものは undefined。
function repositoryPath(code: string): string | undefined {
  if (/\s/.test(code) || PLACEHOLDER.test(code)) return undefined;
  const path = code.replace(LINE_SUFFIX, "");
  const known =
    ROOT_FILES.includes(path) ||
    REPOSITORY_FOLDERS.some((folder) => path.startsWith(folder));
  return known ? path : undefined;
}

/**
 * 文書の中で、バッククォートで囲んだリポジトリのパスを、文書の順に返す。
 *
 * 置き場の名前やワイルドカードを含むパスと、コードブロックの中は返さない。
 * パスの後ろの行の指定(`:12`、`#L12`)は除く。
 *
 * @param markdown 文書の本文。
 * @returns 先頭が `src/`、`tools/`、`docs/`、`bin/`、`.github/` のパスと、`ROOT_FILES` の名前。
 */
export function pathReferences(markdown: string): string[] {
  return inlineCodes(withoutFences(markdown)).flatMap((code) => {
    const path = repositoryPath(code);
    return path === undefined ? [] : [path];
  });
}

/**
 * 文書の中で、`` `<パス>` の `<シンボル>` `` の形で、ファイルの中のシンボルを指している箇所を返す。
 *
 * @param markdown 文書の本文。
 * @returns パスがリポジトリのパスの箇所だけ。文書の順。シンボルの後ろの `()` は除く。
 */
export function symbolReferences(markdown: string): SymbolReference[] {
  return Array.from(withoutFences(markdown).matchAll(SYMBOL_REFERENCE)).flatMap(
    (match) => {
      const path =
        match[1] === undefined ? undefined : repositoryPath(match[1]);
      const symbol = match[2]?.replace(/\(\)$/, "");
      return path !== undefined && symbol !== undefined
        ? [{ path, symbol }]
        : [];
    },
  );
}

/**
 * ファイルの中身に、シンボルがあるかを返す。
 *
 * 識別子の形のシンボルは、語として一致したときだけ「ある」とする。名前が長い別の識別子の一部に当たっても、ないものとみなすため。
 *
 * @param code ファイルの中身。
 * @param symbol 探すシンボル。
 */
export function containsSymbol(code: string, symbol: string): boolean {
  if (!/^[A-Za-z_$][\w$]*$/.test(symbol)) return code.includes(symbol);
  const escaped = symbol.replaceAll("$", String.raw`\$`);
  return new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`).test(code);
}

/**
 * 文書の中の、相対のリンクと画像の行き先を、文書の順に返す。
 *
 * URL(`https:` など)、`/` で始まる行き先、コードの中は返さない。
 *
 * @param markdown 文書の本文。
 * @returns 行き先のパスと、`#` の後ろ。
 */
export function linkReferences(markdown: string): LinkReference[] {
  const text = withoutFences(markdown).replace(INLINE_CODE, "");
  return Array.from(text.matchAll(LINK_TARGET)).flatMap((match) => {
    const raw = match[1] ?? match[2];
    if (raw === undefined) return [];
    if (raw.startsWith("/") || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw)) return [];
    const hash = raw.indexOf("#");
    return [
      hash < 0
        ? { target: raw, anchor: undefined }
        : { target: raw.slice(0, hash), anchor: raw.slice(hash + 1) },
    ];
  });
}

/**
 * 文書の見出しが、リンクの `#` の後ろに取る名前を、文書の順に返す。
 *
 * GitHub と同じ規則で作る。小文字にし、文字、数字、ハイフン、アンダースコア、空白以外を除き、空白をハイフンにする。
 * 同じ名前の見出しには、2つ目から `-1`、`-2` を付ける。
 *
 * @param markdown 文書の本文。
 */
export function headingAnchors(markdown: string): string[] {
  const seen = new Map<string, number>();
  return withoutFences(markdown)
    .split("\n")
    .flatMap((line) => {
      const title = HEADING.exec(line)?.[1];
      if (title === undefined) return [];
      const base = title
        .replaceAll("`", "")
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
        .replaceAll(" ", "-");
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      return [count === 0 ? base : `${base}-${count}`];
    });
}

// コードの中の `docs/<パス>.md の「見出し」` の形。パスのバッククォートは、あってもなくてもよい。
const SECTION_REFERENCE = /(docs\/[\w/.-]+\.md)`?\s*の\s*「([^」\n]+)」/g;

/** コードのコメントが、文書の見出しを指している。 */
export type SectionReference = {
  readonly path: string;
  readonly heading: string;
};

/**
 * コードの中で、`docs/<パス>.md の「見出し」` の形で、文書の見出しを指している箇所を返す。
 *
 * @param code ファイルの中身。
 * @returns 文書のパスと、見出しの文字。出てきた順。
 */
export function sectionReferences(code: string): SectionReference[] {
  return Array.from(code.matchAll(SECTION_REFERENCE)).flatMap((match) =>
    match[1] === undefined || match[2] === undefined
      ? []
      : [{ path: match[1], heading: match[2].replaceAll("`", "") }],
  );
}

/**
 * 文書の見出しの文字を、文書の順に返す。バッククォートは除く。
 *
 * @param markdown 文書の本文。
 */
export function headingTitles(markdown: string): string[] {
  return withoutFences(markdown)
    .split("\n")
    .flatMap((line) => {
      const title = HEADING.exec(line)?.[1];
      return title === undefined ? [] : [title.replaceAll("`", "")];
    });
}
