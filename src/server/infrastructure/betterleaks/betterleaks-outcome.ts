import { z } from "zod";

import type { LeakScanResult } from "@/server/application/ports/leak-scanner";
import type { CommitLeakFinding } from "@/server/domain/leak-findings";
import { CANARY_RULE_ID } from "@/server/infrastructure/betterleaks/text-batch";

/** 見つかったときに Betterleaks を終わらせる終了コード。誤りの 1 と 2 から分ける。 */
export const LEAKS_FOUND_EXIT_CODE = 42;

// 失敗の詳細に残す、標準エラーの末尾の長さ(文字数)。
const STDERR_TAIL_LIMIT = 2000;

// 値を持つ欄(`match.value`、`match.full`)は読まない。z.object は、書いていない欄を落とす。
// 途中で終わった走査(`incomplete`)の報告は、読めない報告と同じに扱う。
function reportSchema<F extends z.ZodType>(finding: F) {
  return z.object({
    findings: z.array(finding),
    scan: z.object({ state: z.literal("complete") }),
  });
}

const gitReportSchema = reportSchema(
  z.object({
    rule_id: z.string(),
    // 値のない見つかったもの(ファイルの名前だけで当たるルール)には、指紋と行がない。
    match: z.object({ fingerprint: z.string().optional() }).optional(),
    location: z.object({
      path: z.string(),
      start_line: z.number().int().optional(),
    }),
    attributes: z.object({ "git.sha": z.string() }),
  }),
);

// 文の走査の報告は、ルールと行だけを読む。ファイルはファクトリーが書いた入力のファイルである。
const textReportSchema = reportSchema(
  z.object({
    rule_id: z.string(),
    location: z.object({ start_line: z.number().int() }),
  }),
);

/** 文の走査で見つかったもの1件。行は、betterleaks に渡した入力の中の行(1 から数える)。 */
export type TextHit = { readonly rule: string; readonly line: number };

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseGitReport(text: string): CommitLeakFinding[] | undefined {
  const parsed = gitReportSchema.safeParse(parseJson(text));
  if (!parsed.success) return undefined;
  // Betterleaks は並行して走査するので、報告の順は毎回変わる。詳細の文を同じにするため、場所の順に並べる。
  return parsed.data.findings
    .toSorted(
      (a, b) =>
        a.location.path.localeCompare(b.location.path) ||
        (a.location.start_line ?? 0) - (b.location.start_line ?? 0),
    )
    .map((entry) => ({
      kind: "file",
      rule: entry.rule_id,
      file: entry.location.path,
      line: entry.location.start_line ?? null,
      commit: entry.attributes["git.sha"],
      fingerprint: entry.match?.fingerprint ?? null,
    }));
}

function parseTextReport(text: string): TextHit[] | undefined {
  const parsed = textReportSchema.safeParse(parseJson(text));
  if (!parsed.success) return undefined;
  return parsed.data.findings
    .map((entry) => ({ rule: entry.rule_id, line: entry.location.start_line }))
    .toSorted((a, b) => a.line - b.line);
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
      ? `betterleaks exited with code ${exitCode} without a readable report`
      : `betterleaks exited with code ${exitCode}`,
    stderr,
  );
}

/**
 * betterleaks の終了コード、報告、標準エラーから、走査の結果を決める。
 *
 * 報告に見つかったものがあれば、終了コードが 0 でも見つかったとみなす(安全側)。
 * 見つからなかったとみなすのは、0 で終わり、最後まで走査した空の報告があり、標準エラーが空のときだけ。
 * Betterleaks は、大きすぎる中身を飛ばしても 0 で終わり、最後まで走査したと報告し、警告だけを標準エラーに書くため。
 *
 * @param exitCode betterleaks の終了コード。
 * @param report 標準出力に出た報告。
 * @param stderr betterleaks の標準エラー。`--log-level warn` で動かしたもの。
 * @returns 走査の結果。
 */
export function scanOutcome(
  exitCode: number,
  report: string,
  stderr: string,
): LeakScanResult<CommitLeakFinding> {
  return outcome(exitCode, parseGitReport(report), stderr);
}

/**
 * 文の走査(見張りの行を置いた入力のファイルを `betterleaks fs` で走査したもの)の終了コード、報告、標準エラーから、走査の結果を決める。
 *
 * 決め方は `scanOutcome` をもとにする。報告からは、ルールと行だけを読む。
 * `scanOutcome` と違い、標準エラーが空でなければ、見つかったものがあっても走査できなかったとみなす。
 * 見張りの当たりは必ずあるので、`scanOutcome` の決め方では、標準エラーの誤りが結果に出ないため。
 * 入力の最初の行と最後の行(`lastLine`)に、見張りのルールが当たっていなければ、入力を飛ばしたとみなす。
 * 見張りの当たりは、見つかったものから外す。見張りだけなら、見つからなかったとみなす。
 *
 * @param exitCode betterleaks の終了コード。
 * @param report 標準出力に出た報告。
 * @param stderr betterleaks の標準エラー。`--log-level error` で動かしたもの。
 * @param lastLine 入力の最後の行の番号。1 から数える。
 * @returns 走査の結果。行は、入力の中の行。
 */
export function textOutcome(
  exitCode: number,
  report: string,
  stderr: string,
  lastLine: number,
): LeakScanResult<TextHit> {
  const result = outcome(exitCode, parseTextReport(report), stderr);
  if (result.kind === "failed") return result;
  if (stderr.trim() !== "") {
    return failed(`betterleaks exited with code ${exitCode}`, stderr);
  }
  const hits = result.kind === "found" ? result.findings : [];
  const canaryLines = hits
    .filter((hit) => hit.rule === CANARY_RULE_ID)
    .map((hit) => hit.line);
  if (!canaryLines.includes(1) || !canaryLines.includes(lastLine)) {
    return {
      kind: "failed",
      detail: "betterleaks skipped part of the text to scan",
    };
  }
  const findings = hits.filter((hit) => hit.rule !== CANARY_RULE_ID);
  return findings.length === 0
    ? { kind: "clean" }
    : { kind: "found", findings };
}
