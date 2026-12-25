import { z } from "zod";

import type { Updater } from "@/server/application/ports/updater";
import type { ReturnedFailure } from "@/server/domain/internal-error";
import { isReleaseTag } from "@/server/domain/release-tag";
import {
  UPDATE_BLOCKERS,
  type UpdateObservation,
} from "@/server/domain/update-status";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommand } from "@/server/infrastructure/process/spawn-command";

// 報告の形の版。`src/cli/service/update-report.ts` の `UPDATE_REPORT_FORMAT` の写しで、
// CLI の出力をこの読み方に通して、食い違いを見つける(`afkctl-updater.small.test.ts`)。
const REPORT_FORMAT = 1;

// 報告の大きさの上限(バイト)。1行の小さな JSON なので、これを超える出力は読まない。
const MAX_REPORT_BYTES = 16 * 1024;

// 確かめられなかった理由の種類。
type ReleaseCheckFailure = Extract<ReturnedFailure, `release_${string}`>;

const commit = z.string().min(1);

// `afkctl update --check --json` の標準出力。CLI のコードは import せず、形をここに写す。
const Report = z.object({
  format: z.literal(REPORT_FORMAT),
  service: z.object({ port: z.number().int() }).nullable(),
  head: z.object({ tag: z.string().nullable(), commit }).nullable(),
  latest: z.object({ tag: z.string().refine(isReleaseTag), commit }).nullable(),
  update: z.boolean(),
  blocker: z.enum(UPDATE_BLOCKERS).nullable(),
});

// 報告から、確かめた結果を決める。サービスでなければ、ほかの欄は見ない。
// 欄の組み合わせが合わないとき(更新があるのに、更新先がないなど)は、読めない報告として undefined にする。
function observationOf(
  report: z.infer<typeof Report>,
): UpdateObservation | undefined {
  if (report.service === null) return { kind: "not-service" };
  if (!report.update) {
    return report.blocker === null && report.head !== null
      ? { kind: "current", head: report.head }
      : undefined;
  }
  if (report.latest === null) return undefined;
  return {
    kind: "available",
    tag: report.latest.tag,
    blocker: report.blocker,
  };
}

/**
 * `afkctl update --check --json` の標準出力を、確かめた結果として読む。
 *
 * @param stdout 標準出力の全体。
 * @returns 確かめた結果。JSON でないとき、形が合わないとき、知らない形の版のとき、欄の組み合わせが合わないときは undefined。
 */
export function parseUpdateReport(
  stdout: string,
): UpdateObservation | undefined {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const parsed = Report.safeParse(json);
  return parsed.success ? observationOf(parsed.data) : undefined;
}

/**
 * 自分のチェックアウトの `bin/afkctl` を子のプロセスで動かして、新しい版を確かめる実装を作る。
 *
 * 動かすのは `afkctl update --check --json --server-pid <このサーバーの pid>` だけである。
 * 選ぶ規則は CLI にあり、ここには書かない。報告を読むだけである。
 * `afkctl` は、自分がサービスの pid と違えば、git も gh も呼ばず、サービスではないと答える。
 * 子は自分のプロセスグループで動き、時間切れと、`registry` の `stopAll` で、孫まで止まる。
 * 子は作業として数えない(`background`)。読むだけなので、更新や再起動を、待たせず、断らせない。
 * 失敗(起動できない、時間切れ、終了コードが 0 でない、読めない報告)は、投げずに undefined にして、理由を `log` に1行出す。
 *
 * @param options `afkctl` は実行ファイルの絶対パス。`cwd` はチェックアウトの絶対パス。
 *   `env` は子に渡す環境変数のすべて。`pid` はこのサーバーの pid。`timeoutMs` は1回を諦めるまでのミリ秒。
 *   `registry` は子の止め方を登録する先。`log` は失敗の理由の出し先。
 *   `onFailure` は、失敗の種類を渡す先。同じ理由のログを抑えた回でも、毎回渡す。
 */
export function createAfkctlUpdater(options: {
  readonly afkctl: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly pid: number;
  readonly timeoutMs: number;
  readonly registry: ProcessRegistry;
  readonly log: (message: string) => void;
  readonly onFailure: (kind: ReleaseCheckFailure) => void;
}): Updater {
  // 最後に記録した失敗の理由。同じ理由を、確かめるたびに記録しないため。確かめられたら、忘れる。
  let lastFailure: string | undefined;
  // 失敗を、理由が前と違うときだけ記録する。種類は、毎回渡す。
  const fail = (kind: ReleaseCheckFailure, reason: string): undefined => {
    options.onFailure(kind);
    if (reason !== lastFailure) options.log(reason);
    lastFailure = reason;
    return undefined;
  };
  return {
    check: async () => {
      const outcome = await runCommand(
        [
          options.afkctl,
          "update",
          "--check",
          "--json",
          "--server-pid",
          String(options.pid),
        ],
        {
          cwd: options.cwd,
          env: options.env,
          timeoutMs: options.timeoutMs,
          maxStdoutBytes: MAX_REPORT_BYTES,
          registry: options.registry,
          // 読むだけの確かめは、作業として数えない。数えると、更新や再起動の前の確かめが、確かめの終わりを待つ。
          background: true,
        },
      );
      if (outcome === undefined) {
        return fail(
          "release_not_finished",
          "The release check did not run or did not finish.",
        );
      }
      if (outcome.exitCode !== 0) {
        // 標準エラーの1行目だけを、理由として記録する。
        const reason = outcome.stderr.trim().split("\n", 1).join("");
        return fail(
          "release_exit",
          `The release check exited with ${outcome.exitCode}: ${reason.slice(0, 200)}`,
        );
      }
      const observation = parseUpdateReport(outcome.stdout);
      if (observation === undefined) {
        return fail(
          "release_unreadable",
          "The release check printed a report that cannot be read.",
        );
      }
      if (lastFailure !== undefined) {
        options.log("The release check works again.");
        lastFailure = undefined;
      }
      return observation;
    },
  };
}
