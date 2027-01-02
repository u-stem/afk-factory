import {
  type ChangeRequestEntryKind,
  type ChangeRequestReply,
  FALLBACK_FIX_REPLY_BODY,
  isCiEntryKind,
  saysFixed,
} from "@/server/domain/change-request";
import {
  SUBMODULE_MODE,
  SYMLINK_MODE,
  type TreeChange,
} from "@/server/domain/ci-files";
import { codeKindOf } from "@/server/domain/code-kind";
import {
  type ConsentedPush,
  isLinkedByPushes,
} from "@/server/domain/consented-push-chain";
import {
  findingStateReason,
  findingSwitchReason,
} from "@/server/domain/finding-fix-eligibility";
import { isOneOf } from "@/server/domain/is-one-of";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import {
  completedFindingCount,
  type FindingLabel,
  type ReviewMode,
  type ReviewReport,
  SETTLING_VERDICTS,
} from "@/server/domain/pull-request-review";
import { isCheckedTestFile, type TestScan } from "@/server/domain/review-flags";
import { canHoldSkipMarker } from "@/server/domain/test-skip-markers";
import {
  ENDED_ORIGIN_STATUSES,
  type WorkItemStatus,
} from "@/server/domain/work-item";

/**
 * 修正の実行が push した後の再レビューを、始めなかった理由。判断の記録(`review_handoffs.fix_rereview_outcome`)に書き、画面が一行の文にする。
 *
 * - `before_fix_rereview`: 修正の後の再レビューを始める機能の前に、指摘を渡したレビューである
 * - `setting_off`: 設定の「指摘の自動修正」が切れている
 * - `review_closed`: レビューのタスクが、完了か中止になった
 * - `review_superseded`: 指摘を書いたレビューが、レビューのタスクのいちばん新しい実行でなくなったか、PR の今のレビューのタスクでなくなった
 * - `origin_ended`: 元のタスクが、完了、中止、失敗になったか、消えた
 * - `window_expired`: 修正の実行が終わってから、投稿と同じ期間(`POST_WINDOW_MS`)を過ぎた
 * - `pull_request_unreadable`: GitHub が PR を返さない(見つからない、権限がない)
 * - `pull_request_closed`: PR が、閉じられたか、マージされた
 * - `label_missing`: レビューを頼んだラベルが、PR から外された
 * - `label_not_yours`: ラベルを付けたのが、利用者でないと確かめられた
 * - `head_moved`: PR の先頭が、修正の実行が push したコミットと違い、ファクトリーの衝突の解消だけで進んだ先でもない
 * - `approved`: PR が承認済みである
 * - `auto_merge`: PR に自動マージが設定されている
 *
 * 次の場合は、理由を書かずに、次の回にもう一度判断する(`window_expired` までの間)。
 * - 「PR のレビュー」が切れている
 * - レビューのタスクが、確認待ちになっていない(実行中、着手待ち、失敗など)
 * - ラベルを付けた人を、確かめられない
 * - PR の承認と自動マージを、読めない
 * - PR を、GitHub から読めなかった
 */
export const FIX_REREVIEW_REFUSALS = [
  "before_fix_rereview",
  "setting_off",
  "review_closed",
  "review_superseded",
  "origin_ended",
  "window_expired",
  "pull_request_unreadable",
  "pull_request_closed",
  "label_missing",
  "label_not_yours",
  "head_moved",
  "approved",
  "auto_merge",
] as const;

/** 修正の後の再レビューを始めなかった理由(`FIX_REREVIEW_REFUSALS`)。 */
export type FixRereviewRefusal = (typeof FIX_REREVIEW_REFUSALS)[number];

/**
 * 修正の後の再レビューを、決めずに待っている理由。画面が、状況の行に出す。
 *
 * - `label_unverified`: ラベルを付けた人を、まだ確かめられていない
 * - `state_unreadable`: PR の承認と自動マージを、まだ読めていない
 */
export type FixRereviewWaitReason = "label_unverified" | "state_unreadable";

