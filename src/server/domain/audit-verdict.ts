import { AUDIT_STAGE_LINE_LABEL } from "@/server/domain/audit-attribution";
import type { InvestigationReport } from "@/server/domain/investigation";

/** 監査の結論が、指摘がないときに始まる語。監査の頼みの文と、自動で完了にする判定(`isCleanAudit`)の唯一の元である。 */
export const AUDIT_VERDICT_CLEAN = "問題なし";

/** 監査の結論が、指摘があるときに始まる語。 */
export const AUDIT_VERDICT_FOUND = "指摘あり";

/** 監査の指摘の見出しの先頭に書かせる、重さの印。重い順。 */
export const AUDIT_SEVERITY_MARKS = ["【重大】", "【中】", "【軽微】"] as const;

// 語の直後に続いてよい文字。これ以外が続く(「問題なしとは言えません」など)ときは、問題なしと読まない。
// 先頭が「問題なし」でも、読み違えれば、人が見るはずの指摘が、確認なしに完了になるため。
const VERDICT_BOUNDARY = /^[\s。、，．.,:：」』)）]/u;

// 結論の先頭が「問題なし」か。先頭の空白と、開きかっこは読み飛ばす。
function startsWithCleanVerdict(conclusion: string): boolean {
  const rest = conclusion.replace(/^[\s「『(（]+/u, "");
  if (!rest.startsWith(AUDIT_VERDICT_CLEAN)) return false;
  const after = rest.slice(AUDIT_VERDICT_CLEAN.length);
  return after === "" || VERDICT_BOUNDARY.test(after);
}

/**
 * 監査の報告が、「問題なし」かを答える。真なら、人の確認を待たずに完了にしてよい。
 *
 * 次をすべて満たすときだけ真にする。1つでも外れれば、人が読む。
 * - 決まった形の報告で、長さや件数の上限で省いたものがない。省いた分に、指摘があったかもしれないため
 * - 結論が「問題なし」で始まる(`AUDIT_VERDICT_CLEAN`)。直後が語の続き(「問題なしとは…」)なら、満たさない
 * - 調査内容のどの見出しにも、重さの印(`AUDIT_SEVERITY_MARKS`)がない。見出しのどこにあっても、満たさない
 * - 調査内容のどの本文にも、「防げた段」の見出し(`AUDIT_STAGE_LINE_LABEL`)がない。指摘にだけ書かせる語なので、あれば指摘である
 *
 * 「問題なし」の報告にも、見た範囲を示す調査内容は並びうる。印も「防げた段」もないものは、指摘と数えない。
 *
 * @param report 調査の報告。
 */
export function isCleanAudit(report: InvestigationReport): boolean {
  return (
    !report.unstructured &&
    !report.truncated &&
    startsWithCleanVerdict(report.conclusion) &&
    report.findings.every(
      (finding) =>
        !AUDIT_SEVERITY_MARKS.some((mark) => finding.title.includes(mark)) &&
        !finding.body.includes(AUDIT_STAGE_LINE_LABEL),
    )
  );
}
