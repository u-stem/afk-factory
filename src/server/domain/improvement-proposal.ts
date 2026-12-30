import { CONFIG_PATH, isCheckName } from "@/server/domain/config-rules";
import { isOneOf } from "@/server/domain/is-one-of";
import type { RepeatedFailureGroup } from "@/server/domain/repeated-failures";
import type { FailureKind } from "@/server/domain/run";
import {
  FINISHED_WORK_ITEM_STATUSES,
  type WorkItemStatus,
} from "@/server/domain/work-item";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 繰り返している失敗を数える期間の長さ(日)。再発防止のタスクの文にも書く。
 *
 * 古い失敗で、今は直った原因に、再発防止のタスクを出さないため。
 */
const IMPROVEMENT_WINDOW_DAYS = 30;

/** 繰り返している失敗を数える期間の長さ(ミリ秒)。今から、この長さをさかのぼった時刻から、実行の始まりを数える。 */
export const IMPROVEMENT_WINDOW_MS = IMPROVEMENT_WINDOW_DAYS * DAY_MS;

/**
 * 再発防止の対象にする、失敗したタスクの数の下限。
 *
 * 1つの難しいタスクが、何度も失敗しただけでは、リポジトリの側の傾向とは言えないため。
 */
export const IMPROVEMENT_MIN_WORK_ITEMS = 2;

/**
 * 終わっていない、再発防止のタスクの数の上限の既定。設定で変えられる(`count-limits.ts`)。保留も数える。
 *
 * 人が、再発防止のタスクを判断し終える前に、次の再発防止のタスクで積まないため。
 * 指示の見直しのタスク(`model-review.ts`)は、追加元が同じでも、数えない。
 * 保留のまま残した再発防止のタスクは、保留を解くか削除するまで、この枠を使い続ける。保留のタスクは、中止できないため、見送りは削除である。
 */
export const IMPROVEMENT_OPEN_ITEM_LIMIT = 1;

/**
 * 前の再発防止のタスクの後に、マージされたタスクの数の下限。前の再発防止のタスクがないときは、掛けない。
 *
 * 再発防止のタスクの後も、ふつうの作業が進んでいることを確かめる。再発防止のタスクばかりが、人の確認を占めないため。
 */
export const IMPROVEMENT_MIN_MERGES = 5;

/**
 * 同じ失敗(リポジトリ、失敗の種類、通らなかった検証)を、もう一度足さない長さ(ミリ秒)。
 *
 * 前の再発防止のタスクが、承認の後に完了か中止になった時刻か、削除した時刻から数える。見送りは、保留のままの削除である。
 * 終わっていなくて、削除もしていない間は、いつまでも足さない。
 */
export const IMPROVEMENT_COOLDOWN_MS = 30 * DAY_MS;

/**
 * 再発防止の対象にする失敗の種類。
 *
 * リポジトリの側の変更で直せる種類だけを挙げる。
 * サービスと準備のコマンドと検証の設定、エージェントへの指示、コードを直せば、起きなくなる失敗である。
 * ほかの種類は、足さない。リポジトリの側を直しても、起きなくなるとは言えないためである。
 * - 時間と金額の上限、エージェントの失敗、push と PR の失敗、秘密の値の検出、拡張の食い違いは、作業の重さや、ファクトリーと環境の側の事情で起きる
 * - 作業のフォルダ、ブランチ、先頭のコミット、衝突、レビューの状態の種類は、PR の経過で起きる
 * - 設定のファイルがもうあること、結果をエージェントが書かなかったことは、リポジトリの設定の問題ではない
 * - 何もコミットしなかった種類(`no_commits`)は、エージェントが、変更は要らないと正しく結論した実行も含み、人が、変更不要で完了にしたタスクもある。失敗ではなく、正しい結論のことがあるため、リポジトリを直す理由にならない
 */
export const IMPROVABLE_FAILURE_KINDS = [
  "setup_failed",
  "services_failed",
  "checks_failed",
  "missing_trailer",
] as const satisfies readonly FailureKind[];

/** 再発防止の対象にする失敗の種類(`IMPROVABLE_FAILURE_KINDS`)。 */
export type ImprovableFailureKind = (typeof IMPROVABLE_FAILURE_KINDS)[number];

/**
 * 失敗の種類が、再発防止の対象かを答える。
 *
 * @param kind 失敗の種類。
 */
export function isImprovableFailureKind(
  kind: FailureKind,
): kind is ImprovableFailureKind {
  return isOneOf(IMPROVABLE_FAILURE_KINDS, kind);
}

/** 再発防止のタスクを足したときの、元の失敗。同じ失敗で、もう一度足さないための鍵になる。 */
type ProposalKey = {
  /** リポジトリの正式な表記(`owner/name`)。 */
  readonly repository: string;
  readonly failureKind: FailureKind;
  /** 通らなかった検証の名前。検証で分けない失敗か、名前がなかった失敗は null。 */
  readonly failedCheck: string | null;
};