/** 決めずに待つ答え。理由を持つ待ちは、`wait_` を前に付ける。「PR のレビュー」が切れている間の待ちは、理由を持たない(`wait`)。 */
export type FixRereviewWait = "wait" | `wait_${FixRereviewWaitReason}`;

/**
 * 修正の後の再レビューの判断。始めたとき(`started`)、始めなかった理由、再レビューを省いてレビューのタスクを完了にしたとき(`nits_fixed`)。
 *
 * `nits_fixed` という名前は、指摘が `nits` だけのときに省いていた頃のものである。今は、直しが軽いときに書く(`canSkipFixRereview`)。保存した値なので、名前を変えない。
 *
 * `nits_fixed` は、始められたのに省いたことなので、始めなかった理由(`FixRereviewRefusal`)とは分ける。タスクが人の確認に残らないためである。
 */
export type FixRereviewOutcome = "started" | "nits_fixed" | FixRereviewRefusal;

/**
 * 値が `FixRereviewOutcome` かを答える。DB の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isFixRereviewOutcome(
  value: string,
): value is FixRereviewOutcome {
  return (
    value === "started" ||
    value === "nits_fixed" ||
    FIX_REREVIEW_REFUSALS.some((refusal) => refusal === value)
  );
}

/** 記録だけから決める、再レビューを始めるかの判断の材料。GitHub は読まない。 */
export type FixRereviewRecordFacts = {
  readonly settings: { readonly reviewFindingFix: boolean };
  /** レビューのタスク(R)の状態。 */
  readonly reviewStatus: WorkItemStatus;
  /** 指摘を書いたレビューが、Rのいちばん新しい実行で、PR の今のレビューのタスクの実行か。 */
  readonly currentReview: boolean;
  /** 修正の実行を持つ、元のタスク(O)の状態。消えていれば null。 */
  readonly originStatus: WorkItemStatus | null;
  /** 修正の実行が終わってから、今までの時間(ミリ秒)。 */
  readonly ageMs: number;
};

/** 記録だけで決めた、再レビューを始めるかの結果。 */
export type FixRereviewVerdict =
  | { readonly kind: "refuse"; readonly reason: FixRereviewRefusal }
  /** まだ決められない。何も書かない。 */
  | { readonly kind: "wait" }
  /** 記録からは始めてよい。GitHub で PR を読んで、続きを確かめる。 */
  | { readonly kind: "read_pull_request" };

/**
 * 修正の実行が push した後に、レビューをもう一度始めるかを、保存した記録から決める。
 *
 * 次の順に確かめ、最初に外れたものを理由にする。理由は、判断の記録に残り、画面が出す。
 * 1. 設定の「指摘の自動修正」が入っている
 * 2. レビューのタスクが、完了も中止もしていない
 * 3. 指摘を書いたレビューが、今のレビューの実行である
 * 4. 元のタスクが、完了、中止、失敗の終わりでなく、消えてもいない
 * 5. 修正の実行が終わってから、投稿と同じ期間(`POST_WINDOW_MS`)を過ぎていない
 * 6. 元のタスクが、確認待ちである。実行中、着手待ち、保留、一時停止、入力待ちの間は、待つ(次の修正が PR の先頭を動かすため)
 * 7. レビューのタスクが、確認待ちである。ほかの状態の間は、待つ
 * 「PR のレビュー」が切れている間は、この判断を流さない(呼ぶ側が止める)。
 *
 * @param facts 記録から読んだ材料。
 * @returns 始めない理由か、待つか、PR を読んで続きを確かめるか。
 */
export function judgeFixRereviewFromRecords(
  facts: FixRereviewRecordFacts,
): FixRereviewVerdict {
  if (!facts.settings.reviewFindingFix) {
    return { kind: "refuse", reason: "setting_off" };
  }
  if (facts.reviewStatus === "done" || facts.reviewStatus === "canceled") {
    return { kind: "refuse", reason: "review_closed" };
  }
  if (!facts.currentReview) {
    return { kind: "refuse", reason: "review_superseded" };
  }
  if (
    facts.originStatus === null ||
    isOneOf(ENDED_ORIGIN_STATUSES, facts.originStatus)
  ) {
    return { kind: "refuse", reason: "origin_ended" };
  }
  if (facts.ageMs > POST_WINDOW_MS) {
    return { kind: "refuse", reason: "window_expired" };
  }
  // 元のタスクが次の修正を動かしている間に始めると、PR の先頭が動いて、読むだけの方式になる。確認待ちに戻るまで待つ。
  if (facts.originStatus !== "in_review") return { kind: "wait" };
  if (facts.reviewStatus !== "reported") return { kind: "wait" };
  return { kind: "read_pull_request" };
}

