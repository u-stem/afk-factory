import { z } from "zod";

import type { LeakScanResult } from "@/server/application/ports/leak-scanner";
import type { CommitLeakFinding } from "@/server/domain/leak-findings";

/** 見つかったときに gitleaks を終わらせる終了コード。gitleaks は誤りでも 1 で終わるので、分ける。 */
export const LEAKS_FOUND_EXIT_CODE = 42;

// 失敗の詳細に残す、標準エラーの末尾の長さ(文字数)。
const STDERR_TAIL_LIMIT = 2000;

// 値を持つ欄(`Secret`、`Match`、`Line`)は読まない。z.object は、書いていない欄を落とす。
const reportSchema = z.array(
  z.object({
    RuleID: z.string(),
    File: z.string(),
    StartLine: z.number().int(),
    Commit: z.string(),
  }),
);

function parseReport(
  text: string | undefined,
): CommitLeakFinding[] | undefined {
  if (text === undefined) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = reportSchema.safeParse(json);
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
  const findings = parseReport(report);
  const tail = stderr.trim().slice(-STDERR_TAIL_LIMIT);
  if (exitCode === 0 || exitCode === LEAKS_FOUND_EXIT_CODE) {
    if (findings !== undefined && findings.length > 0) {
      return { kind: "found", findings };
    }
    if (exitCode === 0 && findings !== undefined && tail === "") {
      return { kind: "clean" };
    }
  }
  // 見つかった終了コードの空の報告は、読めなかったのと同じに扱う。
  const unreadable =
    findings === undefined ||
    (exitCode === LEAKS_FOUND_EXIT_CODE && findings.length === 0);
  const head = unreadable
    ? `gitleaks exited with code ${exitCode} without a readable report`
    : `gitleaks exited with code ${exitCode}`;
  return {
    kind: "failed",
    detail: tail === "" ? head : `${head}\n\n${tail}`,
  };
}