/**
 * 足した再発防止のタスク1つの記録。再発防止のタスクの、今の状態を添える。
 *
 * 再発防止のタスクが、完全に消えると、この記録も消える。
 */
export type ProposalRecord = ProposalKey & {
  /** 再発防止のタスクを足した時刻。 */
  readonly createdAt: Date;
  readonly workItem: {
    readonly status: WorkItemStatus;
    /** 完了か中止になった時刻。終わっていなければ null。 */
    readonly finishedAt: Date | null;
    /** 削除の印を付けた時刻。生きていれば null。 */
    readonly deletedAt: Date | null;
  };
};

/** 足す再発防止のタスクの元の失敗と、足す先。 */
export type ProposalChoice = {
  readonly productId: string;
  /** 登録している、リポジトリの正式な表記。 */
  readonly repository: string;
  readonly failureKind: ImprovableFailureKind;
  readonly failedCheck: string | null;
  /** 期間の中の、失敗した実行の数。 */
  readonly runCount: number;
  /** 期間の中の、失敗したタスクの数。 */
  readonly workItemCount: number;
};

/** 生きているプロダクトに登録している、リポジトリ1つ。 */
type RegisteredRepository = {
  readonly productId: string;
  readonly fullName: string;
};

// GitHub は、リポジトリの名前の大文字と小文字を区別しない。
function sameRepository(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function sameKey(a: ProposalKey, b: ProposalKey): boolean {
  return (
    sameRepository(a.repository, b.repository) &&
    a.failureKind === b.failureKind &&
    a.failedCheck === b.failedCheck
  );
}

// 前の再発防止のタスクが、同じ失敗で、今はまだ足させないかを答える。
// 終わっていなくて、削除もしていない再発防止のタスクは、いつまでも止める。
// 終わったか、削除した再発防止のタスクは、その時刻から `IMPROVEMENT_COOLDOWN_MS` の間だけ止める。両方なら、遅い方から数える。
function blocksRepeat(record: ProposalRecord, now: Date): boolean {
  const { status, finishedAt, deletedAt } = record.workItem;
  const isFinished = FINISHED_WORK_ITEM_STATUSES.some(
    (finished) => finished === status,
  );
  const settled = [deletedAt, isFinished ? finishedAt : null].flatMap((at) =>
    at === null ? [] : [at.getTime()],
  );
  if (settled.length === 0) return true;
  return now.getTime() < Math.max(...settled) + IMPROVEMENT_COOLDOWN_MS;
}

/**
 * 足した再発防止のタスクのうち、一番新しいものの時刻を答える。
 *
 * @param records 足した再発防止のタスクの記録。
 * @returns 一番新しい再発防止のタスクを足した時刻。1つもなければ null。
 */
export function latestProposalAt(
  records: readonly ProposalRecord[],
): Date | null {
  return records.reduce<Date | null>(
    (latest, record) =>
      latest === null || record.createdAt.getTime() > latest.getTime()
        ? record.createdAt
        : latest,
    null,
  );
}

/**
 * 再発防止のタスクを足してよい状態かを答える。失敗の中身は見ない。
 *
 * 次の2つを、どちらも満たすときだけ足してよい。
 * - 終わっていない再発防止のタスクが、上限の数に達していない
 * - 前の再発防止のタスクを足した後に、ほかの入口のタスクが、`IMPROVEMENT_MIN_MERGES` 件以上マージされた。前の再発防止のタスクがなければ、掛けない
 *
 * @param state `openCount` は終わっていない再発防止のタスクの数。`openLimit` はその上限(設定の `improvementOpenItemLimit`)。`mergedSinceLast` は前の再発防止のタスクの後にマージされた数で、前の再発防止のタスクがなければ null。
 */
export function mayPropose(state: {
  readonly openCount: number;
  readonly openLimit: number;
  readonly mergedSinceLast: number | null;
}): boolean {
  return (
    state.openCount < state.openLimit &&
    (state.mergedSinceLast === null ||
      state.mergedSinceLast >= IMPROVEMENT_MIN_MERGES)
  );
}

/**
 * 繰り返している失敗から、再発防止の対象にする1つを選ぶ。
 *
 * 報告の並びの順に見て、次をすべて満たす最初の失敗を選ぶ。
 * - 失敗の種類が、再発防止の対象である(`IMPROVABLE_FAILURE_KINDS`)
 * - 失敗したタスクが、`IMPROVEMENT_MIN_WORK_ITEMS` 件以上である
 * - 同じ失敗の前の再発防止のタスクが、今は止めていない(終わっていないか、終わってから `IMPROVEMENT_COOLDOWN_MS` が過ぎていない)
 * - リポジトリが、生きているプロダクトの、ちょうど1つのリポジトリに当たる
 *
 * @param input `groups` は、検証の名前でも分けた、繰り返している失敗。`records` は、足した再発防止のタスク。`repositories` は、生きているプロダクトに登録しているリポジトリ。
 * @returns 選んだ失敗と足す先。なければ undefined。
 */
export function chooseProposal(input: {
  readonly groups: readonly RepeatedFailureGroup[];
  readonly records: readonly ProposalRecord[];
  readonly repositories: readonly RegisteredRepository[];
  readonly now: Date;
}): ProposalChoice | undefined {
  for (const group of input.groups) {
    const { failureKind } = group;
    if (!isImprovableFailureKind(failureKind)) continue;
    if (group.workItemCount < IMPROVEMENT_MIN_WORK_ITEMS) continue;
    if (
      input.records.some(
        (record) => sameKey(record, group) && blocksRepeat(record, input.now),
      )
    ) {
      continue;
    }
    const registered = input.repositories.filter((repository) =>
      sameRepository(repository.fullName, group.repository),
    );
    const [only, ...others] = registered;
    if (only === undefined || others.length > 0) continue;
    return {
      productId: only.productId,
      repository: only.fullName,
      failureKind,
      failedCheck: group.failedCheck,
      runCount: group.runCount,
      workItemCount: group.workItemCount,
    };
  }
  return undefined;
}

// 失敗の種類の文と、直ったと言える条件。
// 文は、画面が出す失敗の理由の文(`src/shared/run-failure-text.ts` の `FAILURE_TEXTS`)と同じにする。サーバーは shared を読めないので、写して、テストで揃いを確かめる。
// `check` は、検証の名前が使えるときだけ渡す(`isCheckName`)。
const FAILURES = {
  setup_failed: {
    label: "準備のコマンドが通りませんでした",
    passes: () => "準備のコマンドが通ること",
  },
  services_failed: {
    label: "サービスを起動するコマンドが通りませんでした",
    passes: () => "サービスを起動するコマンドが通ること",
  },
  checks_failed: {
    label: "検証が通りませんでした",
    passes: (check: string | null) =>
      check === null
        ? "検証が、検証の中身を変えずに通ること"
        : `検証 \`${check}\` が、検証の中身を変えずに通ること`,
  },
  missing_trailer: {
    label: "署名のないコミットが残りました",
    passes: () => "エージェントのコミットに、決まった署名が付くこと",
  },
} as const satisfies Record<
  ImprovableFailureKind,
  {
    readonly label: string;
    readonly passes: (check: string | null) => string;
  }
>;

/**
 * 再発防止のタスクのタイトルと説明を作る。決まった文の型に、数と名前を入れる。
 *
 * 説明の見出しは、種別が改善の公式のテンプレートと同じである(`src/shared/description-template.ts`)。
 * 失敗の詳細、コマンドの出力、ほかのタスクのタイトルは、入れない。リポジトリとエージェントが書いた文だからである。
 * 検証の名前は、設定のファイルの決まりに合うときだけ入れる(`isCheckName`)。
 * 合わないときは、名前を書かず、「検証」とだけ書く。
 * 検証の名前は、MCP の入口が返さない文だが、この説明には書く。MCP の入口は、説明を、ほかのタスクと同じに返す。
 *
 * @param choice 選んだ失敗。
 * @returns タイトルと説明。
 */
export function improvementProposalText(choice: ProposalChoice): {
  readonly title: string;
  readonly description: string;
} {
  const failure = FAILURES[choice.failureKind];
  const check =
    choice.failedCheck !== null && isCheckName(choice.failedCheck)
      ? choice.failedCheck
      : null;
  const days = IMPROVEMENT_WINDOW_DAYS;
  return {
    title: `繰り返す失敗を直す: ${failure.label}`,
    description: [
      "## 目的",
      "",
      `リポジトリ ${choice.repository} で、同じ失敗が繰り返されています。`,
      "",
      `- 失敗の種類: ${failure.label}`,
      ...(check === null || choice.failureKind !== "checks_failed"
        ? []
        : [`- 通らなかった検証: \`${check}\``]),
      `- 失敗した実行: 過去${days}日で${choice.runCount}回`,
      `- 失敗したタスク: 過去${days}日で${choice.workItemCount}件`,
      "",
      "この失敗の原因を、このリポジトリで見つけて、原因のある場所で直します。",
      "直ると、この失敗は、繰り返している失敗の報告に出なくなります。",
      "",
      "## 受け入れ条件",
      "",
      `- ${failure.passes(check)}`,
      "- PR の本文に、原因と、原因をどう確認したかと、消したものと書き直したものを書いていること",
      "",
      "## 手がかり",
      "",
      "原因は、次のどれかにあります。",
      "",
      `- \`${CONFIG_PATH}\` の \`services\`、\`setup\`、\`checks\``,
      "- リポジトリのエージェントへの指示（`CLAUDE.md`、`.claude/`）",
      "- コード",
      "",
      "エージェントへの指示を直すときは、追加せずに、今ある指示を書き直すか消します。",
      "",
      "## 変えないこと",
      "",
      "- 検証、テスト、しきい値、`protectedPaths`、`workflowChanges` を、外したり、飛ばしたり、緩めたりしません",
      "- 検証そのものが間違っているときは、検証を変えずに、作業を止めて、そのことを伝えます",
    ].join("\n"),
  };
}