/**
 * GitHub で読み直した PR から、再レビューを始めてよいかを決める。
 *
 * 設定とラベル(`findingSwitchReason`)と、先頭と承認と自動マージ(`findingStateReason`)は、修正の実行を始める確かめと、同じ関数を使う。
 * 先頭は、レビューした版ではなく、修正の実行が push したコミットと比べる。そこからファクトリーの衝突の解消だけで進んだ先頭は、動いていないものとして扱う(`isLinkedByPushes`)。
 * ラベルを付けた人を確かめられないときと、承認と自動マージを読めないときは、決めずに待つ。待つのは、`window_expired` までである。
 * 待つ理由は、`wait_label_unverified` と `wait_state_unreadable` で返す。画面が、待っている理由を出すため。
 * 「PR のレビュー」が切れているときも、待つ(`wait`)。理由は持たず、何も記録しない。
 *
 * @param input `pullRequest` は読み直した PR。`label` は、ラベルを確かめた結果。`pushedSha` は、修正の実行が push したコミット。`resolutions` は、この PR の、衝突の解消だけの実行の記録。`settings` は、設定の「指摘の自動修正」と「PR のレビュー」。
 * @returns 始めてよければ null。待つなら `wait` か `wait_` で始まる理由。始めなければ理由。
 */
export function judgeFixRereviewFromPullRequest(input: {
  readonly settings: {
    readonly reviewFindingFix: boolean;
    readonly pullRequestReview: boolean;
  };
  readonly pullRequest:
    | { readonly state: "closed" | "merged" }
    | {
        readonly state: "open";
        /** PR の先頭。読めなければ null。 */
        readonly headSha: string | null;
        /** 承認済みか。読めなければ null。 */
        readonly approved: boolean | null;
        /** 自動マージが設定されているか。読めなければ null。 */
        readonly autoMerge: boolean | null;
      }
    | null;
  readonly label:
    "trusted" | "label_missing" | "label_not_yours" | "label_unverified";
  readonly pushedSha: string;
  readonly resolutions: readonly ConsentedPush[];
}): FixRereviewRefusal | FixRereviewWait | null {
  if (input.pullRequest === null) return "pull_request_unreadable";
  if (input.pullRequest.state !== "open") return "pull_request_closed";
  const switched = findingSwitchReason({
    findingFixOn: input.settings.reviewFindingFix,
    reviewOn: input.settings.pullRequestReview,
    labelPresent: input.label === "trusted",
  });
  if (switched === "finding_fix_off") return "setting_off";
  if (switched === "review_off") return "wait";
  if (switched === "label_unverified") {
    return input.label === "label_missing" || input.label === "label_not_yours"
      ? input.label
      : "wait_label_unverified";
  }
  const { headSha, approved, autoMerge } = input.pullRequest;
  const linked =
    headSha !== null &&
    isLinkedByPushes(input.pushedSha, headSha, input.resolutions);
  const state = findingStateReason({
    reviewedHeadSha: linked ? headSha : input.pushedSha,
    head: headSha ?? undefined,
    approved,
    autoMerge,
  });
  if (state === "head_moved") return "head_moved";
  if (state === undefined) return null;
  // 承認と自動マージは、読めないだけなら待つ。読めた値で、付いていれば、始めない。
  if (state === "approved") {
    return approved === null ? "wait_state_unreadable" : "approved";
  }
  return autoMerge === null ? "wait_state_unreadable" : "auto_merge";
}

