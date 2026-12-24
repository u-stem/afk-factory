import type { PrePrReviewFailureReason } from "@/server/domain/pre-pr-review";
import {
  FINDING_LABELS,
  REVIEW_REPORT_LIMITS,
  type ReviewFinding,
  type ReviewReport,
  type ReviewReportDraft,
  type ReviewReportFacts,
  toReviewReport,
} from "@/server/domain/pull-request-review";
import {
  REVIEW_ASPECTS,
  type ReviewAspect,
} from "@/server/domain/review-aspect";
import { toSingleLine } from "@/server/domain/untrusted-text";

/** まとめ役が指摘を落とす理由の長さの上限(コードポイント)。 */
export const DROP_REASON_MAX = 400;

/**
 * まとめ役の答え。形だけを確かめたもので、番号と場所は、まだ見ていない。
 *
 * 番号は、渡した指摘の番号で、1 から数える。指摘の文は書かせない。まとめ役は、指摘を足せない。
 */
export type CoordinationAnswer = {
  /** 全体の概要。 */
  readonly summary: string;
  /** 同じことを言う指摘の組。 */
  readonly merged: readonly {
    /** 残す指摘。 */
    readonly keep: number;
    /** `keep` と同じことを言う、ほかの指摘。 */
    readonly duplicates: readonly number[];
    /** 害が起きる側の観点。 */
    readonly aspect: ReviewAspect | null;
  }[];
  /** 起きないと確かめて、落とす指摘。 */
  readonly dropped: readonly {
    readonly number: number;
    readonly reason: string;
    /** 起きないことを示すコードの場所。 */
    readonly path: string | null;
    readonly line: number | null;
  }[];
};

/** まとめ役が落とした指摘と、その理由。 */
export type DroppedFinding = {
  readonly finding: ReviewFinding;
  readonly reason: string;
  /** 起きないことを示すコードの場所。`must` の指摘は、必ず持つ。 */
  readonly path: string | null;
  readonly line: number | null;
};

/**
 * まとめ役の結果。
 *
 * 終えられなかったときは、読み手の指摘を、まとめずに使う。
 */
export type Coordination =
  | {
      readonly outcome: "finished";
      readonly dropped: readonly DroppedFinding[];
    }
  | { readonly outcome: "failed"; readonly reason: PrePrReviewFailureReason }
  // 残りが足りずに、起こさなかった。
  | { readonly outcome: "not_started" };

const strength = ({ label }: ReviewFinding): number =>
  FINDING_LABELS.indexOf(label);

// 答えたコードの場所のうち、本当にあるもの。なければ undefined。
function existingPlace(
  { path, line }: CoordinationAnswer["dropped"][number],
  lines: ReadonlyMap<string, number>,
): { readonly path: string; readonly line: number } | undefined {
  if (path === null || line === null || !Number.isSafeInteger(line)) {
    return undefined;
  }
  return line >= 1 && line <= (lines.get(path) ?? 0)
    ? { path, line }
    : undefined;
}

// 組の観点。答えた観点が、組の指摘のどれかの観点なら、それにする。違えば、観点の一覧で先にあるものにする。
function aspectOfGroup(
  members: readonly ReviewFinding[],
  answered: ReviewAspect | null,
): ReviewAspect | null {
  const own = members.map(({ aspect }) => aspect);
  return answered !== null && own.includes(answered)
    ? answered
    : (REVIEW_ASPECTS.find((aspect) => own.includes(aspect)) ?? null);
}

/**
 * まとめ役の答えを、読み手の指摘に当てる。
 *
 * まとめ役の答えは、エージェントが書いたものなので、次の決まりに合う分だけを使う。合わない分の指摘は、そのまま残す。
 * - 落とす指摘は、理由を持つ。`must` は、起きないことを示すコードの、本当にあるファイルと行も持つ
 * - 1つの指摘は、1回だけ使う。落とした指摘は、組に入れない
 * - 組は、残す指摘より重い印の指摘があれば、いちばん重い指摘を残す。まとめて、印を軽くしないためである
 *
 * @param findings 読み手の指摘。番号は、並びの 1 から数えた位置である。
 * @param answer まとめ役の答え。
 * @param lines 答えが挙げた場所のファイルの、行の数。ないファイルは持たない。
 * @returns 残す指摘と、落とした指摘。落とした指摘の場所は、本当にあるものだけを残す。
 */
