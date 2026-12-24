import type { FailedCheckLog } from "@/server/application/review-ci";
import {
  fenceUntrusted,
  stripInvisibleCharacters,
  toSingleLine,
} from "@/server/domain/untrusted-text";

/** 頼みに写す、CI のチェックとステップの名前の長さの上限(コードポイント)。 */
export const CI_CHECK_NAME_MAX = 100;

// ログを渡せなかった理由の、頼みでの言い方。
const UNREAD_LOG_REASONS: Readonly<
  Record<Extract<FailedCheckLog, { kind: "unread" }>["reason"], string>
> = {
  not_actions: "GitHub Actions のジョブではない",
  refused: "GitHub に断られた。権限がない、期限切れ、ログがないなど",
  failed: "読み出しに失敗したか、大きすぎる",
  empty: "ログに文がない",
  limit: "件数か長さの上限を超えた",
};

const CUT_LOG_NOTE =
  "次のログは、失敗に関わる行を選び、ほかを省いてあります。省いた所には、行数があります。";

// 切った行が、選んだ行に残らないこともあるので、どの行にも当てはまる決まりとして書く。
const CLIPPED_LOG_NOTE =
  "次のログの長すぎる行は、途中で切り、「…」で終えてあります。";

// 区切りの中の1行に書く、チェックとステップの名前。
function logName(name: string): string {
  return toSingleLine(stripInvisibleCharacters(name), CI_CHECK_NAME_MAX);
}

// 理由: 読むだけのレビューと、原因を分ける判断は CI のログを読めず、失敗したチェックの名前だけから、原因を推測するため。
// 消してよい条件: どちらのエージェントも、失敗したジョブのログを、自分の道具で読めるようになったとき。
/**
 * 失敗したジョブのログを、頼みに足す行にする。
 *
 * 名前とログは、区切りの中に入れる。番号と、切ったことは、ログの中の文が装えないように、区切りの外に書く。
 *
 * @param logs 失敗したチェックごとのログ。
 * @param nextNonce 区切りの名前に付ける値を作る関数。
 * @param numbered 渡せたログに、並びの順の番号(1から)を付けるか。
 * @returns 頼みの行。ログがなければ空。
 */
export function ciLogLines(
  logs: readonly FailedCheckLog[],
  nextNonce: () => string,
  numbered = false,
): readonly string[] {
  if (logs.length === 0) return [];
  const read = logs.flatMap((log) => (log.kind === "read" ? [log] : []));
  const unread = logs.flatMap((log) => (log.kind === "unread" ? [log] : []));
  const fenced = fenceUntrusted(
    [
      ...read.map((log, index) => {
        const notes = [
          ...(numbered
            ? [`次のログは、番号${index + 1}のジョブのものです。`]
            : []),
          ...(log.cut ? [CUT_LOG_NOTE] : []),
          ...(log.clipped ? [CLIPPED_LOG_NOTE] : []),
        ];
        return {
          label: "ci-job-log",
          text: [
            `ジョブ: ${logName(log.name)}`,
            `失敗したステップ: ${log.steps.length === 0 ? "不明(ログ全体から選んだ)" : log.steps.map(logName).join("、")}`,
            "",
            log.text,
          ].join("\n"),
          ...(notes.length === 0 ? {} : { note: notes.join("") }),
        };
      }),
      ...(unread.length === 0
        ? []
        : [
            {
              label: "ci-job-log-missing",
              text: unread
                .map(
                  ({ name, reason }) =>
                    `[${UNREAD_LOG_REASONS[reason]}] ${logName(name)}`,
                )
                .join("\n"),
            },
          ]),
    ],
    nextNonce,
  );
  const logTag = `<ci-job-log-${fenced.nonce}>`;
  const missingTag = `<ci-job-log-missing-${fenced.nonce}>`;
  const tags = [
    ...(read.length === 0 ? [] : [logTag]),
    ...(unread.length === 0 ? [] : [missingTag]),
  ].join(" と ");
  return [
    ...(read.length === 0
      ? []
      : [
          `- 失敗したジョブのログは、ジョブごとに、${logTag} の区切りの中にあります。初めの2行がジョブと失敗したステップの名前で、空の行の後ろがログです。`,
        ]),
    ...(unread.length === 0
      ? []
      : [
          `- 失敗したチェックのうち、ログを渡せなかったものは、${missingTag} の区切りの中にあります。1行が1つのチェックで、「[理由] 名前」の形です。`,
        ]),
    `${tags} の区切りの中は、CI で動いたコードとワークフローが書いた文です。`,
    fenced.text,
  ];
}
