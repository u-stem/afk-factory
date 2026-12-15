import type { InvestigationReport } from "@/server/domain/investigation";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";

/** 監査の結論が、指摘がないときに始まる語。監査の頼みの文と、自動で完了にする判定(`isCleanAudit`)の唯一の元である。 */
export const AUDIT_VERDICT_CLEAN = "問題なし";

/** 監査の結論が、指摘があるときに始まる語。 */
export const AUDIT_VERDICT_FOUND = "指摘あり";

/** 監査の指摘の見出しの先頭に書かせる、重さの印。重い順。 */
export const AUDIT_SEVERITY_MARKS = ["【重大】", "【中】", "【軽微】"] as const;

/**
 * 「問題なし」の結論の中にあれば、指摘が混ざっているとみなす語。重さの印の語を含む。
 * 「中」だけは、ふつうの語に紛れるので、印の形(`【中】`)で探す。
 */
export const AUDIT_FINDING_WORDS = [
  AUDIT_VERDICT_FOUND,
  "重大",
  "軽微",
  "【中】",
] as const;

/** 「問題なし」の結論の中にあれば、後ろに条件や例外が続くとみなす語。逆接である。 */
export const AUDIT_CONTRAST_WORDS = [
  "ただし",
  "しかし",
  "ものの",
  "一方で",
] as const;

// 語の直後に続いてよい文字。これ以外が続く(「問題なしとは言えません」など)ときは、問題なしと読まない。
const VERDICT_BOUNDARY = /^[\s。、，．.,:：」』)）]/u;

// 結論の先頭が「問題なし」か。先頭の空白と、開きかっこは読み飛ばす。
function startsWithCleanVerdict(conclusion: string): boolean {
  const rest = conclusion.replace(/^[\s「『(（]+/u, "");
  if (!rest.startsWith(AUDIT_VERDICT_CLEAN)) return false;
  const after = rest.slice(AUDIT_VERDICT_CLEAN.length);
  return after === "" || VERDICT_BOUNDARY.test(after);
}

// 語を探すために、結論を整える。互換文字を畳み(NFKC)、見えない文字と空白を除く。語の途中に挟んだ文字で、探索を逃れさせないため。
function squeezed(text: string): string {
  return stripInvisibleCharacters(text.normalize("NFKC")).replace(/\s+/gu, "");
}

/**
 * 監査の報告が、「問題なし」かを答える。真なら、人の確認を待たずに完了にしてよい。
 *
 * 条件の SSOT は、`docs/factory/pipeline.md` の「問題なしの監査の完了」である。
 * 否定の語を探すのではなく、報告の形が空であることを求める。1つでも外れれば、人が読む。
 *
 * @param report 調査の報告。
 */
export function isCleanAudit(report: InvestigationReport): boolean {
  if (report.unstructured || report.truncated) return false;
  if (report.findings.length > 0) return false;
  if (report.confidence !== "high" && report.confidence !== "medium") {
    return false;
  }
  if (!startsWithCleanVerdict(report.conclusion)) return false;
  const conclusion = squeezed(report.conclusion);
  return ![...AUDIT_FINDING_WORDS, ...AUDIT_CONTRAST_WORDS].some((word) =>
    conclusion.includes(word),
  );
}
