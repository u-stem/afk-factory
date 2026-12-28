import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { PostTextPreparer } from "@/server/application/ports/post-text-preparer";
import { withoutImageReferences } from "@/server/domain/image-references";
import { type LocalNames, revealsLocalName } from "@/server/domain/local-names";
import { preparePostPath } from "@/server/domain/post-text";
import type {
  ReviewFinding,
  ReviewReport,
} from "@/server/domain/pull-request-review";

/** レビューの、エージェントが書いた文のすべてを、GitHub に書く文にしたもの(`PostTextPreparer.prepare`)。 */
export type RenderedReviewText = {
  readonly summary: string;
  /** どの文も、書き換えが落ち着いたか。偽なら、止める(`mention_found`)。 */
  readonly settled: boolean;
  readonly stopReason: string | null;
  /** 確かめていないこと。1件が1行。 */
  readonly unverified: readonly string[];
  /** 確かめたこと。1件が1行。 */
  readonly checked: readonly string[];
  /** 指摘ごとの、書く文。報告の指摘と同じ並び。`path` は、この Mac のフォルダを書き換えただけで、`@` は包まない(コードの範囲に入れて書くため)。 */
  readonly findings: readonly {
    readonly label: ReviewFinding["label"];
    readonly depth: ReviewFinding["depth"];
    readonly title: string;
    readonly path: string | null;
    readonly line: number | null;
    readonly body: string;
    /** 確かめたこと。1件が1行。 */
    readonly checked: readonly string[];
  }[];
};

/** 本文の関所が止める理由。 */
export type ReviewTextHold =
  "local_path" | "mention_found" | "leak_found" | "leak_scan_failed";

/** 本文の関所。 */
export type ReviewTextGate = {
  /** エージェントが書いた文を、GitHub に書く文にする。 */
  readonly render: (report: ReviewReport) => RenderedReviewText;
  /**
   * 書く文を関所にかけ、止める理由を返す。止めなければ undefined。
   * 秘密の値の走査を通った文は、`memo` で覚える。同じ文を、次の回に、走査し直さない。
   */
  readonly gate: (
    rendered: RenderedReviewText,
    memo: string,
    raw?: readonly string[],
  ) => Promise<ReviewTextHold | undefined>;
};

/**
 * レビューの文を GitHub に書く前に通す関所を作る。
 *
 * 「レビューの投稿」と、指摘を元のタスクに渡す段が、同じ関所を使う。
 * 書き換えが落ち着かない文(`mention_found`)、書き換えても残るこの Mac のパスと名前(`local_path`)、秘密の値の走査が見つけた値(`leak_found`)を止める。
 * 走査を終えられなかったときは `leak_scan_failed` を返す。止める理由ではなく、後で試し直す印である。
 *
 * @param deps 文を書き換える ports、この Mac の名前、秘密の値の走査。
 * @returns 文を作る関数と、関所の関数。走査を通した文の覚えは、作るたびに別である。
 */
export function createReviewTextGate(deps: {
  readonly markdown: PostTextPreparer;
  readonly local: LocalNames;
  readonly leaks: Pick<LeakScanner, "scanText">;
}): ReviewTextGate {
  // 秘密の値の走査を通した文の覚え。メモリだけに持つ。
  const scanned = new Set<string>();

  // エージェントが書いた文を、GitHub に書く文にする。
  // 組み立てた全文は、読み直さない。文ごとに書き換えるだけで、ほかの文の読み方を変えないためである。
  // - 文と文は、空行か、ファクトリーが書く行で離れる。閉じていない囲みは閉じる
  // - HTML は文字にするので、タグが、ほかの文にまたがらない
  // - `![` は `\![` にするので、別の文の定義が、画像にしない
  // - 返信の枠の印と同じラベルの定義は、文字にする
  // 書き換えが落ち着かなかった文は、`settled` を偽にして、止める。
  function render(report: ReviewReport): RenderedReviewText {
    let settled = true;
    // 題と箇条書きの1項目は、行の途中に置くので、1行の文(`inline`)にする。
    const prose = (
      text: string,
      mode: "block" | "inline" = "block",
    ): string => {
      const prepared = deps.markdown.prepare(text, deps.local, mode);
      settled = settled && prepared.settled;
      return prepared.text;
    };
    const summary = prose(report.summary);
    const stopReason =
      report.stopReason === null ? null : prose(report.stopReason);
    const items = (written: readonly string[]): string[] =>
      written
        .map((item) => prose(item, "inline"))
        .filter((item) => item !== "");
    const unverified = items(report.unverified);
    const checked = items(report.checked);
    const findings = report.findings.map((finding) => {
      // パスは、コードの範囲に入れて書く。`@types/node/…` のような `@` を、包まない。
      const path =
        finding.path === null
          ? ""
          : preparePostPath(withoutImageReferences(finding.path), deps.local);
      return {
        label: finding.label,
        depth: finding.depth,
        title: prose(finding.title, "inline"),
        path: path === "" ? null : path,
        line: path === "" ? null : finding.line,
        body: prose(finding.body),
        checked: items(finding.checked),
      };
    });
    return { summary, settled, stopReason, unverified, checked, findings };
  }

  async function gate(
    rendered: RenderedReviewText,
    memo: string,
    raw: readonly string[] = [],
  ): Promise<ReviewTextHold | undefined> {
    const texts = [
      rendered.summary,
      ...(rendered.stopReason === null ? [] : [rendered.stopReason]),
      ...rendered.unverified,
      ...rendered.checked,
      ...rendered.findings.flatMap((finding) => [
        finding.title,
        finding.body,
        ...finding.checked,
        ...(finding.path === null ? [] : [finding.path]),
      ]),
      ...raw,
    ];
    // 書き換えが落ち着かなかった文は、止める。
    if (!rendered.settled) return "mention_found";
    // この Mac のフォルダは、書き換えた(`PostTextPreparer.prepare`)。それでも、この Mac の名前が残るときは、止める。
    if (texts.some((text) => revealsLocalName(text, deps.local))) {
      return "local_path";
    }
    if (scanned.has(memo)) return undefined;
    const result = await deps.leaks.scanText({
      title: rendered.summary,
      body: texts.join("\n\n"),
      signal: new AbortController().signal,
    });
    if (result.kind === "found") return "leak_found";
    if (result.kind === "failed") return "leak_scan_failed";
    scanned.add(memo);
    return undefined;
  }

  return { render, gate };
}