/** 修正の後の再レビューを省いてよいかを決める材料。保存した記録から読む。 */
export type LightFixFacts = {
  /** 指摘を書いたレビューの報告。読み戻せなければ null。 */
  readonly report: ReviewReport | null;
  /** 前のレビューの指摘の件数。前のレビューの結果を渡していないレビューは 0。数えられなければ null。 */
  readonly previousFindingCount: number | null;
  /**
   * 修正の実行が運んだ中身のすべて。
   * `findingIndex` は、このレビューの報告の中での指摘の位置。ほかの中身(人の依頼、コメント、別のレビューの指摘)は null。
   * `answer` は、修正の実行の答え。直した(`fixed`)か、理由を書いて見送った(`declined`)。ほかの答えは null(`lightAnswerOf`)。
   */
  readonly entries: readonly {
    readonly findingIndex: number | null;
    readonly answer: "fixed" | "declined" | null;
  }[];
  /** 修正の実行が、衝突の解消も行ったか、修正の push の後に、解消だけの実行が PR の先頭を進めたか。 */
  readonly resolvedConflict: boolean;
  /** 実行の間に受けたラベルの付け直しが残っているか。 */
  readonly relabelKept: boolean;
};

const LINK_MODES: ReadonlySet<string> = new Set([SYMLINK_MODE, SUBMODULE_MODE]);

/**
 * 直しが変えたのが、文書とテストだけかを答える。
 *
 * コメントだけの変更も、本体のコードのファイルなら当たらない。パスだけでは、コメントだけかを見分けられないためである。
 * テストは、行を足しただけのものに限る。1行でも消したものと、飛ばす書き方を足したか確かめられなかったものは除く。検証を弱めた直しを、見直さずに通さないため。
 * テストの形の名前でも、飛ばす書き方を探せない言語のファイル(`tsconfig.spec.json` など)は、設定かもしれないので除く。
 * 画面を通すテスト(`.e2e.`)は除く。検証が流さないことがあるため。
 * リンクとサブモジュールは除く。中身がパスの形と違いうるため。
 *
 * @param changes レビューした先頭から、修正の実行が push したコミットまでに変わったファイル。
 * @param scan 変わったテストのファイルの中身を読んで確かめた結果。
 * @returns 変わったファイルが1つもないときは偽。何を直したのかが分からないため。
 */
export function changesOnlyDocsAndTests(
  changes: readonly TreeChange[],
  scan: TestScan,
): boolean {
  if (scan.skipped.length > 0 || scan.unread.length > 0) return false;
  return (
    changes.length > 0 &&
    changes.every(({ path, deleted, oldMode, newMode }) => {
      if ([oldMode, newMode].some((mode) => LINK_MODES.has(mode))) return false;
      return isCheckedTestFile(path)
        ? canHoldSkipMarker(path) && deleted === 0
        : codeKindOf(path) === "document";
    })
  );
}

/**
 * 直しが軽いので、修正の後の再レビューを省いてよいかを答える。
 *
 * 次をすべて満たすときに真を返す。1つでも外れるか、読めなければ、再レビューする。
 * - レビューが最後まで終えた決まった形の報告で、省いたものがなく、指摘が1件以上ある
 * - 指摘に `must` も `q` もない。`must` の直しは、直ったかをもう一度確かめ、質問の答えは、もう一度判断させるため
 * - 直しが変えたのが、文書とテストだけである(`changesOnlyDocsAndTests`)
 * - 修正の実行が、すべての指摘を運び、`nits` はすべて直し、`imo` は直したか、理由を書いて見送った
 * - レビューを始めたときの CI に、失敗がない。失敗が指摘になっていないことがあり、直ったかを確かめるため
 * - 前のレビューの指摘が、すべて片づいている。片づいていない指摘は、直ったかを、もう一度確かめるため
 * - 修正の実行が、ほかの中身も、衝突の解消も運んでいない。修正の push の後に、解消の実行も挟まっていない。ほかの変更が混ざるため
 * - ラベルの付け直しが残っていない。人が、もう一度レビューすることを頼んでいるため
 *
 * 根拠は、2026年12月12日から23日の再レビュー120件である。`must` がなく、本体に触れない直しの後の34件は、どれも `must` が出なかった。本体に触れた直しの後は、`must` がなくても、実害のありそうな指摘が3件出た。
 *
 * @param facts 保存した記録から読んだ材料。
 * @param onlyDocsAndTests 直しが変えたのが、文書とテストだけか。差分を読めなければ偽にする。
 */
