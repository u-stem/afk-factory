import type { GithubIntake } from "@/shared/api-types";
import { formatMinutes } from "@/shared/duration";

/** 同期で読む種類ごとの、設定の入切。スイッチを押した直後の値を渡す。 */
export type GithubSyncKinds = {
  /** 「Issue からの追加」が入っているか。 */
  readonly issues: boolean;
  /** 「PR のレビュー」が入っているか。 */
  readonly pullRequests: boolean;
};

/** 同期の様子を、入っている種類だけでまとめたもの。 */
export type GithubSyncSummary = {
  /** 入っている種類のどれかを読んでいるか。 */
  readonly reading: boolean;
  /** 入っている種類のどれかが、新しい作業の開始を止めているので、止めが解けるまで読まないか。 */
  readonly held: boolean;
  /**
   * 入っている種類が、すべて読み終えた時刻(ISO 8601)のうち、いちばん古いもの。
   * どれかが起動してから読み終えていなければ null。
   */
  readonly lastSyncedAt: string | null;
  /** 入っている種類のどれかの最後の回に、読めなかったリポジトリがあったか。 */
  readonly failed: boolean;
};

// 種類の並び。様子と入切を、同じ順に引くため。
const KINDS = ["issues", "pullRequests"] as const;

type GithubSyncKind = (typeof KINDS)[number];

/**
 * 押した同期が、読み終えるのを待つ種類と、頼んだときの最後に読み終えた時刻(ISO 8601)。
 *
 * 頼んだときにまだ読み終えていなければ、時刻は null。
 */
export type GithubSyncWait = Readonly<
  Partial<Record<GithubSyncKind, string | null>>
>;

/**
 * 「今すぐ読む」の答えから、読み終えるのを待つ種類を決める。
 *
 * 待つのは、サーバーが入っていると答え、読むと答えた種類だけである。
 * 画面のスイッチの値ではなく、答えで決める。スイッチを押した直後は、サーバーの保存済みの設定と食い違うことがあるため。
 * 止めが解けるまで読まない種類(`held`)は、待たない。止めは長く続くことがあるため。
 *
 * @param answer 頼んだ直後の、サーバーの答え。
 * @returns 待つ種類と、答えの最後に読み終えた時刻。空なら、待つものはない。
 */
export function githubSyncWait(answer: GithubIntake): GithubSyncWait {
  return Object.fromEntries(
    KINDS.filter((kind) => answer[kind].enabled && answer[kind].reading).map(
      (kind) => [kind, answer[kind].lastReadAt],
    ),
  );
}

/** 押した同期の進み。 */
export type GithubSyncProgress = {
  /** 待つ種類が、どれも終わったか。 */
  readonly done: boolean;
  /** 頼んだ後に読み終えた種類に、読めなかったリポジトリがあったか。 */
  readonly failed: boolean;
};

/**
 * 押した同期が、読み終えたかを決める。
 *
 * 待つ種類は、頼んだときより後に読み終えた時刻を持ち、読んでいなければ、終わったとする。
 * 頼む前に始まった読み直しの答えが、後から届いても、時刻が進んでいないので、終わったとはしない。
 * 設定が切れた種類と、止めが解けるまで読まない種類も、終わったとする。読み終えるのを待てないため。
 * 読めなかったかは、頼んだ後に読み終えた種類だけで決める。前の回の失敗を、押した同期の失敗にしないため。
 *
 * @param wait 待つ種類と、頼んだときの時刻(`githubSyncWait`)。
 * @param intake ルートの loader が読んだ、今の読み込みの様子。
 * @returns 終わったかと、読めなかったリポジトリがあったか。
 */
export function githubSyncProgress(
  wait: GithubSyncWait,
  intake: GithubIntake,
): GithubSyncProgress {
  let done = true;
  let failed = false;
  for (const kind of KINDS) {
    if (!(kind in wait)) continue;
    const since = wait[kind] ?? null;
    const read = intake[kind];
    // 時刻は、サーバーが同じ書き方(`toISOString`)で返すので、文字の順が時刻の順になる。
    const advanced =
      read.lastReadAt !== null && (since === null || read.lastReadAt > since);
    if (advanced && !read.reading) {
      failed ||= read.failed;
      continue;
    }
    if (!read.enabled || read.held) continue;
    done = false;
  }
  return { done, failed };
}

/**
 * 「同期」を出すかを決める。Issue からの追加と PR のレビューの両方が切れていれば、読むものがないので出さない。
 *
 * @param kinds 種類ごとの入切。
 * @returns どちらかが入っていれば true。
 */
export function githubSyncAvailable(kinds: GithubSyncKinds): boolean {
  return kinds.issues || kinds.pullRequests;
}

/**
 * 入っている種類だけで、同期の様子をまとめる。切れている種類は、読まないので数えない。
 *
 * 最後の同期は、入っている種類がすべて読み終えた時刻にする。いちばん古いものを取り、まだ読んでいない種類を隠さない。
 *
 * @param intake サーバーが答えた、読み込みの様子。
 * @param kinds 種類ごとの入切。
 * @returns 入っている種類の、読んでいるか、最後の同期、読めなかったか。
 */
export function githubSyncSummary(
  intake: GithubIntake,
  kinds: GithubSyncKinds,
): GithubSyncSummary {
  const reads = KINDS.filter((kind) => kinds[kind]).map((kind) => intake[kind]);
  const times = reads.map((read) => read.lastReadAt);
  const known = times.filter((time) => time !== null);
  // 時刻は、サーバーが同じ書き方(`toISOString`)で返すので、文字の順が時刻の順になる。
  const lastSyncedAt =
    known.length === times.length ? (known.toSorted()[0] ?? null) : null;
  return {
    reading: reads.some((read) => read.reading),
    held: reads.some((read) => read.held),
    lastSyncedAt,
    failed: reads.some((read) => read.failed),
  };
}

/**
 * 「同期」のツールチップの行を決める。
 *
 * 1行目は、同期しているか、最後の同期の相対時刻。
 * 止めが解けるまで読まない種類があれば、続く行に添える。読めなかったリポジトリがあれば、その後に添える。
 *
 * @param summary 入っている種類の同期の様子(`githubSyncSummary`)。
 * @param syncing 押した同期を読み終えるまでの間か。
 * @param nowMs 今の時刻(エポックからのミリ秒)。
 * @returns ツールチップに1行ずつ出す文。
 */
export function githubSyncTooltip(
  summary: GithubSyncSummary,
  syncing: boolean,
  nowMs: number,
): readonly string[] {
  const first = syncing
    ? "同期しています"
    : summary.lastSyncedAt === null
      ? "まだ同期していません"
      : `最後の同期: ${elapsedText(nowMs - Date.parse(summary.lastSyncedAt))}`;
  return [
    first,
    ...(summary.held
      ? ["新しい作業を止めているので、止めが解けてから同期します"]
      : []),
    ...(summary.failed
      ? [
          "同期できなかったリポジトリがあります。理由はサーバーのログにあります。",
        ]
      : []),
  ];
}

function elapsedText(elapsedMs: number): string {
  return elapsedMs < 60_000 ? "たった今" : `${formatMinutes(elapsedMs)}前`;
}
