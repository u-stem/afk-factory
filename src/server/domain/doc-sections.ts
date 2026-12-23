/** 文書の1つの節。見出しから、次の見出しの手前までである。 */
export type DocSection = {
  /** 節を指す名前。`<文書>#<見出しの名前>` の形で、見出しの前の文だけは `<文書>` である。文書の中で重ならない。 */
  readonly id: string;
  /** 文書。`docs/` から後ろのパス(`reference/cli.md` など)。 */
  readonly file: string;
  /** 文書の題から、この節の見出しまでの並び。 */
  readonly trail: readonly string[];
  /** 見出しの深さ。見出しの前の文は 0。 */
  readonly level: number;
  /** リンクの `#` の後ろに取る名前。見出しの前の文は空。 */
  readonly anchor: string;
  /** 見出しの行を除いた本文。 */
  readonly body: string;
};

/** 節を探した結果。本文は、当たった所の前後だけを持つ。 */
export type DocHit = {
  readonly id: string;
  readonly heading: string;
  readonly excerpt: string;
};

/** 探すときと、読むときの長さと件数の上限。 */
export const DOC_LIMITS = {
  /** 1回の検索で返す節の数。 */
  hits: 8,
  /** 抜粋の長さ(コードポイントの数)。 */
  excerpt: 200,
  /** 1つの節の本文の長さ(コードポイントの数)。 */
  body: 12_000,
} as const;

// 抜粋で、当たった語より前に残す長さ(コードポイントの数)。
const EXCERPT_LEAD = 60;

const FENCE = /^\s*(```|~~~)/;

const HEADING = /^(#{1,3}) (.+)$/;

/**
 * 見出しが、リンクの `#` の後ろに取る名前を作る。
 *
 * GitHub と同じ規則である。画面の `headingAnchor`(`src/client/features/docs/lib/doc-text.ts`)と同じ答えになることを、テストが確かめる。
 *
 * @param heading 見出しの文字。バッククォートを含んでよい。
 */
export function docHeadingAnchor(heading: string): string {
  return heading
    .replaceAll("`", "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replaceAll(" ", "-");
}

// 同じ名前の見出しには、GitHub と同じに、2つ目から番号を付ける。
function uniqueAnchor(anchor: string, seen: Map<string, number>): string {
  const count = seen.get(anchor) ?? 0;
  seen.set(anchor, count + 1);
  return count === 0 ? anchor : `${anchor}-${count}`;
}

/**
 * Markdown の文書を、`#` から `###` の見出しで節に分ける。
 *
 * 囲みコードの中の `#` は、見出しにしない。`####` より深い見出しは、節の本文に残す。
 *
 * @param file 文書。`docs/` から後ろのパス。
 * @param markdown 文書の全文。
 * @returns 文書の順の節。本文のない節も含む。見出しの前の文は、空でなければ、最初の節になる。
 */
export function splitDocSections(
  file: string,
  markdown: string,
): readonly DocSection[] {
  const sections: DocSection[] = [];
  const seen = new Map<string, number>();
  let trail: readonly string[] = [];
  let level = 0;
  let anchor = "";
  let lines: string[] = [];
  let fenced = false;
  const close = () => {
    const body = lines.join("\n").trim();
    if (level === 0 && body === "") return;
    const id = level === 0 ? file : `${file}#${anchor}`;
    sections.push({ id, file, trail, level, anchor, body });
  };
  for (const line of markdown.split("\n")) {
    if (FENCE.test(line)) fenced = !fenced;
    const match = fenced ? null : HEADING.exec(line);
    const [, marks = "", text = ""] = match ?? [];
    if (match === null) {
      lines.push(line);
      continue;
    }
    close();
    const heading = text.replaceAll("`", "");
    level = marks.length;
    trail = [...trail.slice(0, level - 1), heading];
    anchor = uniqueAnchor(docHeadingAnchor(heading), seen);
    lines = [];
  }
  close();
  return sections;
}

function wordsOf(query: string): readonly string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
}

/**
 * 語をすべて含む節を探す。
 *
 * 空白(全角を含む)で区切った語を、見出しの並びか本文に、すべて含むものを出す。大文字と小文字は区別しない。
 * 節の見出しに当たる語が多いものを先に並べ、同じ数なら、渡した順のままにする。
 *
 * @param sections 探す節。
 * @param query 探す語。空か空白だけなら、何も返さない。
 * @returns 当たった節。`DOC_LIMITS.hits` 件まで。
 */
export function searchDocSections(
  sections: readonly DocSection[],
  query: string,
): readonly DocHit[] {
  const words = wordsOf(query);
  if (words.length === 0) return [];
  return sections
    .flatMap((section) => {
      const text = `${section.trail.join("\n")}\n${section.body}`.toLowerCase();
      if (!words.every((word) => text.includes(word))) return [];
      const own = (section.trail.at(-1) ?? "").toLowerCase();
      const inHeading = words.filter((word) => own.includes(word)).length;
      return [{ section, inHeading }];
    })
    .toSorted((a, b) => b.inHeading - a.inHeading)
    .slice(0, DOC_LIMITS.hits)
    .map(({ section }) => ({
      id: section.id,
      heading: section.trail.join(" > "),
      excerpt: excerptOf(section.body, words),
    }));
}

// 本文のうち、最初に当たった語の前後を、1行にして返す。本文に当たらなければ、頭から返す。
function excerptOf(body: string, words: readonly string[]): string {
  const line = body.replace(/\s+/g, " ");
  const lower = line.toLowerCase();
  const found = words
    .map((word) => lower.indexOf(word))
    .filter((index) => index !== -1);
  const at = found.length === 0 ? 0 : Math.min(...found);
  // 位置は UTF-16 の単位なので、コードポイントの数に直してから切る。
  const before = Array.from(line.slice(0, at)).length;
  const points = Array.from(line);
  const start = Math.max(0, before - EXCERPT_LEAD);
  const end = start + DOC_LIMITS.excerpt;
  const head = start === 0 ? "" : "…";
  const tail = end >= points.length ? "" : "…";
  return `${head}${points.slice(start, end).join("")}${tail}`;
}