export function canSkipFixRereview(
  facts: LightFixFacts,
  onlyDocsAndTests: boolean,
): boolean {
  const { report, previousFindingCount, entries } = facts;
  if (report === null || facts.resolvedConflict || facts.relabelKept) {
    return false;
  }
  if (!onlyDocsAndTests || report.ciFailed) return false;
  const count = completedFindingCount(report);
  if (count === null || count === 0) return false;
  if (previousFindingCount === null) return false;
  const settled = new Set(
    report.previous?.verdicts
      .filter(({ verdict }) => SETTLING_VERDICTS.includes(verdict))
      .map(({ index }) => index),
  );
  if (settled.size < previousFindingCount) return false;
  if (entries.some((entry) => entry.findingIndex === null)) return false;
  return report.findings.every(({ label }, index) => {
    const answers = entries.filter((entry) => entry.findingIndex === index);
    return (
      answers.length > 0 &&
      answers.every(({ answer }) => settlesLightly(label, answer))
    );
  });
}

// 見直さなくてよい形で、指摘が片づいたか。
function settlesLightly(
  label: FindingLabel,
  answer: LightFixFacts["entries"][number]["answer"],
): boolean {
  if (label === "nits") return answer === "fixed";
  return label === "imo" && answer !== null;
}

/**
 * 修正の実行の答えを、再レビューを省けるかを決める値(`LightFixFacts`)にする。
 *
 * @param reply 保存した答え。答えがないか、種別が正しくなければ null。
 * @returns 直したとも、見送ったとも言っていない答えは null。上限に達して書けなかった答えと、答えを読めずにファクトリーが代わりに書いた文も、エージェントが直したと言っていないので null。
 */
export function lightAnswerOf(
  reply: Pick<ChangeRequestReply, "kind" | "body"> | null,
): LightFixFacts["entries"][number]["answer"] {
  if (reply === null) return null;
  if (reply.kind === "decline") return "declined";
  return saysFixed(reply) && reply.body !== FALLBACK_FIX_REPLY_BODY
    ? "fixed"
    : null;
}

/** 省いた再レビューを、人が頼めるかを、記録だけで決める材料。 */
export type SkippedRereviewFacts = {
  readonly settings: {
    readonly reviewFindingFix: boolean;
    readonly pullRequestReview: boolean;
  };
  /** 省いたレビューが、タスクのいちばん新しい実行で、PR の今のレビューのタスクの実行か。 */
  readonly currentReview: boolean;
};

/**
 * 省いて完了にした再レビュー(`nits_fixed`)を、人が頼めるかを、保存した記録から決める。
 *
 * タスクが、省いたために完了になったままかは、呼ぶ側が、材料を読むときに確かめる。
 * 自動の再レビュー(`judgeFixRereviewFromRecords`)と違い、修正からの期間と、元のタスクの状態は見ない。人が押すことが、この1回の頼みだからである。
 * 省いてよいか(`canSkipFixRereview`)も見ない。見ると、頼んだ再レビューを、同じ記録でまた省いてしまう。
 *
 * @param facts 記録から読んだ材料。
 * @returns 頼めれば null。設定が切れていれば `settings_off`。ほかのレビューに替わっていれば `superseded`。
 */
export function judgeSkippedRereview(
  facts: SkippedRereviewFacts,
): "settings_off" | "superseded" | null {
  if (!facts.settings.pullRequestReview || !facts.settings.reviewFindingFix) {
    return "settings_off";
  }
  return facts.currentReview ? null : "superseded";
}

