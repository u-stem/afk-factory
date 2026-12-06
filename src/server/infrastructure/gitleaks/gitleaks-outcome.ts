import { z } from "zod";

import type { LeakScanResult } from "@/server/application/ports/leak-scanner";
import type { CommitLeakFinding } from "@/server/domain/leak-findings";
import { CANARY_RULE_ID } from "@/server/infrastructure/gitleaks/text-batch";

/** 見つかったときに gitleaks を終わらせる終了コード。gitleaks は誤りでも 1 で終わるので、分ける。 */
export const LEAKS_FOUND_EXIT_CODE = 42;

// 失敗の詳細に残す、標準エラーの末尾の長さ(文字数)。
const STDERR_TAIL_LIMIT = 2000;

// 値を持つ欄(`Secret`、`Match`、`Line`)は読まない。z.object は、書いていない欄を落とす。
const gitReportSchema = z.array(
  z.object({
    RuleID: z.string(),
    File: z.string(),
    StartLine: z.number().int(),
    Commit: z.string(),
  }),
);

// 文の走査の報告は、ルールと行だけを読む。ファイルはファクトリーが書いた入力のファイルで、コミットは空になる。
const textReportSchema = z.array(
  z.object({
    RuleID: z.string(),
    StartLine: z.number().int(),
  }),
);

/** 文の走査で見つかったもの1件。行は、gitleaks に渡した入力の中の行(1 から数える)。 */
export type TextHit = { readonly rule: string; readonly line: number };

function parseJson(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseGitReport(
  text: string | undefined,
): CommitLeakFinding[] | undefined {
  const parsed = gitReportSchema.safeParse(parseJson(text));
  return parsed.success
    ? parsed.data.map((entry) => ({
        kind: "file",
        rule: entry.RuleID,
        file: entry.File,
        line: entry.StartLine,
        commit: entry.Commit,
      }))
    : undefined;
}

function parseTextReport(text: string | undefined): TextHit[] | undefined {
  const parsed = textReportSchema.safeParse(parseJson(text));
  return parsed.success
    ? parsed.data.map((entry) => ({
        rule: entry.RuleID,
        line: entry.StartLine,
      }))
    : undefined;
}

// 失敗の結果。詳細の見出しに、標準エラーの末尾を添える。
function failed(
  head: string,
  stderr: string,
): { readonly kind: "failed"; readonly detail: string } {
  const tail = stderr.trim().slice(-STDERR_TAIL_LIMIT);
  return {
    kind: "failed",
    detail: tail === "" ? head : `${head}\n\n${tail}`,
  };
}

// 終了コード、読んだ見つかったもの、標準エラーから、結果を決める。決め方は `scanOutcome` の JSDoc にある。
function outcome<F>(
  exitCode: number,
  findings: readonly F[] | undefined,
  stderr: string,
): LeakScanResult<F> {
  if (exitCode === 0 || exitCode === LEAKS_FOUND_EXIT_CODE) {
    if (findings !== undefined && findings.length > 0) {
      return { kind: "found", findings };
    }
    if (exitCode === 0 && findings !== undefined && stderr.trim() === "") {
      return { kind: "clean" };
    }
  }
  // 見つかった終了コードの空の報告は、読めなかったのと同じに扱う。
  const unreadable =
    findings === undefined ||
    (exitCode === LEAKS_FOUND_EXIT_CODE && findings.length === 0);
  return failed(
    unreadable
      ? `gitleaks exited with code ${exitCode} without a readable report`
      : `gitleaks exited with code ${exitCode}`,
    stderr,
  );
}

/**
 * gitleaks の終了コード、報告、標準エラーから、走査の結果を決める。
 *
 * 報告に見つかったものがあれば、終了コードが 0 でも見つかったとみなす(安全側)。
 * 見つからなかったとみなすのは、0 で終わり、読める空の報告があり、標準エラーが空のときだけ。
 * gitleaks は、中の git が失敗しても 0 で終わり、誤りを標準エラーに書くため。
 *
 * @param exitCode gitleaks の終了コード。
 * @param report 報告のファイルの文面。書かれていなければ undefined。
 * @param stderr gitleaks の標準エラー。`--log-level error` で動かしたもの。
 * @returns 走査の結果。
 */
export function scanOutcome(
  exitCode: number,
  report: string | undefined,
  stderr: string,
): LeakScanResult<CommitLeakFinding> {
  return outcome(exitCode, parseGitReport(report), stderr);
}

/**
 * 文の走査(見張りの行を置いた入力のファイルを `gitleaks dir` で走査したもの)の終了コード、報告、標準エラーから、走査の結果を決める。
 *
 * 決め方は `scanOutcome` をもとにする。報告からは、ルールと行だけを読む。
 * `scanOutcome` と違い、標準エラーが空でなければ、見つかったものがあっても走査できなかったとみなす。
 * 見張りの当たりは必ずあるので、`scanOutcome` の決め方では、標準エラーの誤りが結果に出ないため。
 * 入力の最初の行と最後の行(`lastLine`)に、見張りのルールが当たっていなければ、入力を飛ばしたとみなす。
 * 見張りの当たりは、見つかったものから外す。見張りだけなら、見つからなかったとみなす。
 *
 * @param exitCode gitleaks の終了コード。
 * @param report 報告のファイルの文面。書かれていなければ undefined。
 * @param stderr gitleaks の標準エラー。`--log-level error` で動かしたもの。
 * @param lastLine 入力の最後の行の番号。1 から数える。
 * @returns 走査の結果。行は、入力の中の行。
 */
export function textOutcome(
  exitCode: number,
  report: string | undefined,
  stderr: string,
  lastLine: number,
): LeakScanResult<TextHit> {
  const result = outcome(exitCode, parseTextReport(report), stderr);
  if (result.kind === "failed") return result;
  if (stderr.trim() !== "") {
    return failed(`gitleaks exited with code ${exitCode}`, stderr);
  }
  const hits = result.kind === "found" ? result.findings : [];
  const canaryLines = hits
    .filter((hit) => hit.rule === CANARY_RULE_ID)
    .map((hit) => hit.line);
  if (!canaryLines.includes(1) || !canaryLines.includes(lastLine)) {
    return {
      kind: "failed",
      detail: "gitleaks skipped part of the text to scan",
    };
  }
  const findings = hits.filter((hit) => hit.rule !== CANARY_RULE_ID);
  return findings.length === 0
    ? { kind: "clean" }
    : { kind: "found", findings };
}