export function applyCoordination(
  findings: readonly ReviewFinding[],
  answer: Pick<CoordinationAnswer, "merged" | "dropped">,
  lines: ReadonlyMap<string, number>,
): {
  readonly findings: readonly ReviewFinding[];
  readonly dropped: readonly DroppedFinding[];
} {
  // 残っている指摘。使った番号を除いていく。
  const left = new Map(findings.map((finding, index) => [index + 1, finding]));
  const dropped = answer.dropped.flatMap((one): readonly DroppedFinding[] => {
    const finding = left.get(one.number);
    const reason = toSingleLine(one.reason, DROP_REASON_MAX);
    if (finding === undefined || one.reason.trim() === "") return [];
    const place = existingPlace(one, lines);
    if (finding.label === "must" && place === undefined) return [];
    left.delete(one.number);
    return [
      {
        finding,
        reason,
        path: place?.path ?? null,
        line: place?.line ?? null,
      },
    ];
  });
  const used = new Set<number>();
  for (const { keep, duplicates, aspect } of answer.merged) {
    const members = [...new Set([keep, ...duplicates])].flatMap((number) => {
      const finding = left.get(number);
      return finding === undefined || used.has(number)
        ? []
        : [{ number, finding }];
    });
    const [first, ...others] = members;
    if (first === undefined || others.length === 0) continue;
    const kept = others.reduce(
      (best, one) =>
        strength(one.finding) < strength(best.finding) ? one : best,
      first,
    );
    for (const { number } of members) {
      if (number !== kept.number) left.delete(number);
      used.add(number);
    }
    left.set(kept.number, {
      ...kept.finding,
      aspect: aspectOfGroup(
        members.map(({ finding }) => finding),
        aspect,
      ),
    });
  }
  return { findings: [...left.values()], dropped };
}

// 読み手ごとの並びから、先頭から1件ずつ順に取る。読み手は、大事なものから並べているためである。同じ文は、1回だけ取る。
function interleaved(
  lists: readonly (readonly string[])[],
  most: number,
): readonly string[] {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  const turns = Array.from({ length: longest }, (_, turn) =>
    lists.flatMap((list) => list.slice(turn, turn + 1)),
  );
  return [...new Set(turns.flat())].slice(0, most);
}

// まとめ役の概要がないときの概要。いつもの読み手の概要に、ほかの読み手の結論を続ける。
function joinedSummary(reports: readonly ReviewReport[]): string {
  const [base, ...others] = reports;
  return [
    base?.summary ?? "",
    ...others.map(
      ({ aspects, summary }) =>
        `${(aspects ?? []).map((aspect) => `\`${aspect}\``).join("、")}: ${summary}`,
    ),
  ].join("\n\n");
}

/**
 * 読み手の報告を、1つの報告にする。
 *
 * 件数と長さの上限は、1人の報告と同じである(`toReviewReport`)。
 * 確かめていないことと、確かめたことは、読み手ごとに大事なものから取る。上限を超えた分は、省いた印(`truncated`)を付けずに落とす。どれも、1人の上限には収まっているためである。
 *
 * @param reports 終えた読み手の報告。1件以上で、先頭は、いつもの読み手のものである。
 * @param coordinated まとめ役が残した指摘と、書いた概要。まとめ役がいないか、終えられなかったときは null で、すべての指摘をそのまま使う。
 * @param facts ファクトリーが決めた事実。
 * @returns 1つの報告。概要が空なら undefined。
 */
export function combineReports(
  reports: readonly ReviewReport[],
  coordinated: {
    readonly summary: string;
    readonly findings: readonly ReviewFinding[];
  } | null,
  facts: ReviewReportFacts,
): ReviewReport | undefined {
  const { unverified, checked } = REVIEW_REPORT_LIMITS;
  const draft: ReviewReportDraft = {
    summary: coordinated?.summary ?? joinedSummary(reports),
    findings:
      coordinated?.findings ?? reports.flatMap(({ findings }) => findings),
    unverified: interleaved(
      reports.map((report) => report.unverified),
      unverified,
    ),
    checked: interleaved(
      reports.map((report) => report.checked),
      checked,
    ),
  };
  const combined = toReviewReport(draft, facts);
  return combined === undefined
    ? undefined
    : {
        ...combined,
        truncated:
          combined.truncated || reports.some(({ truncated }) => truncated),
      };
}