/** 修正の後の再レビューが、コードを動かしてよいかを決める材料。保存した記録から読む。 */
export type FixConsentFacts = {
  /**
   * 修正の実行が運んだ、レビューの指摘の出どころ。指摘ごとに、レビューした PR が許していた方式と、レビューした先頭を持つ。
   * 指摘を書いたレビューの実行が消えていれば、方式は null。
   */
  readonly findings: readonly {
    readonly reviewMode: ReviewMode | null;
    readonly reviewedHeadSha: string;
  }[];
  /** 修正の実行が準備のときに知った、PR のブランチの先頭。分からなければ null。 */
  readonly preparedHeadSha: string | null;
  /** 修正の実行が push したコミット。記録がなければ null。 */
  readonly pushedSha: string | null;
  /** 修正の実行が、落ちた CI の修正(`auto_ci`)も運んだか。省くと、運んでいない。 */
  readonly carriedCiFix?: boolean;
};

/**
 * 修正の後の再レビューで、同意した先頭に足す先頭を決める。
 *
 * ラベルに同意した先頭(`headShaAtLabel`)は、書き換えない。同意を、修正の実行が push したコミットへ延ばす。延ばした同意は、方式を決める確かめだけに使う。
 * 延ばすのは、次のすべてを満たすときだけである。1つでも外れるか、読めなければ、延ばさない(読むだけにする)。
 * - 修正の実行が、レビューの指摘を1件以上運んだ
 * - 運んだすべての指摘を書いたレビューで、PR が許す方式が `executing` だった
 * - 修正の実行が準備のときに知った PR の先頭が、運んだすべての指摘のレビューした先頭と同じだった
 * - 修正の実行が push したコミットの記録がある
 * - 修正の実行が、落ちた CI の修正を運んでいない。CI のログは、動いたコードと依存が書く文で、直しに影響しうるため
 * 再レビューを準備するときに、PR の先頭が、このコミットか、そこから衝突の解消だけで進んだ先かは、方式を決める確かめ(`readOnlyReasonOf`)が行う。
 *
 * @param facts 保存した記録から読んだ材料。
 * @returns 同意を延ばす先頭(修正の実行が push したコミット)。延ばさないなら null。
 */
export function fixConsentedHead(facts: FixConsentFacts): string | null {
  if (facts.findings.length === 0 || facts.carriedCiFix === true) return null;
  if (facts.preparedHeadSha === null || facts.pushedSha === null) return null;
  const { preparedHeadSha } = facts;
  const holds = facts.findings.every((finding) =>
    isConsentedFinding(finding, preparedHeadSha),
  );
  return holds ? facts.pushedSha : null;
}

// 修正の実行が運んでも、同意を延ばしてよい指摘か。PR がコードを動かすことを許していたレビューが、修正の実行の始まった先頭を見て書いたものだけである。
// 読むだけしか許さない PR のレビューの指摘には、ほかの人の文が影響していることがあるため。
function isConsentedFinding(
  finding: FixConsentFacts["findings"][number],
  preparedHeadSha: string,
): boolean {
  return (
    finding.reviewMode === "executing" &&
    finding.reviewedHeadSha === preparedHeadSha
  );
}

/** 修正の実行が、PR の先頭を進めた記録。同意を延ばしてよいかは、まだ決めていない。 */
export type RevisionPush = {
  /** 実行を始めたときの、PR の先頭のコミット。 */
  readonly headSha: string;
  /** 実行が push したコミット。 */
  readonly pushedSha: string;
  /** 実行が運んだ依頼の中身のすべて。 */
  readonly entries: readonly {
    /** 知らない種別は null。 */
    readonly kind: ChangeRequestEntryKind | null;
    /** レビューの指摘の出どころ。指摘でないか、記録がなければ null。 */
    readonly finding: FixConsentFacts["findings"][number] | null;
  }[];
};

