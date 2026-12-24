import type { AuditSighting } from "@/server/domain/audit-attribution";
import type { InvestigationReport } from "@/server/domain/investigation";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";

/** 監査の結論が、指摘がないときに始まる語。監査の頼みの文と、自動で完了にする判定(`isCleanAudit`)の唯一の元である。 */
export const AUDIT_VERDICT_CLEAN = "問題なし";

/** 監査の結論が、指摘があるときに始まる語。 */
export const AUDIT_VERDICT_FOUND = "指摘あり";

/**
 * 監査の指摘の「直す所」の語のうち、ファクトリーの側だけを直すもの。
 * 「ファクトリーの側だけの監査」の判定(`isFactoryOnlyAudit`)と、頼みの文の語の一覧(`AUDIT_FIX_TARGETS`)の、唯一の元である。
 */
export const AUDIT_FIX_TARGET_FACTORY = "ファクトリーの仕組み";

/**
 * 監査の指摘の「防げた段」の語のうち、ファクトリーのどの段も防げなかったもの。
 * 「直す所」がファクトリーの側という答えと食い違うので、`isFactoryOnlyAudit` は、この語の指摘を人に回す。頼みの文の語の一覧(`AUDIT_PREVENTABLE_STAGES`)の、唯一の元である。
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

// 重さが重大であることを言う語。重さの印(`AUDIT_SEVERITY_MARKS`)の1つ目の中の語である。
const AUDIT_CRITICAL_WORD = "重大";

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
 * 監査の報告が、ファクトリーの側の指摘だけで、すべてが改善案に結び付いたかを答える。真なら、人の確認を待たずに完了にしてよい。
 *
 * 条件の SSOT は、`docs/factory/pipeline.md` の「ファクトリー側だけの監査の完了」である。
 * 「直す所」はエージェントが書いた語なので、重大な指摘は、語を信じず、人が読む。
 * 疑わしいときは、人が読む。次のどれかも、外れである。
 * - 「重大」の語が、報告のどこかにある(互換文字を畳み、見えない文字と空白を除いてから探す)
 * - 指摘の「防げた段」が「該当なし」である
 * - 指摘の先頭の行の読み方に、疑わしい所がある(`doubtful`)
 * 結論の文は、「重大」の語のほかは読まない。指摘の形と、案への結び付きで決める。
 *
 * @param report 調査の報告。
 * @param reading 報告の指摘から読んだ、案に結び付いた指摘(`sightings`)と、読めなかった指摘の数(`unreadable`)。`readAuditFindings` の結果である。
 */
export function isFactoryOnlyAudit(
  report: InvestigationReport,
  reading: {
    readonly sightings: readonly Pick<
      AuditSighting,
      "severity" | "target" | "stage" | "doubtful"
    >[];
    readonly unreadable: number;
  },
): boolean {
  if (!isTrustedForm(report)) return false;
  if (report.findings.length === 0) return false;
  if (reading.unreadable > 0) return false;
  // 「なし」の指摘と、新しい案の上限を超えた指摘は、案に結び付かない。結び付いた数が、指摘の数に届かない。
  if (reading.sightings.length !== report.findings.length) return false;
  if (everyTextOf(report).includes(AUDIT_CRITICAL_WORD)) return false;
  return reading.sightings.every(
    (sighting) =>
      sighting.target === AUDIT_FIX_TARGET_FACTORY &&
      sighting.severity !== "critical" &&
      sighting.stage !== AUDIT_STAGE_NOT_APPLICABLE &&
      sighting.doubtful !== true,
  );
}
