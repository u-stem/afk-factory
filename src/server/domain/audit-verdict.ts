import type { AuditSighting } from "@/server/domain/audit-attribution";
import type { InvestigationReport } from "@/server/domain/investigation";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";

/** 監査の結論が、指摘がないときに始まる語。監査の頼みの文と、自動で完了にする判定(`isCleanAudit`)の唯一の元である。 */
export const AUDIT_VERDICT_CLEAN = "問題なし";

/** 監査の結論が、指摘があるときに始まる語。 */
export const AUDIT_VERDICT_FOUND = "指摘あり";

/** 監査の指摘の「直す所」の語のうち、ファクトリーの側だけを直すもの。頼みの文の語の一覧(`AUDIT_FIX_TARGETS`)の、唯一の元である。 */
export const AUDIT_FIX_TARGET_FACTORY = "ファクトリーの仕組み";

/** 監査の指摘の「直す所」の語のうち、プロダクトのコードだけを直すもの。頼みの文の語の一覧(`AUDIT_FIX_TARGETS`)の、唯一の元である。 */
export const AUDIT_FIX_TARGET_PRODUCT = "プロダクトのコード";

/**
 * 監査の指摘の「防げた段」の語のうち、ファクトリーのどの段も防げなかったもの。
 * 「直す所」がファクトリーの側を含む答えと食い違うので、`isRecordedAudit` は、その指摘を人に回す。頼みの文の語の一覧(`AUDIT_PREVENTABLE_STAGES`)の、唯一の元である。
 */
export const AUDIT_STAGE_NOT_APPLICABLE = "該当なし";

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

// 報告の形が、自動で完了にする判定に使えるか。省いた分がなく、確信度が高か中であること。
function isTrustedForm(report: InvestigationReport): boolean {
  if (report.unstructured || report.truncated) return false;
  return report.confidence === "high" || report.confidence === "medium";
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
  if (!isTrustedForm(report)) return false;
  if (report.findings.length > 0) return false;
  if (!startsWithCleanVerdict(report.conclusion)) return false;
  const conclusion = squeezed(report.conclusion);
  return ![...AUDIT_FINDING_WORDS, ...AUDIT_CONTRAST_WORDS].some((word) =>
    conclusion.includes(word),
  );
}

// 報告のすべての文を、1つの文字列にして、探すために整える。
function everyTextOf(report: InvestigationReport): string {
  return squeezed(
    [
      report.overview,
      report.conclusion,
      report.confidenceReason,
      ...report.findings.flatMap((finding) => [
        finding.title,
        finding.body,
        ...finding.references,
      ]),
      ...report.scope,
      ...report.unverified,
      ...report.nextSteps,
    ].join("\n"),
  );
}

/**
 * 監査の指摘が、すべて記録されて、報告を人が読まなくてよいかを答える。真なら、人の確認を待たずに完了にしてよい。
 *
 * 条件の SSOT は、`docs/factory/pipeline.md` の「指摘のある監査の完了」である。
 * ファクトリーの直し方は提案に、中以上のコードの不具合は不具合の一覧に、別に残る。人は、そちらで決める。
 * 「直す所」と重さは、エージェントが書いた語なので、重大な指摘は、語を信じず、人が読む。
 * 疑わしいときは、人が読む。次のどれかも、外れである。
 * - 重大の印(`【重大】`)が、報告のどこかにある(互換文字を畳み、見えない文字と空白を除いてから探す)
 * - ファクトリーを直す指摘の「防げた段」が「該当なし」である
 * - 指摘の先頭の行の読み方に、疑わしい所がある(`doubtful`)
 * 印でない「重大」の語は、探さない。「重大な問題はない」と書いた報告まで、人に回すためである。
 *
 * @param report 調査の報告。
 * @param reading 報告の指摘から読んだもの。`readAuditFindings` の結果である。
 */
export function isRecordedAudit(
  report: InvestigationReport,
  reading: {
    readonly sightings: readonly FindingAnswer[];
    readonly withoutProposal: readonly FindingAnswer[];
    readonly unreadable: number;
  },
): boolean {
  if (!isTrustedForm(report)) return false;
  if (report.findings.length === 0) return false;
  if (reading.unreadable > 0) return false;
  if (everyTextOf(report).includes(AUDIT_SEVERITY_MARKS[0])) return false;
  // ファクトリーを直す指摘に提案がなければ、報告のほかに残らない。
  if (!reading.withoutProposal.every(isProductOnly)) return false;
  return [...reading.sightings, ...reading.withoutProposal].every(
    (finding) =>
      finding.doubtful !== true &&
      (isProductOnly(finding) || finding.stage !== AUDIT_STAGE_NOT_APPLICABLE),
  );
}

// 判定が見る、指摘の答え。
type FindingAnswer = Pick<AuditSighting, "target" | "stage" | "doubtful">;

function isProductOnly(finding: FindingAnswer): boolean {
  return finding.target === AUDIT_FIX_TARGET_PRODUCT;
}