/**
 * ラベルで始まるレビュー(`label`、`relabel`)で、同意を延ばしてよい修正の実行の push だけを選ぶ。
 *
 * 選んだ記録は、同意した先頭から今の先頭までをたどるのに使う(`isLinkedByPushes`)。
 * 次のすべてを満たす push だけを選ぶ。
 * - 運んだ中身が1件以上あり、種別がすべて分かる
 * - 運んだレビューの指摘が、どれも、修正の後の再レビューで同意を延ばせるものである(`fixConsentedHead` と同じ条件)。出どころの記録がない指摘があれば、選ばない
 * - 落ちた CI の修正(`auto_ci`)を運んでいない。CI のログは、動いたコードと依存が書く文で、直しに影響しうるため
 * 残りの中身は、条件を持たない。どれも、ログインしているユーザーが書いた文か、ファクトリーの決まった文だからである。ユーザーが引用したほかの人の文は、ユーザーの文として扱う。
 *
 * @param pushes 同じ PR の、push した修正の実行の記録。並びは問わない。
 * @returns 選んだ push の、始めたときの先頭と push したコミットの組。
 */
export function consentedRevisionPushes(
  pushes: readonly RevisionPush[],
): readonly ConsentedPush[] {
  return pushes
    .filter(
      ({ headSha, entries }) =>
        entries.length > 0 &&
        entries.every(
          ({ kind, finding }) =>
            kind !== null &&
            !isCiEntryKind(kind) &&
            (kind !== "review_finding" ||
              (finding !== null && isConsentedFinding(finding, headSha))),
        ),
    )
    .map(({ headSha, pushedSha }) => ({ headSha, pushedSha }));
}

/** 修正の後の再レビューが、動かしてよいかを、前の先頭からの差分だけで判断してよいかを決める材料。保存した記録から読む。 */
export type FixDiffFacts = {
  /** 前のレビュー。なければ null。 */
  readonly previous: {
    /** 前のレビューがレビューした、PR の先頭のコミット。 */
    readonly headSha: string;
    /** 前のレビューの結果を、再レビューの頼みに渡すか。渡さないときは、PR を最初から確かめさせるので、修正が変えた所を伝えていない。 */
    readonly trusted: boolean;
    /** 前のレビューが、動かしてよいと判断し、コードを動かし始め、動かさない理由を書かなかったか。 */
    readonly ranCode: boolean;
  } | null;
  /** 前のレビューの指摘を運んで push した修正の実行から読んだ材料。引けなければ null。 */
  readonly fix: FixConsentFacts | null | undefined;
  /** この再レビューがレビューする、PR の先頭のコミット。 */
  readonly headSha: string;
};

/**
 * 修正の後の再レビューで、動かしてよいかを、差分だけで判断してよいときの、差分の起点を、保存した記録から決める。
 *
 * 次のすべてを満たすときに、前のレビューの先頭を返す。1つでも外れれば null(PR 全体を読んで判断させる)。
 * - 前のレビューの結果を、再レビューの頼みに渡している(`trusted`)。渡さないときは、修正が変えた所を読ませていないため
 * - 前のレビューが、動かしてよいと判断し、コードを動かし始め、動かさない理由を書かなかった(`ranCode`)
 * - 同意を延ばす先頭(`fixConsentedHead`)が、今の先頭と同じである。つまり、今の先頭は、修正の実行が push したコミットである。その後に解消の実行が先頭を進めていれば、方式はコードを動かすものでも、PR 全体で判断させる
 * - 修正の実行が準備のときに知った PR の先頭が、前のレビューの先頭と同じである
 * 3つ目と4つ目で、前のレビューの先頭から今の先頭までのコミットは、修正の実行が作ったもの(衝突の解消のマージを含む)だけになる。
 * 前のレビューの先頭が、今の先頭の祖先か(履歴が書き換えられていないか)は、記録では決められない。呼ぶ側が、複製で確かめる。
 * 差分だけで判断してよいと伝えても、判断はエージェントのものである。判断が「動かさない」なら、動かさない。
 *
 * @param facts 保存した記録から読んだ材料。
 * @returns 差分の起点(前のレビューの先頭)。差分だけで判断させないなら null。
 */
export function fixDiffBase(facts: FixDiffFacts): string | null {
  const { previous, fix } = facts;
  if (previous === null || !previous.trusted || !previous.ranCode) return null;
  if (fix == null || fix.preparedHeadSha !== previous.headSha) return null;
  return fixConsentedHead(fix) === facts.headSha ? previous.headSha : null;
}
