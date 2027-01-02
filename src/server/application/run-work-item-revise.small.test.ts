import { describe, expect, test } from "bun:test";

import type { PushTargetOutcome } from "@/server/application/check-push-target";
import type {
  JoinableStatus,
  OpenPullRequestStatus,
} from "@/server/application/join-conflict-resolution";
import type {
  OpenedSandbox,
  SandboxRequest,
} from "@/server/application/open-sandbox";
import type {
  AgentOutcome,
  AgentRequest,
  RateLimitInfo,
} from "@/server/application/ports/agent-runner";
import type { EntryReply } from "@/server/application/ports/change-request-repository";
import type { EntryReplyDraft } from "@/server/application/ports/entry-replies";
import type {
  GitWorkspace,
  MergeForResolution,
  SealMergeInput,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import type { IssueLocation } from "@/server/application/ports/issue-intake-store";
import type {
  LeakScanInput,
  LeakScanResult,
  LeakTextInput,
} from "@/server/application/ports/leak-scanner";
import type {
  PullRequestHost,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import type { RepoConfig } from "@/server/application/ports/repo-config";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { WorkLogSource } from "@/server/application/ports/work-log-reader";
import { createRunControl, RunStopped } from "@/server/application/run-control";
import { createRunWorkItem } from "@/server/application/run-work-item";
import {
  RunFailure,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  createFakeClaimChecks,
  createFakeMutationTests,
  createFakePrePrReviews,
  createFakeRunDesigns,
  createFakeRunRecordings,
  createFakeRunRequirements,
  createFakeRunScreenshots,
  createFakeScreenshotFiles,
  fakeContext,
  NO_GIT,
} from "@/server/application/run-work-item-context.test-support";
import { CONTINUE_PROMPT } from "@/server/application/run-work-item-prompts";
import { createFakeSplitChild } from "@/server/application/split-parent.test-support";
import {
  AUTO_CONFLICT_ENTRY_BODY,
  type ChangeRequest,
  type ChangeRequestReply,
  CLEAN_MERGE_REPLY_BODY,
  CONFLICT_ENTRY_BODY,
  CONFLICT_GONE_REPLY_BODY,
  CONFLICT_UNCONFIRMED_REPLY_BODY,
  FALLBACK_FIX_REPLY_BODY,
  limitedReplyBody,
  PR_BODY_MAX_LENGTH,
} from "@/server/domain/change-request";
import type { TreeChange } from "@/server/domain/ci-files";
import { COMMIT_TRAILER } from "@/server/domain/commit-signature";
import type { RunDesign } from "@/server/domain/design";
import type {
  MergedExtensions,
  StageExtensions,
} from "@/server/domain/extension";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { GitIdentity } from "@/server/domain/git-identity";
import type {
  CommitLeakFinding,
  PrTextLeakFinding,
} from "@/server/domain/leak-findings";
import type { MutationTest } from "@/server/domain/mutation-test";
import type { ClaimCheck, JudgedClaim } from "@/server/domain/pr-claim-check";
import type { PrePrReview } from "@/server/domain/pre-pr-review";
import type { PrePrReviewFix } from "@/server/domain/pre-pr-review-fix";
import type { FindingLabel } from "@/server/domain/pull-request-review";
import type { RunRecording } from "@/server/domain/recording";
import type { RunRequirements } from "@/server/domain/requirements";
import type { RunLimit } from "@/server/domain/run";
import type { RunScreenshots } from "@/server/domain/screenshots";
import type { WorkItemKind, WorkItemStatus } from "@/server/domain/work-item";
import { SEMVER_RANGES } from "@/server/infrastructure/npm/semver-range";

const NOW = new Date("2026-12-09T09:00:00.000Z");
// PR を作った実行の着手のコミット。
const START = "a".repeat(40);
// 修正の実行を始めたときの、origin の PR のブランチの先頭。範囲の起点になる。
const REMOTE_HEAD = "c".repeat(40);
// エージェントが足したコミット。
const NEW_COMMIT = "d".repeat(40);
// ファクトリーが、PR のブランチの先頭と既定のブランチの先頭を自動でマージして作ったコミット。
const M0 = "8".repeat(40);
// 検証を通った作業の木で、ファクトリーが作る、きれいなマージのコミット。push するのは、このコミット。
const SEALED = "6".repeat(40);
// 利用者の git の名前とメールアドレス。きれいなマージのコミットの作者になる。
const IDENTITY: GitIdentity = { name: "Reviewer", email: "r@example.com" };
// きれいなマージのコミットの生のオブジェクト。
const COMMIT_OBJECT = [
  "tree abc",
  "author Reviewer <r@example.com> 0 +0000",
  "committer Reviewer <r@example.com> 0 +0000",
  "",
  "Merge",
].join("\n");
// 準備の fetch が返す、既定のブランチの先頭。
const TARGET = "e".repeat(40);
// 人が既定のブランチを PR のブランチに取り込んだ後の、PR の基点。
const MERGED = "9".repeat(40);
const TRAILER = COMMIT_TRAILER;
const BRANCH = "feature/afk-12";
const WORKTREE = "/data/runs/run-1/worktree";
const PR_URL = "https://github.com/acme/blog/pull/7";

const CONFIG: RepoConfig = {
  setup: ["bun install"],
  checks: [{ name: "test", run: "bun test" }],
  prTemplate: null,
  protectedPaths: [],
  workflowChanges: "hold",
};

const REQUEST: ChangeRequest = {
  id: "request-1",
  workItemId: "item-1",
  originRunId: "run-1",
  entries: [
    {
      id: "entry-1",
      kind: "screen",
      github: null,
      body: "Rename the helper to findPosts.",
      reply: null,
    },
  ],
  requestedAt: NOW,
  runId: "run-2",
  withdrawnAt: null,
};

// GitHub のコメントだけの依頼。画面と CLI で打った中身を持たない。
const GITHUB_ONLY: ChangeRequest = {
  ...REQUEST,
  entries: [
    {
      id: "entry-1",
      kind: "issue_comment",
      github: {
        nodeId: "IC_1",
        databaseId: 1,
        threadNodeId: null,
        path: null,
        line: null,
        originalLine: null,
        startLine: null,
        diffHunk: null,
        commitOid: null,
        outdated: false,
        inForeignThread: false,
        commentedAt: NOW,
      },
      body: "Rename the helper to findPosts.",
      reply: null,
    },
  ],
};

// 答えを保存した後の依頼。公開の途中まで進んだ実行は、答えを書き終えている。
const REPLIED: ChangeRequest = {
  ...REQUEST,
  entries: [
    {
      id: "entry-1",
      kind: "screen",
      github: null,
      body: "Rename the helper to findPosts.",
      reply: { kind: "fix", body: "Renamed the helper.", repliedAt: NOW },
    },
  ],
};

// 中身が2件の依頼。
const TWO_ENTRIES: ChangeRequest = {
  ...REQUEST,
  entries: [
    ...REQUEST.entries,
    {
      id: "entry-2",
      kind: "screen",
      github: null,
      body: "Add a test.",
      reply: null,
    },
  ],
};

// 質問に答えた後の依頼。
const ANSWERED: ChangeRequest = {
  ...REQUEST,
  entries: [
    {
      id: "entry-1",
      kind: "screen",
      github: null,
      body: "Why is it named so?",
      reply: { kind: "answer", body: "On purpose.", repliedAt: NOW },
    },
  ],
};

const BASE_RUN = fakeContext(NOW).run;

// 準備の前の、修正の実行。PR を作った実行 run-1 から、写した値を持つ。
const REVISION: Run = {
  ...BASE_RUN,
  id: "run-2",
  attempt: 2,
  startSha: START,
  phase: "preparing",
  prNumber: 7,
  prUrl: PR_URL,
  originRunId: "run-1",
  baseSha: null,
  commitSignature: TRAILER,
};

const NEW_COMMIT_SIGNED = {
  sha: NEW_COMMIT,
  message: `fix: rename the helper\n\n${TRAILER}`,
};

const EMPTY_STAGE: StageExtensions = {
  stage: "repository",
  sha: START,
  instructions: [],
  skills: [],
  agents: [],
  mcpServers: {},
  allow: [],
  deny: [],
  reserved: [],
  skipped: [],
};

// PR の本文。人が書いた文の後に、前の流れの記録がある。
const ISSUE = {
  id: "I_27",
  repository: "acme/blog",
  repositoryId: "R_1",
  number: 27,
  url: "https://github.com/acme/blog/issues/27",
};

// ファクトリーが前に書いた、エージェントの文(控え)。
const PR_PROSE = "人が書いた本文";

const OLD_RECORD =
  "<details>\n\n<summary>ファクトリーの記録</summary>\n\n古い記録\n\n</details>";

const PR_BODY = `${PR_PROSE}\n\n${OLD_RECORD}`;

function completed(
  overrides: Partial<Extract<AgentOutcome, { kind: "completed" }>> = {},
): AgentOutcome {
  return {
    kind: "completed",
    sessionId: "session-9",
    totalCostUsd: 1,
    resultText: "Renamed.",
    structuredOutput: undefined,
    durationMs: 60_000,
    rateLimit: null,
    ...overrides,
  };
}

function stopped(
  kind: "budget_exceeded" | "timed_out" | "error" | "usage_limited",
  rateLimit: RateLimitInfo | null = null,
): AgentOutcome {
  return {
    kind,
    sessionId: null,
    totalCostUsd: null,
    detail: `the agent stopped: ${kind}`,
    durationMs: 100,
    rateLimit,
  };
}

// 利用の上限に達した知らせ。解除は1時間後。
const RESETS_AT = new Date(NOW.getTime() + 60 * 60 * 1000);
const REJECTED: RateLimitInfo = {
  status: "rejected",
  resetsAt: RESETS_AT,
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [{ key: "five_hour", utilization: 1, resetsAt: RESETS_AT }],
};

// 呼ぶたびに、次の値を返す。尽きたら最後の値を返し続ける。
function sequence<T>(values: readonly T[], fallback: T): () => T {
  let index = 0;
  return () => {
    const value = values[Math.min(index, values.length - 1)] ?? fallback;
    index += 1;
    return value;
  };
}

function fileChange(path: string): TreeChange {
  return { status: "M", path, oldMode: "100644", newMode: "100644" };
}

// 変わったファイルのない差分の要約。
const EMPTY_SUMMARY = {
  fileCount: 0,
  addedLines: 0,
  deletedLines: 0,
  binaryFileCount: 0,
  productionLines: 0,
  flags: [],
};

// 行の数を添えた差分の項目。数えなかったファイル(バイナリ)は、行を null にする。
function countedChange(
  path: string,
  added: number | null,
  deleted: number | null,
): TreeDiffEntry {
  return { ...fileChange(path), oldOid: null, newOid: null, added, deleted };
}

type Options = {
  run?: Run;
  /** タスクの今の状態。省くと進行中。 */
  itemStatus?: WorkItemStatus;
  /** この状態へ移そうとしたときに、タスクが先に動かされていたことにする。 */
  movedBefore?: WorkItemStatus;
  sync?: Awaited<ReturnType<GitWorkspace["sync"]>>;
  /** origin の PR のブランチの先頭。null なら、ブランチがない。省くと `REMOTE_HEAD`。 */
  remoteHead?: string | null;
  /** 着手のコミットが、先頭の祖先か。省くと、祖先。 */
  isAncestor?: boolean;
  /**
   * 既定のブランチの先頭と PR のブランチの先頭の、共通の祖先。省くと、着手のコミット(取り込みがない)。
   * undefined なら、ちょうど1つに決まらない。Error なら、git が失敗する。
   */
  mergeBase?: string | undefined | Error;
  /** PR のブランチの先頭(`REMOTE_HEAD`)との共通の祖先。省くと、`mergeBase` と同じ。 */
  mergeBaseOfHead?: string;
  /** ファクトリーが最後に push したコミット。省くと、`REMOTE_HEAD`。 */
  lastPushed?: string | null;
  /** 着手のコミットが、PR の基点にする共通の祖先の祖先か。省くと、祖先。偽なら、既定のブランチが巻き戻されている。 */
  startBeforeTarget?: boolean;
  /** この PR の修正の実行が、これまでに記録した、既定のブランチの先頭。省くと、`MERGED`だけ。 */
  recordedTips?: readonly string[];
  /** 範囲の起点が、エージェントの作業の後の HEAD の祖先か。省くと、祖先。 */
  baseIsAncestor?: boolean;
  /** 既定のブランチの先頭が、もう PR のブランチに入っているか。省くと、入っている(GitHub に確かめ直さない)。 */
  targetInHead?: boolean;
  /** 準備で worktree を揃えるときに投げる例外。 */
  restoreError?: Error;
  /** サーバーの git が、衝突の解消に使えるか(2.38 以上か)。Error なら、版を読めない。省くと、使える。 */
  supportsMerge?: boolean | Error;
  /** PR のブランチの先頭と既定のブランチの先頭を合わせた結果。Error なら、git が失敗する。省くと、衝突なし。 */
  merge?: MergeForResolution | Error;
  /** 頼まれていない衝突の解消も載せてよいとしたときに、返す PR の状態。省くと、載せない。 */
  joinable?: OpenPullRequestStatus;
  /** タスクの種別。省くと、`fakeContext` の種別。 */
  itemKind?: WorkItemKind;
  /** このタスクの、これより前の実行。新しい順。省くと、なし。 */
  earlierRuns?: readonly Run[];
  /** はじめから持つ、実行ごとの設計。省くと、なし。 */
  designs?: readonly RunDesign[];
  /** はじめから持つ、実行ごとの要件。省くと、なし。 */
  requirements?: readonly RunRequirements[];
  /** 設計で分けたサブタスクにする。 */
  splitChild?: boolean;
  /** 実行の回。文書の新旧を決める(`InFlow`)。実行の ID から引く。載せていない実行は、1回目である。 */
  attempts?: Readonly<Record<string, number>>;
  /** PR を作った実行の流れで、頼んだ設計のやり直しの数。省くと、0。 */
  redone?: number;
  /**
   * 検証のたびに、衝突の印が残るファイルとして返すパスの並び。尽きたら最後の並びを返し続ける。
   * 省くと、印は残っていない。Error なら、git が失敗する。
   */
  markers?: readonly (readonly string[] | Error)[];
  /** きれいなマージのコミットを作ったときの答え。Error なら、作れない。省くと、`SEALED`。 */
  seal?: string | Error;
  /** 利用者の git の名前とメールアドレス。Error なら、読めない。省くと、`IDENTITY`。 */
  identity?: GitIdentity | Error;
  /** きれいなマージのコミットの生のオブジェクト。Error なら、読めない。省くと、`COMMIT_OBJECT`。 */
  commitObject?: string | Error;
  /** マージのコミットのオブジェクトを走査した結果。省くと、見つからない。 */
  objectScan?: LeakScanResult<PrTextLeakFinding>;
  /** 失敗の後に、worktree を揃え直すときに投げる例外。 */
  restoreAfterFailureError?: Error;
  writePatchError?: Error;
  request?: ChangeRequest | null;
  config?: RepoConfig;
  /** 設定のファイルがないコミット。省くと、どのコミットにもある。 */
  configMissingAt?: readonly string[];
  /** リポジトリの拡張に、互いに上書きする skill があるコミット。省くと、なし。 */
  extensionBrokenAt?: string;
  /** リポジトリの拡張に、サブエージェントがあるコミット。省くと、なし。 */
  agentsAt?: string;
  outcomes?: readonly AgentOutcome[];
  /** コマンドごとの結果の並び。省くと、いつも通る。 */
  commandResults?: Readonly<Record<string, readonly boolean[]>>;
  commits?: readonly (readonly { sha: string; message: string }[])[];
  clean?: boolean;
  /** 範囲の起点から先頭までの差分。省くと、変更なし。 */
  addedChanges?: readonly TreeChange[];
  /** 着手のコミットから先頭までの、行の数を添えた差分。省くと、空。Error なら、差分を読めない。 */
  treeDiff?: readonly TreeDiffEntry[] | Error;
  /** 着手のコミットからの変更を読むのを、この回数だけ失敗させる。省くと、失敗しない。 */
  prChangesFailures?: number;
  /** レジストリの設定のファイル(`.npmrc`、`bunfig.toml`)の、パスから中身への表。ないものは、ファイルがない。 */
  registryFiles?: Readonly<Record<string, string>>;
  /** 着手のコミットの時点の、レジストリの設定のファイル。省くと、`registryFiles` と同じ。 */
  startRegistryFiles?: Readonly<Record<string, string>>;
  /** blob の ID から中身への表。ないものを読むと、git が失敗する。 */
  blobs?: Readonly<Record<string, string>>;
  /** コミットごとの、シンボリックリンクのパス。省くと、リンクなし。 */
  links?: Readonly<Record<string, readonly string[]>>;
  /** 着手のコミットから先頭までの差分。省くと、`addedChanges`。 */
  prChanges?: readonly TreeChange[];
  prStatus?: PullRequestStatus | undefined;
  /** 設定。省くと、「指摘の自動修正」と「PR のレビュー」が入っている。 */
  settings?: Partial<FactorySettings>;
  /**
   * 答えと本文を、続けるセッションのキャッシュを読む起動(`json` の囲みの文で答える)で頼むか。
   * 省くと、頼まない。答えのモデルが作業のモデルと違い、`--json-schema` で答えさせる起動になる。
   */
  cache?: boolean;
  /** 並んでいる依頼のラベルの確かめの結果。省くと、付いている。`"unchecked"` は、確かめていない。 */
  findingLabel?: "present" | "gone" | "unchecked";
  /** 今の本文を書いた実行が push したコミット。省くと、分からない。 */
  prBodyHead?: string;
  /**
   * PR の状態を読むたびに返す値。尽きたら最後の値を返し続ける。undefined は、読めない。
   * 準備と push の前で、答えを変えたいときに使う。`prStatus` より先に使う。
   */
  prStatuses?: readonly (PullRequestStatus | undefined)[];
  /** 本文の主張の判定を起動した後に、PR の状態として答える値。判定の間に、人が承認したことを作る。 */
  statusAfterJudge?: PullRequestStatus;
  push?: { ok: boolean; detail: string };
  leakScan?: LeakScanResult<CommitLeakFinding>;
  pushTarget?: PushTargetOutcome;
  rewrite?: { ok: boolean; detail: string; unconfirmed?: boolean };
  /** PR の今の本文。省くと、`PR_BODY`。 */
  prBody?: string;
  /** はじめから持つ、実行ごとの、本文のコマンドの確かめの結果。省くと、なし。 */
  claimRows?: Readonly<Record<string, ClaimCheck>>;
  /** 本文の主張の判定が答える主張。省くと、1つも挙げない。 */
  judged?: readonly JudgedClaim[];
  /** 本文の主張の判定の起動が投げる例外。 */
  judgeThrows?: unknown;
  /** 実行ごとの作業ログ。省くと、空のログ。Error なら、読めない。 */
  workLogs?: Readonly<Record<string, WorkLogSource | Error>>;
  /** ファクトリーが書いた、エージェントの文(控え)。新しい順。省くと、`PR_PROSE` だけ。空なら、控えがない。 */
  prCopies?: readonly string[];
  /** 答えと並べて、エージェントが返す、書き直した本文。省くと、`PR_PROSE`(今と同じ文)。null なら、返さない。 */
  newBody?: string | null;
  /** 答えと並べて、エージェントが返す、後の修正で解けた PR 前の指摘。省くと、返さない。 */
  resolvedFindings?: readonly { finding: number; commit: string }[];
  /** PR を作った実行 `run-1` の、PR 前のレビューの記録と、直しの記録。省くと、なし。 */
  priorFix?: {
    readonly review: PrePrReview;
    readonly fix: PrePrReviewFix;
    /** 記録の指摘の節の走査の結果。省くと、見つからない。 */
    readonly sectionScan?: "found" | "failed";
  };
  /** PR 前のレビューの記録の保存先。続けて走らせる実行で、同じものを使うときに渡す。`priorFix` より先に使う。 */
  prePrReviews?: ReturnType<typeof createFakePrePrReviews>;
  /** 解いたコミットを確かめるときに読む、PR のコミット(最初の親の並び)。先頭から引く。省くと、`commits` と同じ。 */
  resolvingCommits?: (head: string) => readonly string[];
  /** PR を作った実行 `run-1` の、ミューテーションテストの記録。省くと、なし。 */
  priorMutationTest?: MutationTest;
  /** 書き直した本文を走査した結果。省くと、見つからない。 */
  bodyScan?: LeakScanResult<PrTextLeakFinding>;
  /** タスクの元の Issue。省くと、Issue から足したタスクではない。 */
  issue?: IssueLocation;
  worktreeExists?: boolean;
  /** この手順の途中で、利用者が止めたことにする。 */
  stopDuring?: "agent" | "readTemplate" | "replies" | "join";
  /** 答えか本文だけを頼む起動の結果。省くと、`replies` と `newBody` で答える。 */
  replyOutcome?: AgentOutcome;
  /** エージェントの起動で投げる例外。 */
  agentError?: Error;
  /**
   * ブランチの先頭を読むたびに返す SHA。尽きたら最後の値を返し続ける。undefined は、ブランチがない。
   * コミットの並び(`commits`)とは別に決める。省くと、次に読むコミットの並びの最後。
   */
  branchHeads?: readonly (string | undefined)[];
  /** PR に録画を貼った答え。省くと、貼れた。 */
  captureAnswer?: { ok: boolean; detail: string };
  /** 前の流れが残した、操作の録画の記録。 */
  recordings?: readonly RunRecording[];
  /** 前の流れが残した、画面の撮影の記録。 */
  screenshots?: readonly RunScreenshots[];
  /**
   * 答えを頼むたびに、エージェントが返す答え。undefined は、決まった形でない答え。
   * 尽きたら最後の値を返し続ける。省くと、最初の依頼の中身を「直した」と答える。
   */
  replies?: readonly (readonly EntryReplyDraft[] | undefined)[];
};

function fix(entry: number): EntryReplyDraft {
  return { entry, kind: "fix", body: "Renamed the helper." };
}

// 省いたときの答え。
const FIXED: readonly EntryReplyDraft[] = [
  { entry: 1, kind: "fix", body: "Renamed the helper." },
];

// 答えを頼む呼び出し1回の時間。
const REPLY_DURATION_MS = 10_000;

// 答えを頼む呼び出しの、結果の形。作業の呼び出しの結果の形(null)と見分ける。
const REPLIES_SCHEMA = "replies-schema";

// 答えを頼んだときに、エージェントが返す結果の印。`parse` が、印を見て、その回の答えを返す。
const REPLIES_VALUE = "replies-value";

// 本文だけを頼む呼び出しの、結果の形と、返す結果の印。
const BODY_SCHEMA = "body-schema";
const BODY_VALUE = "body-value";
// 本文の主張の判定が返す、形に沿った結果の見本。
const JUDGE_VALUE = "judge-value";

// 本文だけを頼む文の書き出し(`prBodyPrompt`)。答えと並べて頼む文と見分ける。
const BODY_ALONE_PROMPT_START =
  "作業は終わりました。修正依頼への答えは、書かなくてかまいません。";

// 答えを頼む呼び出しの結果。`keeping` なら、結果の印を `json` の囲みに入れた文で、そうでなければ、形に沿った結果で返す。
function answered(keeping: boolean, value: string | undefined): AgentOutcome {
  return completed({
    durationMs: REPLY_DURATION_MS,
    ...(keeping
      ? {
          resultText: ["```json", JSON.stringify(value), "```"].join("\n"),
        }
      : { structuredOutput: value }),
  });
}

function setUp(options: Options = {}) {
  const run = options.run ?? REVISION;
  const updates: RunChanges[] = [];
  const changes: [WorkItemStatus, WorkItemStatus, StatusChange][] = [];
  const requests: AgentRequest[] = [];
  // 本文の主張の判定の起動。ほかの起動と数えない。
  const claimRequests: AgentRequest[] = [];
  const sectionScans: string[] = [];
  const commands: string[] = [];
  const restores: [string, string, string][] = [];
  const patches: [string, string, string][] = [];
  const removed: string[] = [];
  const pushes: string[] = [];
  // 答えの頼み、答えの保存、push が起きた順。
  const order: string[] = [];
  const syncs: string[] = [];
  const productReads: [string, string][] = [];
  const syncedBranches: (string | undefined)[] = [];
  const sinceBase: [string, string][] = [];
  const mergeBases: [string, string][] = [];
  // 衝突の解消の準備で、PR のブランチの先頭と既定のブランチの先頭を合わせた呼び出し。
  const merges: [string, string][] = [];
  // きれいなマージのコミットを作った呼び出し。
  const seals: SealMergeInput[] = [];
  // push、成功の書き込み、きれいなマージのコミットへの作業のフォルダの移動が起きた順。
  const events: string[] = [];
  // ログに残した、失敗の文。
  const logged: string[] = [];
  // そのうち、例外として渡し、内部エラーに数えられるもの。
  const loggedErrors: unknown[] = [];
  // PR の衝突の印を、付け外しした呼び出し。
  const conflictMarks: [string, boolean][] = [];
  // 衝突の解消も載せてよいかを聞いた呼び出し。
  const joinInputs: Parameters<JoinableStatus>[1][] = [];
  // 衝突の印を探した呼び出し。
  const markerReads: [string, string, string, string][] = [];
  const nextMarkers = sequence<readonly string[] | Error>(
    options.markers ?? [],
    [],
  );
  // 準備の手順が、worktree を揃えることと、コマンドを流すことの順に起きた順。
  const prepareOrder: string[] = [];
  // 待った時間。
  const waits: number[] = [];
  // PR の状態を読んだ回数。
  const stateReads: number[] = [];
  // 記録した先頭を引いた、PR を作った実行の ID。
  const tipReads: string[] = [];
  const configReads: string[] = [];
  const stageReads: string[] = [];
  const diffs: [string, string][] = [];
  // 行の数を添えた差分を読んだ呼び出し(元、先)。
  const diffReads: [string, string][] = [];
  const leakScans: LeakScanInput[] = [];
  const identityReads: string[] = [];
  const objectReads: string[] = [];
  const objectScans: LeakTextInput[] = [];
  const rewritten: { number: number; body: string }[] = [];
  // 本文の走査、push、PR の本文の書き換え、タスクを確認待ちへ戻す書き込みが起きた順。
  const publishOrder: string[] = [];
  // 書き直した本文の走査。
  const bodyScans: LeakTextInput[] = [];
  // 控えを引いた、PR を作った実行の ID。
  const copyReads: string[] = [];
  const control = createRunControl();
  const nextOutcome = sequence(options.outcomes ?? [], completed());
  const nextReplies = sequence(
    (options.replies ?? [FIXED]).map((drafts) => ({ drafts })),
    { drafts: FIXED },
  );
  // 今の答えの頼みに、エージェントが返した答え。
  let currentReplies: readonly EntryReplyDraft[] | undefined;
  const recordedReplies: { replies: readonly EntryReply[]; at: Date }[] = [];
  // 中身の ID ごとの、今の答え。消した答えは null。
  const savedReplies = new Map<string, ChangeRequestReply | null>();
  let prChangesFailed = 0;
  const captureComments: {
    number: number;
    body: string;
    files: readonly string[];
  }[] = [];
  const runRecordings = createFakeRunRecordings(options.recordings);
  const runScreenshots = createFakeRunScreenshots(options.screenshots);
  const commandResults = new Map(
    Object.entries(options.commandResults ?? {}).map(([command, results]) => [
      command,
      sequence(results, true),
    ]),
  );
  // `commitsBetween` が呼ばれるたびに、次の並びを返す。尽きたら最後の並びを返し続ける。
  const commitStates = options.commits ?? [];
  let commitCalls = 0;
  const commitsNow = (): readonly { sha: string; message: string }[] =>
    commitStates[Math.min(commitCalls, commitStates.length - 1)] ?? [
      NEW_COMMIT_SIGNED,
    ];
  const nextBranchHead =
    options.branchHeads === undefined
      ? undefined
      : sequence<string | undefined>(options.branchHeads, undefined);
  const nextStatus =
    options.prStatuses === undefined
      ? undefined
      : sequence<PullRequestStatus | undefined>(options.prStatuses, undefined);
  const itemStatus = options.itemStatus ?? "running";
  const { deps: base } = fakeContext(NOW);
  const git: GitWorkspace = {
    ...NO_GIT,
    // 宣言を1つ変えた差分。使う場所に、範囲のコミットを入れて、頼みの文から範囲を確かめられるようにする。
    textDiff: async (_fullName, from) =>
      `--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-const from_${from} = 0;\n+const from_${from} = 1;\n`,
    nameUses: async (_fullName, commit, names) =>
      names.map((name) => ({ name, path: `src/${commit}.ts`, line: 7 })),
    readBlob: async (_fullName, oid) => {
      const text = options.blobs?.[oid];
      if (text === undefined) throw new Error("git failed");
      return { kind: "text", text };
    },
    sync: async (fullName, branch) => {
      syncs.push(fullName);
      syncedBranches.push(branch);
      const head =
        options.remoteHead === null
          ? undefined
          : (options.remoteHead ?? REMOTE_HEAD);
      return (
        options.sync ?? {
          ok: true,
          defaultBranch: "trunk",
          sha: "e".repeat(40),
          ...(head === undefined ? {} : { branchHead: head }),
        }
      );
    },
    isAncestor: async (_fullName, ancestor, descendant) =>
      descendant === MERGED || descendant === TARGET
        ? (options.startBeforeTarget ?? true)
        : ancestor === START
          ? (options.isAncestor ?? true)
          : ancestor === TARGET
            ? (options.targetInHead ?? true)
            : (options.baseIsAncestor ?? true),
    readFile: async (_fullName, sha, path) => {
      // PR の本文に足す欄は、いつもないものとする。設定を読んだ回数には数えない。
      if (path !== ".afktory/config.json") {
        if (options.stopDuring === "readTemplate") control.stop(run.id);
        return undefined;
      }
      configReads.push(sha);
      return options.configMissingAt?.includes(sha) === true
        ? undefined
        : "config";
    },
    // 追加した依存の確認が読む、レジストリの設定。設定を読んだ回数には数えない。
    readTreeFile: async (_fullName, sha, path) => {
      const text = (
        sha === START
          ? (options.startRegistryFiles ?? options.registryFiles)
          : options.registryFiles
      )?.[path];
      return text === undefined ? { kind: "absent" } : { kind: "text", text };
    },
    mergeBase: async (_fullName, first, second) => {
      mergeBases.push([first, second]);
      if (second === REMOTE_HEAD && options.mergeBaseOfHead !== undefined) {
        return options.mergeBaseOfHead;
      }
      const found = "mergeBase" in options ? options.mergeBase : START;
      if (found instanceof Error) throw found;
      return found;
    },
    supportsMergeResolution: async () => {
      const supported = options.supportsMerge ?? true;
      if (supported instanceof Error) throw supported;
      return supported;
    },
    conflictMarkerPaths: async (fullName, commit, ours, theirs) => {
      markerReads.push([fullName, commit, ours, theirs]);
      const found = nextMarkers();
      if (found instanceof Error) throw found;
      return found;
    },
    mergeForResolution: async (_fullName, head, target) => {
      merges.push([head, target]);
      const merged = options.merge ?? CLEAN_MERGE;
      if (merged instanceof Error) throw merged;
      return merged;
    },
    sealMerge: async (_fullName, input) => {
      seals.push(input);
      events.push("seal");
      const sealed = options.seal ?? SEALED;
      if (sealed instanceof Error) throw sealed;
      return sealed;
    },
    readIdentity: async () => {
      identityReads.push("read");
      events.push("identity");
      const identity = options.identity ?? IDENTITY;
      if (identity instanceof Error) throw identity;
      return identity;
    },
    readCommitObject: async (_fullName, sha) => {
      objectReads.push(sha);
      const object = options.commitObject ?? COMMIT_OBJECT;
      if (object instanceof Error) throw object;
      return object;
    },
    restoreWorktree: async (_fullName, path, branch, sha) => {
      restores.push([path, branch, sha]);
      if (sha === SEALED) events.push("move");
      prepareOrder.push(`restore ${sha}`);
      const failing =
        restores.length === 1
          ? options.restoreError
          : options.restoreAfterFailureError;
      if (failing !== undefined) throw failing;
    },
    hasWorktree: async () => options.worktreeExists ?? true,
    removeWorktree: async (_fullName, path, branch) => {
      removed.push(`${path} ${branch}`);
    },
    currentBranch: async () => BRANCH,
    commitsBetween: async (_fullName, base, head, range) => {
      if (range?.noMerges === true && options.resolvingCommits !== undefined) {
        return options
          .resolvingCommits(head)
          .map((sha) => ({ sha, message: "m" }));
      }
      sinceBase.push([base, head]);
      const commits = commitsNow();
      commitCalls += 1;
      return commits;
    },
    branchHead: async () =>
      nextBranchHead === undefined
        ? commitsNow().at(-1)?.sha
        : nextBranchHead(),
    isClean: async () => options.clean ?? true,
    changesSince: async (_fullName, from, to) => {
      diffs.push([from, to]);
      // 範囲の起点からの差分は、この実行が足した変更。PR の基点(着手のコミットか、取り込んだ後の基点)からの差分は、PR ぜんたいの変更。
      if (from === REMOTE_HEAD || from === M0) {
        return options.addedChanges ?? [];
      }
      if (from === START || from === MERGED || from === TARGET) {
        if (prChangesFailed < (options.prChangesFailures ?? 0)) {
          prChangesFailed += 1;
          throw new Error("git failed");
        }
        return options.prChanges ?? options.addedChanges ?? [];
      }
      throw new Error(
        `changesSince was asked from an unexpected commit: ${from}`,
      );
    },
    treeDiff: async (_fullName, from, to) => {
      diffReads.push([from, to]);
      const read = options.treeDiff ?? [];
      if (read instanceof Error) throw read;
      return read;
    },
    listSymlinks: async (_fullName, sha) =>
      (options.links?.[sha] ?? []).map((path) => ({ path })),
    writePatch: async (path, from, file) => {
      patches.push([path, from, file]);
      if (options.writePatchError !== undefined) throw options.writePatchError;
    },
  };
  const attemptOf = (runId: string) => options.attempts?.[runId] ?? 1;
  const child =
    options.splitChild === true
      ? createFakeSplitChild({ run }).deps
      : undefined;
  const claimChecks = createFakeClaimChecks();
  for (const [runId, row] of Object.entries(options.claimRows ?? {})) {
    claimChecks.save(runId, row, NOW);
  }
  const deps = {
    ...base,
    claimChecks,
    runRecordings,
    runScreenshots,
    // 撮影のコマンドは、いつも、1つの画面の広い幅の画像だけを書く。
    screenshotFiles: createFakeScreenshotFiles({
      names: ["Search"],
      images: ["1-wide.png"],
    }),
    recordingFiles: { sizeOf: async () => 10 },
    prePrReviews:
      options.prePrReviews ??
      (options.priorFix === undefined
        ? base.prePrReviews
        : createFakePrePrReviews(
            [options.priorFix.review],
            [options.priorFix.fix],
          )),
    mutationTests: createFakeMutationTests(
      options.priorMutationTest === undefined
        ? []
        : [options.priorMutationTest],
    ),
    workLog: {
      countSummaries: async () => 0,
      read: async (runId: string): Promise<WorkLogSource> => {
        const found = options.workLogs?.[runId] ?? {
          lines: [],
          headCut: false,
        };
        if (found instanceof Error) throw found;
        return found;
      },
    },
    // 文書は、すべて PR を作った実行 `run-1` の流れにある。
    runDesigns:
      child?.runDesigns ??
      createFakeRunDesigns(options.designs, () => "run-1", attemptOf),
    splits: child?.splits ?? base.splits,
    runRequirements:
      child?.runRequirements ??
      createFakeRunRequirements(options.requirements, () => "run-1", attemptOf),
    designRedos: {
      findByRun: () => undefined,
      listInFlow: () => [],
      countInFlow: () => options.redone ?? 0,
    },
    issues: { findByWorkItem: () => options.issue },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        reviewFindingFix: true,
        pullRequestReview: true,
        // モデルが違うと、キャッシュを読めないので、答えは `--json-schema` の起動で頼む。
        ...(options.cache === true
          ? {}
          : ({ agentModel: "opus", textModel: "sonnet" } as const)),
        ...options.settings,
      }),
    },
    findingHolds: {
      labelOf: () =>
        options.findingLabel === "unchecked"
          ? undefined
          : (options.findingLabel ?? "present"),
    },
    runs: {
      findById: (id: string) =>
        // 実物の保存先と同じく、実行に書いた段階と、既定のブランチの先頭を、読み直した行に映す。
        id === run.id
          ? {
              ...run,
              targetSha:
                updates.findLast((changes) => changes.targetSha !== undefined)
                  ?.targetSha ?? run.targetSha,
              phase:
                updates.findLast((changes) => changes.phase !== undefined)
                  ?.phase ?? run.phase,
            }
          : child?.runs.findById(id),
      update: (_id: string, changes: RunChanges) => {
        updates.push(changes);
        if (typeof changes.prBody === "string") publishOrder.push("keep copy");
        if (changes.prBody === null) publishOrder.push("clear copy");
        return true;
      },
      listByWorkItem: () => options.earlierRuns ?? [],
      lastPushedSha: () =>
        options.lastPushed === undefined ? REMOTE_HEAD : options.lastPushed,
      listConflictResolutions: () => [],
      listPullRequestCreations: () => [],
      listRevisionPushes: () => [],
      prBodies: (originRunId: string) => {
        copyReads.push(originRunId);
        return options.prCopies ?? [PR_PROSE];
      },
      prBodyHead: () => options.prBodyHead ?? null,
      targetShas: (originRunId: string) => {
        tipReads.push(originRunId);
        return options.recordedTips ?? [MERGED];
      },
    },
    workItems: {
      finish: () => true,
      parkForInput: () => false,
      findById: () => ({
        ...fakeContext(NOW).item,
        ...(options.itemKind === undefined ? {} : { kind: options.itemKind }),
        pattern: null,
        status: itemStatus,
      }),
      setStatus: (
        _id: string,
        from: WorkItemStatus,
        to: WorkItemStatus,
        change: StatusChange,
      ) => {
        changes.push([from, to, change]);
        if (to === "in_review") events.push("finish");
        if (to === "in_review") publishOrder.push("finish");
        const written = from === itemStatus && to !== options.movedBefore;
        if (written && change.run !== undefined) updates.push(change.run);
        return written;
      },
    },
    git,
    openSandbox: async ({
      run: { id },
      mode,
    }: SandboxRequest): Promise<OpenedSandbox> => {
      prepareOrder.push(`open ${id} ${mode}`);
      return {
        ok: true,
        place: { kind: "sandbox", name: "afk-run-1" },
        needsSetup: true,
        markPrepared: () => prepareOrder.push("prepared"),
      };
    },
    openConfinement: async () => ({
      ok: true as const,
      place: {
        kind: "confined" as const,
        paths: {
          worktree: "/w",
          clone: "/c",
          home: "/h",
          outputs: "/data/out",
          runFolders: [],
        },
      },
    }),
    commands: {
      run: async (_cwd: string, command: string) => {
        commands.push(command);
        prepareOrder.push(`run ${command}`);
        return { ok: commandResults.get(command)?.() ?? true, output: "" };
      },
    },
    agent: {
      run: async (request: AgentRequest) => {
        // 本文の主張の判定は、作業と答えの並びを使わず、`requests` にも数えない。
        if (request.launchLabel === "claim_checking") {
          claimRequests.push(request);
          events.push("claims");
          if (options.judgeThrows !== undefined) throw options.judgeThrows;
          return {
            kind: "completed" as const,
            sessionId: "session-claim",
            totalCostUsd: 0,
            resultText: "",
            structuredOutput: JUDGE_VALUE,
            durationMs: 0,
            rateLimit: null,
          };
        }
        requests.push(request);
        if (options.stopDuring === "agent") control.stop(run.id);
        if (options.agentError !== undefined) throw options.agentError;
        // キャッシュを読む起動は、形を渡さず、`json` の囲みの文で答える。本文だけの頼みは、頼む文の書き出しで見分ける。
        const keeping = request.denyToolCalls === true;
        const asksBody =
          request.jsonSchema === BODY_SCHEMA ||
          (keeping && request.prompt.startsWith(BODY_ALONE_PROMPT_START));
        const asksReplies = request.jsonSchema === REPLIES_SCHEMA || keeping;
        if (asksReplies || asksBody) {
          if (options.stopDuring === "replies") control.stop(run.id);
          if (options.replyOutcome !== undefined) return options.replyOutcome;
        }
        // 本文だけの頼みも、作業の結果の並びを使わない。
        if (asksBody) {
          order.push("ask body");
          return answered(keeping, BODY_VALUE);
        }
        // 答えの頼みは、作業の結果の並びを使わない。
        if (asksReplies) {
          currentReplies = nextReplies().drafts;
          order.push("ask");
          return answered(
            keeping,
            currentReplies === undefined ? undefined : REPLIES_VALUE,
          );
        }
        const outcome = nextOutcome();
        if (outcome.sessionId !== null)
          request.onInit({
            sessionId: outcome.sessionId,
            claudeCodeVersion: null,
            model: null,
          });
        return outcome;
      },
    },
    pullRequests: {
      addLabel: async () => ({ ok: true, detail: "" }),
      commentWithFiles: async ({
        number,
        body,
        files,
      }: Parameters<PullRequestHost["commentWithFiles"]>[0]) => {
        publishOrder.push("comment");
        captureComments.push({
          number,
          body,
          files: files.map(({ name }) => name),
        });
        return options.captureAnswer ?? { ok: true, detail: "" };
      },
      push: async ({
        fullName,
        branch,
        sha,
      }: {
        fullName: string;
        branch: string;
        sha: string;
      }) => {
        pushes.push(`${fullName} ${branch} ${sha}`);
        order.push("push");
        publishOrder.push("push");
        events.push("push");
        return options.push ?? { ok: true, detail: "" };
      },
      // 修正の実行は、PR を作らず、探さない。
      create: async (): Promise<never> => {
        throw new Error("a revision run does not create a pull request");
      },
      findOpen: async (): Promise<never> => {
        throw new Error("a revision run does not look for a pull request");
      },
      rewriteBody: async ({
        number,
        rewrite,
      }: {
        number: number;
        rewrite: (body: string) => string;
      }) => {
        publishOrder.push("rewrite");
        rewritten.push({ number, body: rewrite(options.prBody ?? PR_BODY) });
        return options.rewrite ?? { ok: true, detail: "" };
      },
      state: async (): Promise<PullRequestStatus | undefined> => {
        stateReads.push(1);
        if (
          options.statusAfterJudge !== undefined &&
          claimRequests.length > 0
        ) {
          return options.statusAfterJudge;
        }
        if (nextStatus !== undefined) return nextStatus();
        return "prStatus" in options
          ? options.prStatus
          : {
              state: "open",
              mergeable: "mergeable",
              baseRefName: "main",
              headSha: null,
              approved: false,
              autoMerge: false,
            };
      },
    },
    changeRequests: {
      // 保存した答えは、次に読む依頼に入る。
      findByRunId: () => {
        if (options.request === null) return undefined;
        const request = options.request ?? REQUEST;
        return {
          ...request,
          entries: request.entries.map((entry) => ({
            ...entry,
            reply: savedReplies.has(entry.id)
              ? (savedReplies.get(entry.id) ?? null)
              : entry.reply,
          })),
        };
      },
      recordReplies: (replies: readonly EntryReply[], at: Date) => {
        recordedReplies.push({ replies, at });
        for (const { entryId, kind, body } of replies) {
          savedReplies.set(entryId, { kind, body, repliedAt: at });
        }
        order.push("record");
      },
      clearReplies: (entryIds: readonly string[]) => {
        for (const id of entryIds) savedReplies.set(id, null);
      },
    },
    entryReplies: {
      jsonSchema: REPLIES_SCHEMA,
      prBodyJsonSchema: BODY_SCHEMA,
      parse: (value: unknown) =>
        value === REPLIES_VALUE ? currentReplies : undefined,
      parsePrBody: (value: unknown) =>
        (value === REPLIES_VALUE || value === BODY_VALUE) &&
        options.newBody !== null
          ? (options.newBody ?? PR_PROSE)
          : undefined,
      parseResolvedFindings: (value: unknown) =>
        value === REPLIES_VALUE || value === BODY_VALUE
          ? (options.resolvedFindings ?? [])
          : [],
    },
    claimJudge: {
      jsonSchema: "judge-schema",
      parse: (value: unknown) =>
        value === JUDGE_VALUE ? (options.judged ?? []) : undefined,
    },
    leaks: {
      scan: async (input: LeakScanInput) => {
        leakScans.push(input);
        return options.leakScan ?? { kind: "clean" as const };
      },
      scanText: async (input: LeakTextInput) => {
        // 記録の指摘の節の走査は、題が空で、見出しで始まる。
        if (
          input.title === "" &&
          input.body.startsWith("#### PR 前のレビューの指摘")
        ) {
          sectionScans.push(input.body);
          if (options.priorFix?.sectionScan === "found") {
            return {
              kind: "found" as const,
              findings: [
                {
                  kind: "pr_text" as const,
                  rule: "x",
                  field: "body" as const,
                  line: 1,
                },
              ],
            };
          }
          return options.priorFix?.sectionScan === "failed"
            ? { kind: "failed" as const, detail: "betterleaks is gone" }
            : { kind: "clean" as const };
        }
        // 書き直した本文の走査は、マージのコミットのオブジェクトの走査と見分ける。
        if (
          options.newBody !== null &&
          input.body === (options.newBody ?? PR_PROSE)
        ) {
          bodyScans.push(input);
          publishOrder.push("scan body");
          return options.bodyScan ?? { kind: "clean" as const };
        }
        // 判定の理由の走査は、マージのコミットのオブジェクトの走査と見分ける。
        if (
          options.judged !== undefined &&
          input.body === options.judged.map((one) => one.reason).join("\n")
        ) {
          return { kind: "clean" as const };
        }
        objectScans.push(input);
        events.push("scan object");
        return options.objectScan ?? { kind: "clean" as const };
      },
    },
    packageRegistry: {
      lookup: async () => ({ kind: "missing" as const }),
      readRecord: async () => ({ kind: "missing" as const }),
    },
    packageRanges: SEMVER_RANGES,
    readOriginRequest: () => null,
    parseToml: (text: string): unknown => Bun.TOML.parse(text),
    parseYaml: (text: string): unknown => Bun.YAML.parse(text),
    dependencyDeadline: () => new AbortController().signal,
    checkPushTarget: async () =>
      options.pushTarget ?? { kind: "clear" as const },
    extensions: {
      write: async (runDir: string, merged: MergedExtensions) => ({
        dir: `${runDir}/ext`,
        expected: {
          tools: ["Bash", "Edit"],
          disallowedTools: [],
          mcpServers: [],
          pluginName: "afk",
          skills: [],
          agents: [],
          permissionMode: "bypassPermissions",
        },
        record: merged.record,
        findChange: async () => undefined,
      }),
    },
    status: { recordRateLimit: () => undefined },
    clock: { now: () => NOW },
    control,
    pullRequestConflicts: {
      set: (originRunId: string, conflicting: boolean) => {
        conflictMarks.push([originRunId, conflicting]);
      },
    },
    joinableStatus: async (
      _stop: unknown,
      input: Parameters<JoinableStatus>[1],
    ) => {
      joinInputs.push(input);
      if (options.stopDuring === "join") control.stop(run.id);
      return options.joinable;
    },
    log: (message: string) => {
      logged.push(message);
    },
    logError: (message: string, error: unknown) => {
      logged.push(`${message} ${String(error)}`);
      loggedErrors.push(error);
    },
    ids: { generate: () => "nonce" },
    wait: async (milliseconds: number) => {
      waits.push(milliseconds);
    },
    readProductStage: async (_git: unknown, fullName: string, sha: string) => {
      productReads.push([fullName, sha]);
      return {
        ok: true as const,
        stage: { ...EMPTY_STAGE, stage: "product" as const },
      };
    },
    readRepositoryStage: async (
      _git: unknown,
      _fullName: string,
      sha: string,
    ) => {
      stageReads.push(sha);
      if (options.agentsAt === sha) {
        return {
          ...EMPTY_STAGE,
          agents: [{ name: "helper", source: ".claude/agents/helper.md" }],
        };
      }
      return options.extensionBrokenAt === sha
        ? {
            ...EMPTY_STAGE,
            skills: ["lint", "Lint"].map((name) => ({
              name,
              source: `.claude/skills/${name}`,
            })),
          }
        : EMPTY_STAGE;
    },
    parseRepoConfig: (text: string | undefined) =>
      text === "config"
        ? { kind: "present" as const, config: options.config ?? CONFIG }
        : { kind: "missing" as const },
    cleanups: {
      schedule: () => {},
      take: () => undefined,
    },
  };
  const runWorkItem = createRunWorkItem(deps);
  const latest = (): RunChanges =>
    updates.reduce<RunChanges>((all, update) => ({ ...all, ...update }), {});
  return {
    start: () => runWorkItem(run.id),
    updates,
    latest,
    changes,
    requests,
    claimRequests,
    commands,
    restores,
    patches,
    removed,
    pushes,
    syncs,
    productReads,
    syncedBranches,
    sinceBase,
    mergeBases,
    merges,
    seals,
    events,
    logged,
    loggedErrors,
    conflictMarks,
    joinInputs,
    markerReads,
    prepareOrder,
    stateReads,
    waits,
    tipReads,
    configReads,
    stageReads,
    diffs,
    diffReads,
    leakScans,
    identityReads,
    objectReads,
    objectScans,
    rewritten,
    sectionScans,
    publishOrder,
    captureComments,
    runRecordings,
    runScreenshots,
    bodyScans,
    copyReads,
    control,
    recordedReplies,
    savedReplies,
    order,
    claimChecks,
  };
}

// 準備を終えて、公開の途中まで進んだ修正の実行。範囲の起点は決まっている。
const PUBLISHING: Run = {
  ...REVISION,
  phase: "publishing",
  baseSha: REMOTE_HEAD,
  sessionId: "session-9",
  costUsd: 1,
  activeMs: 60_000,
};

describe("a revision run", () => {
  describe("for a run that started with a design", () => {
    test("does not write a design and asks the agent no read-only request", async () => {
      const world = setUp({ run: { ...REVISION, pattern: "design_first" } });

      await world.start();

      expect(world.requests.map((request) => request.readOnly)).toEqual([
        false,
        false,
      ]);
    });

    test("does not hand a design over in the request of the fix", async () => {
      const world = setUp({ run: { ...REVISION, pattern: "design_first" } });

      await world.start();

      expect(world.requests[0]?.prompt).not.toContain("設計");
    });
  });

  describe("when everything passes", () => {
    test("puts the work item back in review as a pull request update", async () => {
      const world = setUp();

      await world.start();

      expect(world.changes).toEqual([
        [
          "running",
          "in_review",
          expect.objectContaining({
            at: NOW,
            actor: "factory",
            reason: "pr_updated",
            runId: "run-2",
          }),
        ],
      ]);
    });

    test("writes the success of the run with the status in one change", async () => {
      const world = setUp();

      await world.start();

      expect(world.changes[0]?.[2].run).toEqual({
        result: "succeeded",
        pushedSha: NEW_COMMIT,
        finishedAt: NOW,
        changeSummary: EMPTY_SUMMARY,
      });
    });

    describe("the summary of the changes", () => {
      test("records the size and the flags of the whole pull request", async () => {
        const world = setUp({
          prChanges: [fileChange("CLAUDE.md"), fileChange("logo.png")],
          treeDiff: [
            countedChange("CLAUDE.md", 10, 2),
            countedChange("logo.png", null, null),
          ],
        });

        await world.start();

        expect(world.changes[0]?.[2].run?.changeSummary).toEqual({
          fileCount: 2,
          addedLines: 10,
          deletedLines: 2,
          binaryFileCount: 1,
          productionLines: 12,
          flags: [{ kind: "agent_instructions", count: 1 }],
        });
      });

      test("flags a test file that gained a skip marker in the whole pull request", async () => {
        const oid = "c".repeat(40);
        const world = setUp({
          prChanges: [{ ...fileChange("src/a.test.ts"), status: "A" }],
          treeDiff: [
            {
              ...countedChange("src/a.test.ts", 1, 0),
              status: "A",
              newOid: oid,
            },
          ],
          blobs: { [oid]: 'test.skip("a", () => {});\n' },
        });

        await world.start();

        expect(world.changes[0]?.[2].run?.changeSummary?.flags).toEqual([
          { kind: "test_skipped", count: 1 },
        ]);
      });

      test("reads the diff of the whole pull request, from the start commit to the pushed head", async () => {
        const world = setUp();

        await world.start();

        expect(world.diffReads).toEqual([[START, NEW_COMMIT]]);
      });

      test("reads the diff from the same commit as the flags, when the pull request base moved", async () => {
        const world = setUp({ mergeBase: MERGED });

        await world.start();

        expect(world.diffReads).toEqual([[MERGED, NEW_COMMIT]]);
      });

      test("does not read the diff of a run that fails before the push", async () => {
        const world = setUp({ clean: false });

        await world.start();

        expect(world.diffReads).toEqual([]);
      });

      test("still succeeds when the diff cannot be read", async () => {
        const world = setUp({ treeDiff: new Error("git failed") });

        await world.start();

        expect(world.changes[0]?.[2].run).toEqual({
          result: "succeeded",
          pushedSha: NEW_COMMIT,
          finishedAt: NOW,
        });
      });

      test("records the changes that need caution, of the whole pull request", async () => {
        const world = setUp({
          prChanges: [fileChange("CLAUDE.md")],
          treeDiff: [countedChange("CLAUDE.md", 10, 2)],
        });

        await world.start();

        expect(world.changes[0]?.[2].run?.changeSummary?.flags).toEqual([
          { kind: "agent_instructions", count: 1 },
        ]);
      });

      test("logs that the diff could not be read", async () => {
        const world = setUp({ treeDiff: new Error("git failed") });

        await world.start();

        expect(world.logged).toEqual([
          "Failed to read the diff of run run-2: Error: git failed",
        ]);
      });

      test("still pushes the commit when the diff cannot be read", async () => {
        const world = setUp({ treeDiff: new Error("git failed") });

        await world.start();

        expect(world.pushes).toEqual([`acme/blog ${BRANCH} ${NEW_COMMIT}`]);
      });

      test("writes the same record into the pull request body, and that it was not seen, when the diff cannot be read", async () => {
        const read = setUp({ prChanges: [fileChange("CLAUDE.md")] });
        const failed = setUp({
          prChanges: [fileChange("CLAUDE.md")],
          treeDiff: new Error("git failed"),
        });

        await read.start();
        await failed.start();

        expect(failed.rewritten[0]?.body).toBe(
          read.rewritten[0]?.body.replace(
            "- エージェントへの指示",
            "- 差分で中身を確認できないファイルを変えた（バイナリとして扱われたコードなど）: `CLAUDE.md`\n- エージェントへの指示",
          ),
        );
      });
    });

    test("pushes the verified commit to the branch of the pull request", async () => {
      const world = setUp();

      await world.start();

      expect(world.pushes).toEqual([`acme/blog ${BRANCH} ${NEW_COMMIT}`]);
    });

    test("rewrites only the factory record of the body of the pull request", async () => {
      const world = setUp();

      await world.start();

      expect(world.rewritten[0]?.body).toStartWith(
        "人が書いた本文\n\n<details>",
      );
    });

    test("keeps the line that closes the Issue once, above the new record", async () => {
      const world = setUp({
        issue: ISSUE,
        prBody: `人が書いた本文\n\nCloses #27\n\n${PR_BODY.slice("人が書いた本文\n\n".length)}`,
      });

      await world.start();

      expect(
        world.rewritten[0]?.body
          .split("\n")
          .filter((line) => line === "Closes #27"),
      ).toHaveLength(1);
    });

    test("wraps the closing words above the record, which a pull request of an earlier version may have", async () => {
      const world = setUp({
        issue: ISSUE,
        prBody: `Fixes #12\n\nCloses #27\n\n${PR_BODY.slice("人が書いた本文\n\n".length)}`,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toStartWith(
        "`Fixes` #12\n\nCloses #27\n\n<details>",
      );
    });

    test("leaves the closing words below the record as a person wrote them", async () => {
      const world = setUp({ prBody: `${PR_BODY}\n\nFixes #12` });

      await world.start();

      expect(world.rewritten[0]?.body).toEndWith("\n\nFixes #12");
    });

    test("replaces the old record in the body", async () => {
      const world = setUp();

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("古い記録");
    });

    test("records the verified checks in the new record", async () => {
      const world = setUp();

      await world.start();

      expect(world.rewritten[0]?.body).toContain("`test`: 通った");
    });

    test("keeps the pull request that the run was copied from", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest()).not.toHaveProperty("prNumber");
    });

    test("asks the agent for the work, then for the replies, and not for any pull request text", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.map((request) => request.jsonSchema)).toEqual([
        null,
        REPLIES_SCHEMA,
      ]);
    });

    test("records implementing for the work and replying for the replies, which are asked after the checks", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.map((request) => request.launchLabel)).toEqual([
        "implementing",
        "replying",
      ]);
    });

    test("records fixing for the fix after a failed check, and replying for the replies after it", async () => {
      const world = setUp({ commandResults: { "bun test": [false, true] } });

      await world.start();

      expect(world.requests.map((request) => request.launchLabel)).toEqual([
        "implementing",
        "fixing",
        "replying",
      ]);
    });

    test("records replying again for the second ask when the first answer is unusable", async () => {
      const world = setUp({ replies: [undefined, FIXED] });

      await world.start();

      expect(world.requests.map((request) => request.launchLabel)).toEqual([
        "implementing",
        "replying",
        "replying",
      ]);
    });

    test("starts a new agent session", async () => {
      const world = setUp({ run: { ...REVISION, sessionId: null } });

      await world.start();

      expect(world.requests[0]?.resumeSessionId).toBeNull();
    });

    test("asks for the change request, fenced as data", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        "<change-request-nonce>\nRename the helper to findPosts.\n</change-request-nonce>",
      );
    });

    test("tells the agent where the commits of the pull request are", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.prompt).toContain(`git log ${START}..HEAD`);
    });

    test("works in the worktree of the run that created the pull request", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.cwd).toBe(WORKTREE);
    });

    test("reads the product extension at the commit copied from the run that created the pull request", async () => {
      const world = setUp({
        run: {
          ...REVISION,
          extensionRepository: "acme/blog-kit",
          extensionSha: "e".repeat(40),
        },
      });

      await world.start();

      expect(world.productReads).toEqual([["acme/blog-kit", "e".repeat(40)]]);
    });

    test("does not sync the extension repository again", async () => {
      const world = setUp({
        run: {
          ...REVISION,
          extensionRepository: "acme/blog-kit",
          extensionSha: "e".repeat(40),
        },
      });

      await world.start();

      expect(world.syncs).toEqual(["acme/blog"]);
    });

    test("reads no product extension for a pull request that started without one", async () => {
      const world = setUp();

      await world.start();

      expect(world.productReads).toEqual([]);
    });

    test("syncs the clone", async () => {
      const world = setUp();

      await world.start();

      expect(world.syncs).toEqual(["acme/blog"]);
    });

    test("asks the sync for the head of the branch of the pull request", async () => {
      const world = setUp();

      await world.start();

      expect(world.syncedBranches).toEqual([BRANCH]);
    });

    test("sets the worktree to the head of the branch on origin before any agent work", async () => {
      const world = setUp();

      await world.start();

      expect(world.restores[0]).toEqual([WORKTREE, BRANCH, REMOTE_HEAD]);
    });

    test("writes the head as the range base of the run", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest().baseSha).toBe(REMOTE_HEAD);
    });

    test("writes the tip of the default branch that the sync read as the target of the run", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest().targetSha).toBe("e".repeat(40));
    });

    test("runs the setup commands again before the agent", async () => {
      const world = setUp();

      await world.start();

      expect(world.commands).toEqual(["bun install", "bun test"]);
    });

    // PR を作ったときに、前の VM は消えている。
    test("prepares in a new sandbox when the repository needs Docker", async () => {
      const world = setUp({
        config: {
          ...CONFIG,
          requires: ["docker"],
          services: ["docker compose up"],
        },
      });

      await world.start();

      const from = world.prepareOrder.indexOf(`open ${REVISION.id} new`);
      expect([
        world.prepareOrder.slice(from, from + 3),
        world.requests[0]?.place.kind,
        world.latest().placeKind,
      ]).toEqual([
        [`open ${REVISION.id} new`, "run docker compose up", "run bun install"],
        "sandbox",
        "sandbox",
      ]);
    });

    test("verifies the commits from the range base to the head of the branch", async () => {
      const world = setUp();

      await world.start();

      expect(world.sinceBase[0]).toEqual([REMOTE_HEAD, NEW_COMMIT]);
    });

    test("scans the commits after the range base, reading the exclusions from the start commit", async () => {
      const world = setUp();

      await world.start();

      expect(world.leakScans).toMatchObject([
        {
          fullName: "acme/blog",
          from: REMOTE_HEAD,
          ignoreFrom: START,
          to: NEW_COMMIT,
        },
      ]);
    });

    test("flags the changes of the whole pull request", async () => {
      const world = setUp({
        prChanges: [fileChange("CLAUDE.md")],
        addedChanges: [],
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain("`CLAUDE.md`");
    });

    test("flags the references that the commit messages of the whole pull request close", async () => {
      const world = setUp({
        commits: [
          [
            {
              sha: NEW_COMMIT,
              message: `fix: rename the helper\n\nCloses acme/api#3\n\n${TRAILER}`,
            },
          ],
        ],
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "コミットのメッセージに閉じる語があり、マージすると Issue か PR が閉じる: `acme/api#3`",
      );
    });

    describe("when the commit messages close the Issue of the factory", () => {
      const NEW_PROSE = "新しい本文";
      const CLOSING_COMMITS: Options["commits"] = [
        [
          {
            sha: NEW_COMMIT,
            message: `fix: rename the helper\n\nCloses #27\n\n${TRAILER}`,
          },
        ],
      ];

      test("flags them when the body only refers to the Issue", async () => {
        const world = setUp({
          newBody: NEW_PROSE,
          issue: ISSUE,
          prBody: `${PR_PROSE}\n\nRefs #27\n\n${OLD_RECORD}`,
          commits: CLOSING_COMMITS,
        });

        await world.start();

        expect([
          world.rewritten[0]?.body,
          world.changes[0]?.[2].run?.changeSummary?.flags,
        ]).toEqual([
          expect.stringContaining(
            "コミットのメッセージに閉じる語があり、マージすると Issue か PR が閉じる: `#27`",
          ),
          expect.arrayContaining([{ kind: "closing_reference", count: 1 }]),
        ]);
      });

      test("flags them when a person kept the text and the line that refers to the Issue", async () => {
        const world = setUp({
          issue: ISSUE,
          prBody: `人が書いた本文\n\nRefs #27\n\n${OLD_RECORD}`,
          commits: CLOSING_COMMITS,
        });

        await world.start();

        expect(world.rewritten[0]?.body).toContain(
          "マージすると Issue か PR が閉じる: `#27`",
        );
      });

      test("flags them when the new body lists a part that the agent left out", async () => {
        const world = setUp({
          newBody:
            "## 依頼の範囲で対応しなかったこと\n\n- 並べ替え\n  - 理由: 大きい\n  - エージェントの判断で対応しなかった",
          issue: ISSUE,
          prBody: `${PR_PROSE}\n\nCloses #27\n\n${OLD_RECORD}`,
          commits: CLOSING_COMMITS,
        });

        await world.start();

        expect([
          world.rewritten[0]?.body,
          world.changes[0]?.[2].run?.changeSummary?.flags,
        ]).toEqual([
          expect.stringContaining("\n\nRefs #27\n\n<details>"),
          expect.arrayContaining([{ kind: "closing_reference", count: 1 }]),
        ]);
      });

      test("does not flag them when the body closes the Issue", async () => {
        const world = setUp({
          newBody: NEW_PROSE,
          issue: ISSUE,
          prBody: `${PR_PROSE}\n\nCloses #27\n\n${OLD_RECORD}`,
          commits: CLOSING_COMMITS,
        });

        await world.start();

        expect([
          world.rewritten[0]?.body,
          world.changes[0]?.[2].run?.changeSummary?.flags,
        ]).toEqual([
          expect.not.stringContaining("`#27`"),
          expect.not.arrayContaining([{ kind: "closing_reference", count: 1 }]),
        ]);
      });
    });

    test("reads the commit messages of the whole pull request from the base of the pull request", async () => {
      const world = setUp();

      await world.start();

      expect(world.sinceBase.at(-1)).toEqual([START, NEW_COMMIT]);
    });

    test("writes the cost and the time of the run itself, with the call for the replies", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest()).toMatchObject({
        costUsd: 1,
        activeMs: 60_000 + REPLY_DURATION_MS,
      });
    });

    test("notes that the record could not be rewritten and still succeeds", async () => {
      const world = setUp({ rewrite: { ok: false, detail: "forbidden" } });

      await world.start();

      expect(world.changes[0]?.[2].run).toEqual({
        result: "succeeded",
        pushedSha: NEW_COMMIT,
        finishedAt: NOW,
        changeSummary: EMPTY_SUMMARY,
        failureDetail: "could not rewrite the factory record: forbidden",
      });
    });

    test("writes the success on the run alone when the work item moved", async () => {
      const world = setUp({ movedBefore: "in_review" });

      await world.start();

      expect(world.updates.at(-1)).toEqual({
        result: "succeeded",
        pushedSha: NEW_COMMIT,
        finishedAt: NOW,
        changeSummary: EMPTY_SUMMARY,
        failureDetail: "work item moved before review",
      });
    });
  });

  describe("the body of the pull request", () => {
    const NEW_PROSE = "新しい本文";
    const NO_COPY =
      "the pull request body was not updated: the factory has no copy of the body that it wrote";
    const NO_BODY =
      "the pull request body was not updated: the agent did not return a new body";
    const EDITED =
      "the pull request body was not updated: a person edited it after the factory wrote it";
    const detailOf = (world: ReturnType<typeof setUp>) =>
      world.changes[0]?.[2].run?.failureDetail;

    test("replaces the text of the agent above the record with the new body", async () => {
      const world = setUp({ newBody: NEW_PROSE });

      await world.start();

      expect(world.rewritten[0]?.body).toStartWith(
        `${NEW_PROSE}\n\n<details>\n\n<summary>ファクトリーの記録</summary>`,
      );
    });

    test("writes the body of the pull request once", async () => {
      const world = setUp({ newBody: NEW_PROSE });

      await world.start();

      expect(world.rewritten).toHaveLength(1);
    });

    test("rewrites the record in the same write", async () => {
      const world = setUp({ newBody: NEW_PROSE });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("古い記録");
    });

    test("keeps the closing line of the factory between the new body and the record", async () => {
      const world = setUp({
        newBody: NEW_PROSE,
        issue: ISSUE,
        prBody: `${PR_PROSE}\n\nCloses #27\n\n${OLD_RECORD}`,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toStartWith(
        `${NEW_PROSE}\n\nCloses #27\n\n<details>`,
      );
    });

    test("replaces the text and keeps the line that refers to the Issue without closing it", async () => {
      const world = setUp({
        newBody: NEW_PROSE,
        issue: ISSUE,
        prBody: `${PR_PROSE}\n\nRefs #27\n\n${OLD_RECORD}`,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toStartWith(
        `${NEW_PROSE}\n\nRefs #27\n\n<details>`,
      );
    });

    test("remembers the new text as the copy that a later run compares with", async () => {
      const world = setUp({ newBody: NEW_PROSE });

      await world.start();

      expect(world.latest().prBody).toBe(NEW_PROSE);
    });

    test("wraps the closing words of the new body, and remembers the wrapped text", async () => {
      const world = setUp({ newBody: "Fixes #12" });

      await world.start();

      expect([
        world.rewritten[0]?.body.slice(0, 11),
        world.latest().prBody,
      ]).toEqual(["`Fixes` #12", "`Fixes` #12"]);
    });

    test("leaves out the images of the item, and remembers the text without them", async () => {
      const world = setUp({
        newBody:
          "新しい本文\n\n![shot](https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd)",
      });

      await world.start();

      expect(world.latest().prBody?.trim()).toBe(NEW_PROSE);
      expect(world.rewritten[0]?.body).toStartWith(NEW_PROSE);
      expect(world.rewritten[0]?.body).not.toContain("user-attachments");
    });

    test("scans the text again after an image was taken out of it", async () => {
      const world = setUp({
        newBody:
          "gh<https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd>p_1",
        objectScan: {
          kind: "found",
          findings: [{ kind: "pr_text", rule: "x", field: "body", line: 1 }],
        },
      });

      await world.start();

      expect([world.latest().failureKind, world.pushes]).toEqual([
        "leak_found",
        [],
      ]);
    });

    test("keeps the current text when the new body was only an image", async () => {
      const world = setUp({
        newBody:
          "![shot](https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd)",
      });

      await world.start();

      expect([
        world.rewritten[0]?.body.startsWith(PR_PROSE),
        detailOf(world),
      ]).toEqual([
        true,
        "the pull request body was not updated: nothing was left of the new body without the references to the images",
      ]);
    });

    test("reads the copy of the run that created the pull request, before the work and before the replies", async () => {
      const world = setUp();

      await world.start();

      expect(world.copyReads).toEqual(["run-1", "run-1"]);
    });

    test("gives the agent the copy in a fence, when it asks for the replies", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        `<current-pr-body-nonce>\n${PR_PROSE}\n</current-pr-body-nonce>`,
      );
    });

    test("does not say that the test flags were not checked, because this run checked them", async () => {
      const world = setUp();

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("確かめていない");
    });

    test("flags the test files as unread when the diff cannot be read", async () => {
      const world = setUp({
        prChanges: [{ ...fileChange("src/a.test.ts"), status: "A" }],
        treeDiff: new Error("git failed"),
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "テストのファイルを読めず、飛ばす書き方を確認していない: `src/a.test.ts`",
      );
    });

    test("asks for the section of the changed tests, from the changes of the whole pull request", async () => {
      const world = setUp({ prChanges: [fileChange("src/a.test.ts")] });

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        "<changed-tests-nonce>\nsrc/a.test.ts\n</changed-tests-nonce>",
      );
    });

    test("does not ask for the section when the test file only gained lines", async () => {
      const world = setUp({
        prChanges: [fileChange("src/a.test.ts")],
        treeDiff: [countedChange("src/a.test.ts", 3, 0)],
      });

      await world.start();

      expect(world.requests[1]?.prompt).not.toContain("既存のテスト");
    });

    describe("the files that changed since the body was written", () => {
      const WRITTEN = "8".repeat(40);

      test("are read up to the start of the run and handed over with the body before the work", async () => {
        const world = setUp({
          prBodyHead: WRITTEN,
          treeDiff: [countedChange("src/merged.ts", 3, 1)],
        });

        await world.start();

        expect(world.diffReads).toContainEqual([WRITTEN, REMOTE_HEAD]);
        expect(world.requests[0]?.prompt).toContain(
          `<current-pr-body-nonce>\n${PR_PROSE}\n</current-pr-body-nonce>\n\n<changed-since-body-nonce>\nsrc/merged.ts\n</changed-since-body-nonce>`,
        );
      });

      test.each([
        ["asks", "the factory has a copy of the body", [PR_PROSE], true],
        ["does not ask", "the factory has no copy of the body", [], false],
      ])(
        "the fix of a failed check %s to do the touched checks again when %s",
        async (_asks, _case, prCopies, asked) => {
          const world = setUp({
            prCopies,
            commandResults: { "bun test": [false, true] },
          });

          await world.start();

          expect(
            world.requests[1]?.prompt.includes(
              "直した後のコードでやり直してください。",
            ),
          ).toBe(asked);
        },
      );

      test("are not handed over before the work when the factory has no copy of the body", async () => {
        const world = setUp({ prCopies: [], prBodyHead: WRITTEN });

        await world.start();

        expect(world.requests[0]?.prompt).not.toContain("current-pr-body");
      });

      test("are read up to the verified commit and handed over", async () => {
        const world = setUp({
          prBodyHead: WRITTEN,
          treeDiff: [countedChange("src/merged.ts", 3, 1)],
        });

        await world.start();

        expect(world.diffReads).toContainEqual([WRITTEN, NEW_COMMIT]);
        expect(world.requests[1]?.prompt).toContain(
          "<changed-since-body-nonce>\nsrc/merged.ts\n</changed-since-body-nonce>",
        );
      });

      test.each([
        ["no run recorded the commit", {}],
        [
          "the diff cannot be read",
          { prBodyHead: WRITTEN, treeDiff: new Error("git failed") },
        ],
      ])("are left out when %s", async (_case, options) => {
        const world = setUp(options);

        await world.start();

        expect(world.requests[1]?.prompt).toContain(
          "今の本文にある前の確認は、消すか、未確認と書いてください。",
        );
      });
    });

    test("asks for the section when the test file lost a line", async () => {
      const world = setUp({
        prChanges: [fileChange("src/a.test.ts")],
        treeDiff: [countedChange("src/a.test.ts", 3, 1)],
      });

      await world.start();

      expect(world.requests[1]?.prompt).toContain("既存のテスト");
    });

    test("saves the replies even when the changes cannot be read before them", async () => {
      const world = setUp({
        prChanges: [fileChange("src/a.test.ts")],
        prChangesFailures: 2,
      });

      await world.start();

      expect(world.recordedReplies).toHaveLength(1);
    });

    test("asks for the replies without the section when the changes cannot be read before them", async () => {
      const world = setUp({
        prChanges: [fileChange("src/a.test.ts")],
        prChangesFailures: 1,
      });

      await world.start();

      expect(world.requests[1]?.prompt).not.toContain("既存のテスト");
    });

    test("reads the changes again at the publication when the first read failed", async () => {
      const world = setUp({
        prChanges: [fileChange("package.json")],
        prChangesFailures: 1,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "依存の宣言かロックファイルを変えた",
      );
    });

    test("logs the changes that could not be read before the replies", async () => {
      const world = setUp({ prChangesFailures: 1 });

      await world.start();

      expect(world.logged).toContain(
        `Failed to read the changes of run ${REVISION.id} before the replies: Error: git failed`,
      );
    });

    test("does not ask for the section when no test changed", async () => {
      const world = setUp({ prChanges: [fileChange("src/a.ts")] });

      await world.start();

      expect(world.requests[1]?.prompt).not.toContain("既存のテスト");
    });

    test("asks for the body in the same call as the replies", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests).toHaveLength(2);
    });

    test("scans the new body", async () => {
      const world = setUp({ newBody: NEW_PROSE });

      await world.start();

      expect(world.bodyScans.map((scan) => scan.body)).toEqual([NEW_PROSE]);
    });

    test("scans the new body before the push, keeps the copy before it writes, and writes before the work item goes back to review", async () => {
      const world = setUp({ newBody: NEW_PROSE });

      await world.start();

      expect(world.publishOrder).toEqual([
        "scan body",
        "push",
        "keep copy",
        "rewrite",
        "finish",
      ]);
    });

    test("fails with leak_found, and pushes nothing, when the new body holds a secret", async () => {
      const world = setUp({
        newBody: NEW_PROSE,
        bodyScan: {
          kind: "found",
          findings: [{ kind: "pr_text", rule: "rule", field: "body", line: 1 }],
        },
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.pushes,
        world.rewritten,
      ]).toEqual(["leak_found", [], []]);
    });

    test("fails with leak_scan_failed, and pushes nothing, when the new body cannot be scanned", async () => {
      const world = setUp({
        newBody: NEW_PROSE,
        bodyScan: { kind: "failed", detail: "betterleaks is missing" },
      });

      await world.start();

      expect([world.latest().failureKind, world.pushes]).toEqual([
        "leak_scan_failed",
        [],
      ]);
    });

    test("keeps the text and notes it when the agent returns no body", async () => {
      const world = setUp({ newBody: null });

      await world.start();

      expect([
        world.rewritten[0]?.body.slice(0, PR_PROSE.length),
        detailOf(world),
      ]).toEqual([PR_PROSE, NO_BODY]);
    });

    test("still rewrites the record when the agent returns no body", async () => {
      const world = setUp({ newBody: null });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("古い記録");
    });

    test("keeps the text and notes it when the factory has no copy", async () => {
      const world = setUp({ prCopies: [], newBody: NEW_PROSE });

      await world.start();

      expect([
        world.rewritten[0]?.body.slice(0, PR_PROSE.length),
        detailOf(world),
      ]).toEqual([PR_PROSE, NO_COPY]);
    });

    test("tells the agent that the body is not rewritten when the factory has no copy", async () => {
      const world = setUp({ prCopies: [] });

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        "この PR の本文は、今回は書き換えません。",
      );
    });

    test("does not scan a body that it does not use", async () => {
      const world = setUp({ prCopies: [], newBody: NEW_PROSE });

      await world.start();

      expect(world.bodyScans).toEqual([]);
    });

    test("keeps the text and notes it when a person edited the body", async () => {
      const world = setUp({
        newBody: NEW_PROSE,
        prBody: `人が直した本文\n\n${OLD_RECORD}`,
      });

      await world.start();

      expect([world.rewritten[0]?.body.slice(0, 7), detailOf(world)]).toEqual([
        "人が直した本文",
        EDITED,
      ]);
    });

    test("still rewrites the record when a person edited the body", async () => {
      const world = setUp({
        newBody: NEW_PROSE,
        prBody: `人が直した本文\n\n${OLD_RECORD}`,
      });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("古い記録");
    });

    test("keeps what a person added below the record when it replaces the text", async () => {
      const world = setUp({
        newBody: NEW_PROSE,
        prBody: `${PR_PROSE}\n\n${OLD_RECORD}\n\n人が足した文`,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toEndWith("</details>\n\n人が足した文");
    });

    test("clears the copy that it kept before the write when the text was not replaced", async () => {
      const world = setUp({
        newBody: NEW_PROSE,
        prBody: `人が直した本文\n\n${OLD_RECORD}`,
      });

      await world.start();

      expect(world.latest().prBody).toBeNull();
    });

    test("keeps the text and notes the limit when the new body is too long", async () => {
      const world = setUp({ newBody: "a".repeat(PR_BODY_MAX_LENGTH + 1) });

      await world.start();

      expect([
        world.rewritten[0]?.body.slice(0, PR_PROSE.length),
        detailOf(world),
      ]).toEqual([
        PR_PROSE,
        `the pull request body was not updated: the new body is ${PR_BODY_MAX_LENGTH + 1} characters, over the limit of ${PR_BODY_MAX_LENGTH}`,
      ]);
    });

    test("uses a new body of exactly the limit", async () => {
      const world = setUp({ newBody: "a".repeat(PR_BODY_MAX_LENGTH) });

      await world.start();

      expect(world.latest().prBody).toHaveLength(PR_BODY_MAX_LENGTH);
    });

    test("clears the copy and notes the failure when the write is known to have failed", async () => {
      const world = setUp({
        newBody: NEW_PROSE,
        rewrite: { ok: false, detail: "forbidden" },
      });

      await world.start();

      expect([world.latest().prBody, detailOf(world)]).toEqual([
        null,
        "could not rewrite the factory record: forbidden",
      ]);
    });

    test("keeps the copy when it is not known whether the write happened", async () => {
      const world = setUp({
        newBody: NEW_PROSE,
        rewrite: { ok: false, detail: "timed out", unconfirmed: true },
      });

      await world.start();

      expect([world.latest().prBody, detailOf(world)]).toEqual([
        NEW_PROSE,
        "could not rewrite the factory record: timed out",
      ]);
    });

    test("refreshes the next time when the write happened but its result was lost", async () => {
      // 前の実行が書いた文(新しい控え)が GitHub にあり、控えには、古い文もある。
      const world = setUp({
        newBody: "もっと新しい本文",
        prCopies: [NEW_PROSE, PR_PROSE],
        prBody: `${NEW_PROSE}\n\n${OLD_RECORD}`,
      });

      await world.start();

      expect([world.rewritten[0]?.body.slice(0, 8), detailOf(world)]).toEqual([
        "もっと新しい本文",
        undefined,
      ]);
    });

    test("refreshes when the run stopped after it kept the copy and before it wrote", async () => {
      // 控えは新しい文だが、GitHub には、まだ古い文がある。
      const world = setUp({
        newBody: "もっと新しい本文",
        prCopies: [NEW_PROSE, PR_PROSE],
        prBody: `${PR_PROSE}\n\n${OLD_RECORD}`,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toStartWith("もっと新しい本文");
    });

    test("gives the agent the newest copy as the current body", async () => {
      const world = setUp({ prCopies: [NEW_PROSE, PR_PROSE] });

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        `<current-pr-body-nonce>\n${NEW_PROSE}\n</current-pr-body-nonce>`,
      );
    });

    test("still takes a text that matches no copy as the edit of a person", async () => {
      const world = setUp({
        newBody: "もっと新しい本文",
        prCopies: [NEW_PROSE, PR_PROSE],
        prBody: `人が直した本文\n\n${OLD_RECORD}`,
      });

      await world.start();

      expect([world.rewritten[0]?.body.slice(0, 7), detailOf(world)]).toEqual([
        "人が直した本文",
        EDITED,
      ]);
    });

    describe("the line in the record", () => {
      const LINE =
        "本文のエージェントが書いた部分は、直近の push で更新していません。理由: ";

      test("is absent when the text was replaced", async () => {
        const world = setUp({ newBody: NEW_PROSE });

        await world.start();

        expect(world.rewritten[0]?.body).not.toContain("更新していません");
      });

      test("says that the body was changed when a person edited it", async () => {
        const world = setUp({
          newBody: NEW_PROSE,
          prBody: `人が直した本文\n\n${OLD_RECORD}`,
        });

        await world.start();

        expect(world.rewritten[0]?.body).toContain(
          `${LINE}ファクトリーが書いた後に、本文が変わっていました`,
        );
      });

      test("says that the factory has no copy", async () => {
        const world = setUp({ prCopies: [] });

        await world.start();

        expect(world.rewritten[0]?.body).toContain(
          `${LINE}ファクトリーが前に書いた本文の控えがありません`,
        );
      });

      test("says that the agent returned no body", async () => {
        const world = setUp({ newBody: null });

        await world.start();

        expect(world.rewritten[0]?.body).toContain(
          `${LINE}エージェントが、書き直した本文を返しませんでした`,
        );
      });

      test("says that the new body was only a reference to an image", async () => {
        const world = setUp({
          newBody:
            "![shot](https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd)",
        });

        await world.start();

        expect(world.rewritten[0]?.body).toContain(
          `${LINE}書き直した本文が、画像への参照を除くと空になりました`,
        );
      });

      test("says that the body was too long", async () => {
        const world = setUp({ newBody: "a".repeat(PR_BODY_MAX_LENGTH + 1) });

        await world.start();

        expect(world.rewritten[0]?.body).toContain(
          `${LINE}書き直した本文が、長さの上限を超えました`,
        );
      });

      test("sits inside the record, under its summary", async () => {
        const world = setUp({ newBody: null });

        await world.start();

        expect(world.rewritten[0]?.body).toContain(
          `<summary>ファクトリーの記録</summary>\n\n${LINE}`,
        );
      });
    });

    test("says in the record that the template of the config is missing", async () => {
      const world = setUp({ config: { ...CONFIG, prTemplate: "docs/pr.md" } });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "設定の `prTemplate` のファイルが見つからないので、その欄を本文に追加できません: `docs/pr.md`",
      );
    });

    test("says it too when the body is not updated", async () => {
      const world = setUp({
        newBody: null,
        config: { ...CONFIG, prTemplate: "docs/pr.md" },
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "設定の `prTemplate` のファイルが見つからないので、その欄を本文に追加できません: `docs/pr.md`",
      );
    });

    test("does not push after a stop while looking for the template of the config", async () => {
      const world = setUp({
        prCopies: [],
        config: { ...CONFIG, prTemplate: "docs/pr.md" },
        stopDuring: "readTemplate",
      });

      await world.start();

      expect(world.pushes).toEqual([]);
    });

    test("still succeeds when the body is not updated", async () => {
      const world = setUp({ newBody: null });

      await world.start();

      expect(world.changes[0]?.[2].run?.result).toBe("succeeded");
    });

    test("does not ask for the body of a run that adds no commit", async () => {
      const world = setUp({
        commits: [[]],
        branchHeads: [REMOTE_HEAD],
        replies: [[{ entry: 1, kind: "answer", body: "On purpose." }]],
      });

      await world.start();

      expect(world.requests[1]?.prompt).not.toContain("prBody");
    });

    test("does not write the body of a run that adds no commit", async () => {
      const world = setUp({
        commits: [[]],
        branchHeads: [REMOTE_HEAD],
        replies: [[{ entry: 1, kind: "answer", body: "On purpose." }]],
      });

      await world.start();

      expect(world.rewritten).toEqual([]);
    });

    test("asks for the body alone and refreshes it when the run resumes with the replies already stored", async () => {
      const world = setUp({
        run: PUBLISHING,
        request: REPLIED,
        newBody: NEW_PROSE,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toStartWith(NEW_PROSE);
    });

    test("keeps the text and notes it when the run resumes and the agent returns no body", async () => {
      const world = setUp({
        run: PUBLISHING,
        request: REPLIED,
        newBody: null,
      });

      await world.start();

      expect(detailOf(world)).toBe(NO_BODY);
    });
  });

  describe("the reply to each entry", () => {
    test("asks for the replies in the session of the work, with no tool", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]?.expected.tools).toEqual([]);
    });

    test("asks for a reply to every entry of the request", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]?.prompt).toContain("修正依頼は1件あります。");
    });

    test("stores the reply on the entry that it answers", async () => {
      const world = setUp();

      await world.start();

      expect(world.recordedReplies).toEqual([
        {
          replies: [
            { entryId: "entry-1", kind: "fix", body: "Renamed the helper." },
          ],
          at: NOW,
        },
      ]);
    });

    test("asks and stores before the push", async () => {
      const world = setUp();

      await world.start();

      expect(world.order).toEqual(["ask", "record", "push"]);
    });

    test("asks again when the first answer is unusable", async () => {
      const world = setUp({ replies: [undefined, FIXED] });

      await world.start();

      expect(world.requests.map((request) => request.jsonSchema)).toEqual([
        null,
        REPLIES_SCHEMA,
        REPLIES_SCHEMA,
      ]);
    });

    test("marks every entry as fixed when no answer is usable and there are commits", async () => {
      const world = setUp({ replies: [undefined, undefined] });

      await world.start();

      expect(world.recordedReplies[0]?.replies).toEqual([
        {
          entryId: "entry-1",
          kind: "fix",
          body: FALLBACK_FIX_REPLY_BODY,
        },
      ]);
    });

    test("still pushes when no answer is usable and there are commits", async () => {
      const world = setUp({ replies: [undefined, undefined] });

      await world.start();

      expect(world.pushes).toHaveLength(1);
    });

    test("does not ask again when the entries already have their replies", async () => {
      const world = setUp({ run: PUBLISHING, request: REPLIED });

      await world.start();

      expect(world.requests.map((request) => request.jsonSchema)).not.toContain(
        REPLIES_SCHEMA,
      );
    });

    test("does not ask when the verification keeps failing", async () => {
      const world = setUp({ commandResults: { "bun test": [false] } });

      await world.start();

      expect(world.recordedReplies).toEqual([]);
    });

    test("keeps the replies when the leak scan stops the run", async () => {
      const world = setUp({
        leakScan: {
          kind: "found",
          findings: [
            {
              kind: "file",
              rule: "r",
              file: "a.ts",
              line: 1,
              commit: NEW_COMMIT,
              fingerprint: "e".repeat(64),
            },
          ],
        },
      });

      await world.start();

      expect(world.recordedReplies).toHaveLength(1);
    });

    test("keeps the replies when the push is refused", async () => {
      const world = setUp({ push: { ok: false, detail: "rejected" } });

      await world.start();

      expect(world.recordedReplies).toHaveLength(1);
    });
  });

  describe("when the call for the replies reaches a limit of the run", () => {
    const LIMITS = [
      [
        "budget_exceeded",
        { replyOutcome: stopped("budget_exceeded") },
        "the pull request body was not updated: the run used up the budget",
      ],
      [
        "time_exceeded",
        { replyOutcome: stopped("timed_out") },
        "the pull request body was not updated: the run used up the time limit",
      ],
      // 作業が 1 USD を使い、起動の前に残りがない。
      [
        "budget_exceeded",
        { settings: { budgetUsd: 1 } },
        "the pull request body was not updated: the run used up the budget",
      ],
    ] as const satisfies readonly (readonly [RunLimit, Options, string])[];

    test.each(LIMITS)(
      "pushes the verified commit and says that no reply was written: %s %o",
      async (limit, options) => {
        const world = setUp({ ...options, newBody: "新しい本文" });

        await world.start();

        expect([
          world.pushes,
          world.recordedReplies.map(({ replies }) => replies),
          world.latest().result,
        ]).toEqual([
          [`acme/blog ${BRANCH} ${NEW_COMMIT}`],
          [
            [
              {
                entryId: "entry-1",
                kind: "fix",
                body: limitedReplyBody(limit),
              },
            ],
          ],
          "succeeded",
        ]);
      },
    );

    test.each(LIMITS)(
      "keeps the text of the pull request body and notes the limit: %s %o",
      async (_limit, options, note) => {
        const world = setUp({ ...options, newBody: "新しい本文" });

        await world.start();

        expect([
          world.rewritten[0]?.body.startsWith(`${PR_PROSE}\n\n<details>`),
          world.latest().failureDetail,
        ]).toEqual([true, note]);
      },
    );

    test.each(LIMITS)(
      "pushes and keeps the stored replies when only the body was asked for: %s %o",
      async (_limit, options, note) => {
        const world = setUp({
          ...options,
          run: PUBLISHING,
          request: REPLIED,
          newBody: "新しい本文",
        });

        await world.start();

        expect([
          world.pushes,
          world.recordedReplies,
          world.latest().result,
          world.latest().failureDetail,
        ]).toEqual([
          [`acme/blog ${BRANCH} ${NEW_COMMIT}`],
          [],
          "succeeded",
          note,
        ]);
      },
    );

    test.each(LIMITS)(
      "fails as before when the run added no commit: %s %o",
      async (limit, options) => {
        const world = setUp({
          ...options,
          commits: [[]],
          branchHeads: [REMOTE_HEAD],
        });

        await world.start();

        expect([
          world.latest().result,
          world.latest().failureKind,
          world.pushes,
          world.recordedReplies,
        ]).toEqual(["failed", limit, [], []]);
      },
    );

    test("does not push when a person stopped the run in the call", async () => {
      const world = setUp({
        stopDuring: "replies",
        replyOutcome: stopped("budget_exceeded"),
      });

      await world.start();

      expect([world.changes, world.pushes, world.recordedReplies]).toEqual([
        [],
        [],
        [],
      ]);
    });

    test("pauses without a push when the call reaches the usage limit", async () => {
      const world = setUp({ replyOutcome: stopped("usage_limited", REJECTED) });

      await world.start();

      expect([world.latest().result, world.pushes]).toEqual(["paused", []]);
    });
  });

  describe("when the agent adds no commit", () => {
    // 作業ツリーが手つかずで、ブランチの先頭が範囲の起点のまま。
    const UNTOUCHED: Options = { commits: [[]], branchHeads: [REMOTE_HEAD] };
    const answer = (entry: number): EntryReplyDraft => ({
      entry,
      kind: "answer",
      body: "It is named so on purpose.",
    });
    const decline = (entry: number): EntryReplyDraft => ({
      entry,
      kind: "decline",
      body: "That is out of scope.",
    });

    test("puts the work item back in review as answered when every reply is an answer", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect(world.changes).toEqual([
        [
          "running",
          "in_review",
          expect.objectContaining({
            at: NOW,
            actor: "factory",
            reason: "request_answered",
            runId: "run-2",
          }),
        ],
      ]);
    });

    test("writes the success of the run with the status in one change", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect(world.changes[0]?.[2].run).toEqual({
        result: "succeeded",
        finishedAt: NOW,
      });
    });

    test("puts the work item back in review as declined when a reply is a decline", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[decline(1)]] });

      await world.start();

      expect(world.changes[0]?.[2].reason).toBe("request_declined");
    });

    test("is declined when a decline sits among answers", async () => {
      const world = setUp({
        ...UNTOUCHED,
        request: TWO_ENTRIES,
        replies: [[answer(1), decline(2)]],
      });

      await world.start();

      expect(world.changes[0]?.[2].reason).toBe("request_declined");
    });

    test("stores the replies", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect(world.recordedReplies[0]?.replies).toEqual([
        {
          entryId: "entry-1",
          kind: "answer",
          body: "It is named so on purpose.",
        },
      ]);
    });

    test("pushes nothing and rewrites nothing", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect([world.pushes, world.rewritten]).toEqual([[], []]);
    });

    test("runs no check and no leak scan", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect([world.commands, world.leakScans]).toEqual([["bun install"], []]);
    });

    test("stays in the implementing phase and never enters the verifying phase", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect(world.latest().phase).toBe("implementing");
    });

    test("ends succeeded in the implementing phase", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect([world.latest().result, world.latest().phase]).toEqual([
        "succeeded",
        "implementing",
      ]);
    });

    test("records implementing for the work and replying for the replies", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect(world.requests.map((request) => request.launchLabel)).toEqual([
        "implementing",
        "replying",
      ]);
    });

    test("keeps the worktree and writes no patch", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect(world.patches).toEqual([]);
    });

    test("writes the success on the run alone when the work item moved", async () => {
      const world = setUp({
        ...UNTOUCHED,
        replies: [[answer(1)]],
        movedBefore: "in_review",
      });

      await world.start();

      expect(world.updates.at(-1)).toEqual({
        result: "succeeded",
        finishedAt: NOW,
        failureDetail: "work item moved before review",
      });
    });

    test("fails with no_commits when the reply says that it fixed something", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[fix(1)]] });

      await world.start();

      expect(world.latest().failureKind).toBe("no_commits");
    });

    test("fails with no_commits when one of the replies says that it fixed something", async () => {
      const world = setUp({
        ...UNTOUCHED,
        request: TWO_ENTRIES,
        replies: [[decline(1), fix(2)]],
      });

      await world.start();

      expect(world.latest().failureKind).toBe("no_commits");
    });

    test("keeps the replies when it fails for a fix without a commit", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[fix(1)]] });

      await world.start();

      expect(world.recordedReplies).toHaveLength(1);
    });

    test("saves the patch and puts the work item back in review when it fails", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[fix(1)]] });

      await world.start();

      expect(world.changes).toMatchObject([
        ["running", "in_review", { reason: "no_commits" }],
      ]);
    });

    test("fails with no_commits and stores nothing when no answer is usable", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [undefined, undefined] });

      await world.start();

      expect([world.latest().failureKind, world.recordedReplies]).toEqual([
        "no_commits",
        [],
      ]);
    });

    test("fails with no_commits without asking when the worktree has uncommitted changes", async () => {
      const world = setUp({ ...UNTOUCHED, clean: false });

      await world.start();

      expect([
        world.latest().failureKind,
        world.requests.map((request) => request.jsonSchema),
      ]).toEqual(["no_commits", [null]]);
    });

    test("fails with no_commits without asking when the branch is not at the range base", async () => {
      const world = setUp({ ...UNTOUCHED, branchHeads: ["f".repeat(40)] });

      await world.start();

      expect([
        world.latest().failureKind,
        world.requests.map((request) => request.jsonSchema),
      ]).toEqual(["no_commits", [null]]);
    });

    test("fails with no_commits without asking when the branch cannot be read", async () => {
      const world = setUp({ ...UNTOUCHED, branchHeads: [undefined] });

      await world.start();

      expect(world.latest().failureKind).toBe("no_commits");
    });

    test("does not ask again after a pause when the replies are stored", async () => {
      const world = setUp({
        ...UNTOUCHED,
        run: PUBLISHING,
        request: ANSWERED,
      });

      await world.start();

      expect([
        world.requests,
        world.changes.map((change) => change[2].reason),
      ]).toEqual([[], ["request_answered"]]);
    });
  });

  describe("when the agent rewrote the history of the branch", () => {
    test("fails with a checks failure", async () => {
      const world = setUp({ baseIsAncestor: false });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "checks_failed",
      });
    });

    test("does not run the checks", async () => {
      const world = setUp({ baseIsAncestor: false });

      await world.start();

      expect(world.commands).toEqual(["bun install"]);
    });

    test("asks the agent to put its work on top of the range base", async () => {
      const world = setUp({ baseIsAncestor: false });

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        `the history of the branch ${BRANCH} was rewritten`,
      );
    });

    test("says which commit is missing from the history in the failure", async () => {
      const world = setUp({ baseIsAncestor: false });

      await world.start();

      expect(world.latest().failureDetail).toContain(REMOTE_HEAD.slice(0, 7));
    });

    test("pushes nothing", async () => {
      const world = setUp({ baseIsAncestor: false });

      await world.start();

      expect(world.pushes).toEqual([]);
    });
  });

  describe("the hold before the push", () => {
    test("pauses the run and the work item when the added commits change a CI file", async () => {
      const world = setUp({
        addedChanges: [fileChange(".github/workflows/ci.yml")],
      });

      await world.start();

      expect(world.changes).toMatchObject([
        ["running", "paused", { reason: "ci_files_changed", runId: "run-2" }],
      ]);
    });

    test("pushes nothing while held", async () => {
      const world = setUp({
        addedChanges: [fileChange(".github/workflows/ci.yml")],
      });

      await world.start();

      expect(world.pushes).toEqual([]);
    });

    test("does not hold for a CI file that the pull request changed before the range base", async () => {
      const world = setUp({
        prChanges: [fileChange(".github/workflows/ci.yml")],
        addedChanges: [],
      });

      await world.start();

      expect(world.pushes).toEqual([`acme/blog ${BRANCH} ${NEW_COMMIT}`]);
    });

    test("holds a change of any file when the pull request added a CI link before the range base", async () => {
      const world = setUp({
        links: { [REMOTE_HEAD]: ["x/action.yml"] },
        addedChanges: [fileChange("src/impl.yml")],
      });

      await world.start();

      expect(world.changes).toMatchObject([
        ["running", "paused", { reason: "ci_files_changed", runId: "run-2" }],
      ]);
    });

    test("does not hold the same change when the pull request has no CI link", async () => {
      const world = setUp({ addedChanges: [fileChange("src/impl.yml")] });

      await world.start();

      expect(world.pushes).toHaveLength(1);
    });

    test("compares the added commits from the range base", async () => {
      const world = setUp();

      await world.start();

      expect(world.diffs).toEqual([
        [REMOTE_HEAD, NEW_COMMIT],
        [START, NEW_COMMIT],
        [REMOTE_HEAD, NEW_COMMIT],
      ]);
    });

    test("reads the added commits once when the range base is the start commit", async () => {
      const world = setUp({ remoteHead: START });

      await world.start();

      // 1回目は、画面のコードを変えたかを、検証の前に読む。
      expect(world.diffs).toEqual([
        [START, NEW_COMMIT],
        [START, NEW_COMMIT],
      ]);
    });

    test("does not hold for an allowed workflow change", async () => {
      const world = setUp({
        addedChanges: [fileChange(".github/workflows/ci.yml")],
        config: { ...CONFIG, workflowChanges: "allow" },
      });

      await world.start();

      expect(world.pushes).toHaveLength(1);
    });
  });

  describe("when it cannot finish", () => {
    // 失敗の種類と、タスクが確認待ちへ戻ること、作業のフォルダを残すこと。
    test.each<[string, Options, string]>([
      [
        "the branch is gone from origin",
        { remoteHead: null },
        "branch_diverged",
      ],
      [
        "the start commit is not in the branch",
        { isAncestor: false },
        "branch_diverged",
      ],
      [
        "the clone cannot be synced",
        { sync: { ok: false, detail: "offline" } },
        "setup_failed",
      ],
      [
        "the worktree cannot be set",
        { restoreError: new Error("locked") },
        "setup_failed",
      ],
      [
        "a setup command fails",
        { commandResults: { "bun install": [false] } },
        "setup_failed",
      ],
      ["the agent makes no commit", { commits: [[]] }, "no_commits"],
      [
        "the checks keep failing",
        { commandResults: { "bun test": [false, false, false] } },
        "checks_failed",
      ],
      [
        "the budget runs out",
        { outcomes: [stopped("budget_exceeded")] },
        "budget_exceeded",
      ],
      [
        "the time runs out",
        { outcomes: [stopped("timed_out")] },
        "time_exceeded",
      ],
      ["the agent fails", { outcomes: [stopped("error")] }, "agent_error"],
      ["the agent throws", { agentError: new Error("boom") }, "agent_error"],
      ["the change request is missing", { request: null }, "agent_error"],
      [
        "a secret is found",
        {
          leakScan: {
            kind: "found",
            findings: [
              {
                kind: "file",
                rule: "r",
                file: "a.ts",
                line: 1,
                commit: NEW_COMMIT,
                fingerprint: "e".repeat(64),
              },
            ],
          },
        },
        "leak_found",
      ],
      [
        "the scan cannot finish",
        { leakScan: { kind: "failed", detail: "betterleaks is missing" } },
        "leak_scan_failed",
      ],
      [
        "the push target is wrong",
        { pushTarget: { kind: "blocked", detail: "another repository" } },
        "publish_failed",
      ],
      [
        "the push is rejected",
        { push: { ok: false, detail: "rejected" } },
        "publish_failed",
      ],
      [
        "the pull request is merged",
        { prStatus: { state: "merged" } },
        "publish_failed",
      ],
      [
        "the pull request is closed",
        { prStatus: { state: "closed" } },
        "publish_failed",
      ],
      [
        "the pull request cannot be read",
        { prStatus: undefined },
        "publish_failed",
      ],
      [
        "the branch moved after verification",
        { branchHeads: [NEW_COMMIT, NEW_COMMIT, "9".repeat(40)] },
        "publish_failed",
      ],
      [
        "the worktree has uncommitted changes after verification",
        { clean: false },
        "checks_failed",
      ],
    ])("fails with the right kind when %s", async (_case, options, kind) => {
      const world = setUp(options);

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: kind,
      });
    });

    test.each<[string, Options]>([
      ["the branch is gone from origin", { remoteHead: null }],
      ["the agent makes no commit", { commits: [[]] }],
      ["the push is rejected", { push: { ok: false, detail: "rejected" } }],
      ["the pull request is closed", { prStatus: { state: "closed" } }],
      ["the budget runs out", { outcomes: [stopped("budget_exceeded")] }],
    ])(
      "returns the work item to review, not to failed, when %s",
      async (_case, options) => {
        const world = setUp(options);

        await world.start();

        expect(world.changes.map(([from, to]) => [from, to])).toEqual([
          ["running", "in_review"],
        ]);
      },
    );

    test("records the failure kind as the reason of the move to review", async () => {
      const world = setUp({ remoteHead: null });

      await world.start();

      expect(world.changes).toEqual([
        [
          "running",
          "in_review",
          expect.objectContaining({
            at: NOW,
            actor: "factory",
            reason: "branch_diverged",
            runId: "run-2",
          }),
        ],
      ]);
    });

    test("writes the failure of the run with the status in one change", async () => {
      const world = setUp({ remoteHead: null });

      await world.start();

      expect(world.changes[0]?.[2].run).toEqual({
        result: "failed",
        failureKind: "branch_diverged",
        failureDetail: `the branch ${BRANCH} is gone from origin`,
        failedCheck: null,
        finishedAt: NOW,
      });
    });

    test("says which commit the branch holds when the start commit is not in it", async () => {
      const world = setUp({ isAncestor: false });

      await world.start();

      expect(world.latest().failureDetail).toContain(REMOTE_HEAD);
    });

    test("does not wake the agent when the branch diverged", async () => {
      const world = setUp({ isAncestor: false });

      await world.start();

      expect(world.requests).toEqual([]);
    });

    test("does not touch the worktree when the branch diverged", async () => {
      const world = setUp({ remoteHead: null });

      await world.start();

      expect([world.restores, world.patches]).toEqual([[], []]);
    });

    test("saves the patch from the range base into the folder of the run", async () => {
      const world = setUp({ commits: [[]] });

      await world.start();

      expect(world.patches).toEqual([
        [WORKTREE, REMOTE_HEAD, "/data/runs/run-2/changes.patch"],
      ]);
    });

    test("sets the worktree back to the range base after the patch", async () => {
      const world = setUp({ commits: [[]] });

      await world.start();

      expect(world.restores.at(-1)).toEqual([WORKTREE, BRANCH, REMOTE_HEAD]);
    });

    test("keeps the worktree and the local branch", async () => {
      const world = setUp({ push: { ok: false, detail: "rejected" } });

      await world.start();

      expect(world.removed).toEqual([]);
    });

    test("keeps the failure detail of the push", async () => {
      const world = setUp({ push: { ok: false, detail: "rejected" } });

      await world.start();

      expect(world.latest().failureDetail).toBe("rejected");
    });

    test("does not set the worktree back when the patch cannot be saved", async () => {
      const world = setUp({
        commits: [[]],
        writePatchError: new Error("disk full"),
      });

      await world.start();

      expect(world.restores).toHaveLength(1);
    });

    test("notes that the patch could not be saved", async () => {
      const world = setUp({
        commits: [[]],
        writePatchError: new Error("disk full"),
      });

      await world.start();

      expect(world.latest().failureDetail).toContain(
        "cleanup failed: Error: disk full",
      );
    });

    test("still returns the work item to review when the worktree cannot be set back", async () => {
      const world = setUp({
        commits: [[]],
        restoreAfterFailureError: new Error("locked"),
      });

      await world.start();

      expect(world.changes.map(([, to]) => to)).toEqual(["in_review"]);
    });

    test("notes that the worktree could not be set back", async () => {
      const world = setUp({
        commits: [[]],
        restoreAfterFailureError: new Error("locked"),
      });

      await world.start();

      expect(world.latest().failureDetail).toContain(
        "cleanup failed: Error: locked",
      );
    });

    test("writes the failure on the run alone when the work item moved", async () => {
      const world = setUp({ remoteHead: null, movedBefore: "in_review" });

      await world.start();

      expect(world.updates.at(-1)).toMatchObject({
        result: "failed",
        failureKind: "branch_diverged",
      });
    });

    test("keeps the name of the failed check", async () => {
      const world = setUp({
        commandResults: { "bun test": [false, false, false] },
      });

      await world.start();

      expect(world.latest().failedCheck).toBe("test");
    });
  });

  describe("a request that holds only GitHub comments", () => {
    test.each<[string, string | null]>([
      ["someone else pushed", "9".repeat(40)],
      ["the factory has no record of its push", null],
    ])(
      "fails before the setup when %s after the factory pushed last",
      async (_case, lastPushed) => {
        const world = setUp({ request: GITHUB_ONLY, lastPushed });

        await world.start();

        expect(world.latest()).toMatchObject({
          result: "failed",
          failureKind: "head_changed",
        });
      },
    );

    test("does not run the setup commands when the head is not the pushed commit", async () => {
      const world = setUp({ request: GITHUB_ONLY, lastPushed: null });

      await world.start();

      expect(world.commands).toEqual([]);
    });

    test("does not call the agent when the head is not the pushed commit", async () => {
      const world = setUp({ request: GITHUB_ONLY, lastPushed: null });

      await world.start();

      expect(world.requests).toEqual([]);
    });

    test("does not touch the worktree when the head is not the pushed commit", async () => {
      const world = setUp({ request: GITHUB_ONLY, lastPushed: null });

      await world.start();

      expect(world.restores).toEqual([]);
    });

    test("puts the work item back in review with the reason of the failure", async () => {
      const world = setUp({ request: GITHUB_ONLY, lastPushed: null });

      await world.start();

      expect(world.changes).toMatchObject([
        ["running", "in_review", { reason: "head_changed", runId: "run-2" }],
      ]);
    });

    test("says which commits it compared", async () => {
      const world = setUp({ request: GITHUB_ONLY, lastPushed: "9".repeat(40) });

      await world.start();

      expect(world.latest().failureDetail).toContain("9".repeat(40));
    });

    test("goes on when the head is the commit that the factory pushed last", async () => {
      const world = setUp({ request: GITHUB_ONLY, lastPushed: REMOTE_HEAD });

      await world.start();

      expect(world.latest()).toMatchObject({ result: "succeeded" });
    });

    test("goes on when the request also holds a typed entry, whatever the head is", async () => {
      const mixed: ChangeRequest = {
        ...GITHUB_ONLY,
        entries: [...REQUEST.entries, ...GITHUB_ONLY.entries],
      };
      const world = setUp({ request: mixed, lastPushed: null });

      await world.start();

      expect(world.latest()).toMatchObject({ result: "succeeded" });
    });
  });

  describe("a request that asks to resolve the conflict", () => {
    const CONFLICT: ChangeRequest = {
      ...REQUEST,
      entries: [
        {
          id: "entry-1",
          kind: "conflict",
          github: null,
          body: CONFLICT_ENTRY_BODY,
          reply: null,
        },
      ],
    };

    test("goes on whatever the head is, as a request that a human made now", async () => {
      const world = setUp({
        request: CONFLICT,
        lastPushed: null,
        prStatus: OPEN_ON_TRUNK,
      });

      await world.start();

      expect(world.latest()).toMatchObject({ result: "succeeded" });
    });
  });

  describe("a request that holds only an entry that the factory queued", () => {
    const AUTO: ChangeRequest = {
      ...REQUEST,
      entries: [
        {
          id: "entry-1",
          kind: "auto_conflict",
          github: null,
          body: AUTO_CONFLICT_ENTRY_BODY,
          reply: null,
        },
      ],
    };

    test.each<[string, string | null]>([
      ["someone else pushed", "9".repeat(40)],
      ["the factory has no record of its push", null],
    ])(
      "fails with head_changed when %s after the factory pushed last",
      async (_case, lastPushed) => {
        const world = setUp({
          request: AUTO,
          lastPushed,
          prStatus: OPEN_ON_TRUNK,
        });

        await world.start();

        expect(world.latest()).toMatchObject({
          result: "failed",
          failureKind: "head_changed",
        });
      },
    );

    test("does not call the agent when the head is not the pushed commit", async () => {
      const world = setUp({
        request: AUTO,
        lastPushed: "9".repeat(40),
        prStatus: OPEN_ON_TRUNK,
      });

      await world.start();

      expect(world.requests).toEqual([]);
    });

    test("goes on when the head is the commit that the factory pushed last", async () => {
      const world = setUp({
        request: AUTO,
        lastPushed: REMOTE_HEAD,
        prStatus: OPEN_ON_TRUNK,
      });

      await world.start();

      expect(world.latest()).toMatchObject({ result: "succeeded" });
    });

    test("goes on whatever the head is once a human entry is queued with it", async () => {
      const mixed: ChangeRequest = {
        ...AUTO,
        entries: [
          ...AUTO.entries,
          {
            id: "entry-2",
            kind: "conflict",
            github: null,
            body: CONFLICT_ENTRY_BODY,
            reply: null,
          },
        ],
      };
      const world = setUp({
        request: mixed,
        lastPushed: null,
        prStatus: OPEN_ON_TRUNK,
      });

      await world.start();

      expect(world.latest()).toMatchObject({ result: "succeeded" });
    });
  });

  describe("a request that holds review findings", () => {
    // レビューの指摘の依頼。指摘は、`reviewedHeadSha` の上で書かれた。
    function findings(
      reviewedHeadSha: string,
      labels: readonly FindingLabel[] = ["imo"],
    ): ChangeRequest {
      return {
        ...REQUEST,
        entries: labels.map((label, index) => ({
          id: `entry-f${index}`,
          kind: "review_finding",
          github: null,
          finding: {
            reviewRunId: "run-review",
            index,
            reviewedHeadSha,
            label,
            depth: null,
            aspect: null,
            path: "src/a.ts",
            line: 3,
            title: "Reads twice",
          },
          body: "The second read can be stale.",
          reply: null,
        })),
      };
    }
    const FINDINGS = findings(REMOTE_HEAD);
    const MOVED = findings("8".repeat(40));

    test.each<[string, string | null]>([
      ["someone else pushed", "9".repeat(40)],
      ["the factory has no record of its push", null],
    ])(
      "fails with head_changed when %s after the factory pushed last",
      async (_case, lastPushed) => {
        const world = setUp({ request: FINDINGS, lastPushed });

        await world.start();

        expect(world.latest()).toMatchObject({
          result: "failed",
          failureKind: "head_changed",
        });
      },
    );

    test("fails with head_changed when the head is not the commit the review looked at", async () => {
      const world = setUp({ request: MOVED, lastPushed: REMOTE_HEAD });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "head_changed",
      });
    });

    test("says which commit the review looked at", async () => {
      const world = setUp({ request: MOVED, lastPushed: REMOTE_HEAD });

      await world.start();

      expect(world.latest().failureDetail).toContain("8".repeat(40));
    });

    test("does not call the agent when the head is not the commit the review looked at", async () => {
      const world = setUp({ request: FINDINGS, lastPushed: null });

      await world.start();

      expect(world.requests).toEqual([]);
    });

    test("puts the work item back in review so that the person sees the failure", async () => {
      const world = setUp({ request: FINDINGS, lastPushed: null });

      await world.start();

      expect(world.changes).toMatchObject([
        ["running", "in_review", { reason: "head_changed", runId: "run-2" }],
      ]);
    });

    test("goes on when the head is the commit that the review looked at and the factory pushed last", async () => {
      const world = setUp({ request: FINDINGS, lastPushed: REMOTE_HEAD });

      await world.start();

      expect(world.latest()).toMatchObject({ result: "succeeded" });
    });

    describe("when every finding is a question", () => {
      const QUESTIONS = findings(REMOTE_HEAD, ["q", "q"]);
      const answers: EntryReplyDraft[] = [1, 2].map((entry) => ({
        entry,
        kind: "answer",
        body: "It is on purpose.",
      }));

      test("puts the work item back in review as answered when the agent answers them without a commit", async () => {
        const world = setUp({
          request: QUESTIONS,
          lastPushed: REMOTE_HEAD,
          commits: [[]],
          branchHeads: [REMOTE_HEAD],
          replies: [answers],
        });

        await world.start();

        expect(world.changes.map((change) => change[2].reason)).toEqual([
          "request_answered",
        ]);
      });

      test("pushes nothing when the agent answers them without a commit", async () => {
        const world = setUp({
          request: QUESTIONS,
          lastPushed: REMOTE_HEAD,
          commits: [[]],
          branchHeads: [REMOTE_HEAD],
          replies: [answers],
        });

        await world.start();

        expect(world.pushes).toEqual([]);
      });
    });

    test("goes on whatever the head is once a typed entry is queued with it", async () => {
      const mixed: ChangeRequest = {
        ...FINDINGS,
        entries: [...FINDINGS.entries, ...REQUEST.entries],
      };
      const world = setUp({ request: mixed, lastPushed: null });

      await world.start();

      expect(world.latest()).toMatchObject({ result: "succeeded" });
    });

    describe("next to a typed entry, when a finding must not be fixed", () => {
      const STALE_NOTE =
        "レビューした版から先頭が動いたので直さずに `decline` にする";
      const DECLINE = "直さずに `decline` にする";
      const OPEN = {
        state: "open" as const,
        mergeable: "mergeable" as const,
        baseRefName: "main",
        headSha: null,
        approved: false,
        autoMerge: false,
      };
      const fresh = FINDINGS.entries.map((entry) => ({
        ...entry,
        id: "entry-g",
      }));
      const staleAndFresh: ChangeRequest = {
        ...MOVED,
        entries: [...MOVED.entries, ...fresh, ...REQUEST.entries],
      };
      // 打った中身に、先頭に合った指摘が1件だけ並ぶ。
      const freshOnly: ChangeRequest = {
        ...FINDINGS,
        entries: [...FINDINGS.entries, ...REQUEST.entries],
      };
      const markedParagraphs = (prompt: string | undefined) =>
        (prompt ?? "")
          .split("\n\n")
          .filter((paragraph) => paragraph.includes(DECLINE))
          .map((paragraph) => paragraph.slice(0, 8));

      test("does not fail the run and keeps every entry", async () => {
        const world = setUp({ request: staleAndFresh, lastPushed: null });

        await world.start();

        expect(world.latest()).toMatchObject({ result: "succeeded" });
      });

      test("tells the agent which findings are stale, and only those", async () => {
        const world = setUp({ request: staleAndFresh, lastPushed: null });

        await world.start();

        const marked = (world.requests[0]?.prompt ?? "")
          .split("\n\n")
          .filter((paragraph) => paragraph.includes(STALE_NOTE))
          .map((paragraph) => paragraph.slice(0, 8));
        expect(marked).toEqual(["修正依頼 1/3"]);
      });

      test("marks nothing when every condition holds", async () => {
        const world = setUp({ request: freshOnly, lastPushed: null });

        await world.start();

        expect(markedParagraphs(world.requests[0]?.prompt)).toEqual([]);
      });

      test.each([
        [
          "the switch of the fix is off",
          { settings: { reviewFindingFix: false } },
        ],
        [
          "the review of pull requests is off",
          { settings: { pullRequestReview: false } },
        ],
        ["the label is gone", { findingLabel: "gone" as const }],
        ["the label was not checked", { findingLabel: "unchecked" as const }],
        [
          "the pull request is approved",
          { prStatus: { ...OPEN, approved: true } },
        ],
        [
          "the approval cannot be read",
          { prStatus: { ...OPEN, approved: null } },
        ],
        ["auto-merge is set", { prStatus: { ...OPEN, autoMerge: true } }],
      ])(
        "marks the finding when %s, and fails nothing",
        async (_case, change) => {
          const world = setUp({
            request: freshOnly,
            lastPushed: null,
            ...change,
          });

          await world.start();

          expect([
            markedParagraphs(world.requests[0]?.prompt),
            world.latest().result,
          ]).toEqual([["修正依頼 1/2"], "succeeded"]);
        },
      );

      test.each([
        ["cannot be read", undefined],
        ["is closed", { state: "closed" as const }],
      ])(
        "marks the finding when the state of the pull request %s at the start",
        async (_case, first) => {
          const world = setUp({
            request: freshOnly,
            lastPushed: null,
            prStatuses: [first, OPEN],
          });

          await world.start();

          expect(markedParagraphs(world.requests[0]?.prompt)).toEqual([
            "修正依頼 1/2",
          ]);
        },
      );

      test("does not mark the typed entry", async () => {
        const world = setUp({
          request: freshOnly,
          lastPushed: null,
          settings: { reviewFindingFix: false },
        });

        await world.start();

        expect(markedParagraphs(world.requests[0]?.prompt)).not.toContain(
          "修正依頼 2/2",
        );
      });

      test("marks a finding that waits with a comment of GitHub, when the switch is off", async () => {
        const withComment: ChangeRequest = {
          ...FINDINGS,
          entries: [...FINDINGS.entries, ...GITHUB_ONLY.entries],
        };
        const world = setUp({
          request: withComment,
          lastPushed: REMOTE_HEAD,
          settings: { reviewFindingFix: false },
        });

        await world.start();

        expect(markedParagraphs(world.requests[0]?.prompt)).toEqual([
          "修正依頼 1/2",
        ]);
      });

      test("reads the state of the pull request only before the push for a request without findings", async () => {
        const world = setUp({ request: REQUEST, lastPushed: null });

        await world.start();

        expect(world.stateReads).toEqual([1]);
      });

      test("reads the state of the pull request once more for a request with findings", async () => {
        const world = setUp({ request: freshOnly, lastPushed: null });

        await world.start();

        expect(world.stateReads).toEqual([1, 1]);
      });

      test("marks nothing for a request of findings only, which the hard checks guard", async () => {
        const world = setUp({
          request: FINDINGS,
          lastPushed: REMOTE_HEAD,
          settings: { reviewFindingFix: false },
        });

        await world.start();

        expect(markedParagraphs(world.requests[0]?.prompt)).toEqual([]);
      });
    });

    describe("when the pull request is not safe to change without a person", () => {
      const OPEN = {
        state: "open" as const,
        mergeable: "mergeable" as const,
        baseRefName: "main",
        headSha: null,
        approved: false,
        autoMerge: false,
      };

      test.each([
        [
          "approved",
          { ...OPEN, approved: true },
          "the factory does not start the fix that it queued by itself, because pull request #7 is approved",
        ],
        [
          "set to merge by itself",
          { ...OPEN, autoMerge: true },
          "the factory does not start the fix that it queued by itself, because pull request #7 has auto-merge set",
        ],
        [
          "unreadable in the approval",
          { ...OPEN, approved: null },
          "the factory does not start the fix that it queued by itself, because pull request #7 has an approval that could not be read",
        ],
      ])(
        "fails with review_state_unsafe at the start when it is %s",
        async (_case, prStatus, detail) => {
          const world = setUp({
            request: FINDINGS,
            lastPushed: REMOTE_HEAD,
            prStatus,
          });

          await world.start();

          expect([
            world.latest().failureKind,
            world.latest().failureDetail,
            world.requests,
          ]).toEqual(["review_state_unsafe", detail, []]);
        },
      );

      test("fails in the setup when the state cannot be read", async () => {
        const world = setUp({
          request: FINDINGS,
          lastPushed: REMOTE_HEAD,
          prStatus: undefined,
        });

        await world.start();

        expect(world.latest().failureKind).toBe("setup_failed");
      });

      test("fails in the setup when the pull request is closed", async () => {
        const world = setUp({
          request: FINDINGS,
          lastPushed: REMOTE_HEAD,
          prStatus: { state: "closed" },
        });

        await world.start();

        expect(world.latest().failureDetail).toBe(
          "pull request #7 is no longer open (closed)",
        );
      });

      test("fails before the push when the pull request became approved", async () => {
        const world = setUp({
          request: FINDINGS,
          lastPushed: REMOTE_HEAD,
          prStatuses: [OPEN, { ...OPEN, approved: true }],
        });

        await world.start();

        expect([world.latest().failureDetail, world.pushes]).toEqual([
          "the factory does not push the fix that it queued by itself, because pull request #7 is approved",
          [],
        ]);
      });

      test("goes on for a request that holds a typed entry, whatever the state", async () => {
        const mixed: ChangeRequest = {
          ...FINDINGS,
          entries: [...FINDINGS.entries, ...REQUEST.entries],
        };
        const world = setUp({
          request: mixed,
          lastPushed: null,
          prStatus: { ...OPEN, approved: true },
        });

        await world.start();

        expect(world.latest()).toMatchObject({ result: "succeeded" });
      });

      describe("for a request that came over MCP", () => {
        const DELEGATED: ChangeRequest = {
          ...REQUEST,
          entries: REQUEST.entries.map((entry) => ({
            ...entry,
            kind: "delegated",
          })),
        };

        test.each([
          ["approved", { ...OPEN, approved: true }],
          ["set to merge by itself", { ...OPEN, autoMerge: true }],
        ])(
          "does not start the agent when the pull request is %s",
          async (_case, prStatus) => {
            const world = setUp({
              request: DELEGATED,
              lastPushed: null,
              prStatus,
            });

            await world.start();

            expect([world.latest().failureKind, world.requests]).toEqual([
              "review_state_unsafe",
              [],
            ]);
          },
        );

        test("says that only an agent asked for the fix", async () => {
          const world = setUp({
            request: DELEGATED,
            lastPushed: null,
            prStatus: { ...OPEN, approved: true },
          });

          await world.start();

          expect(world.latest().failureDetail).toBe(
            "the factory does not start the fix that only an agent asked for over MCP, because pull request #7 is approved",
          );
        });

        test("pushes nothing when the pull request became approved", async () => {
          const world = setUp({
            request: DELEGATED,
            lastPushed: null,
            prStatuses: [OPEN, { ...OPEN, approved: true }],
          });

          await world.start();

          expect([world.latest().failureKind, world.pushes]).toEqual([
            "review_state_unsafe",
            [],
          ]);
        });

        test("goes on when the pull request is neither approved nor set to merge", async () => {
          const world = setUp({
            request: DELEGATED,
            lastPushed: null,
            prStatus: OPEN,
          });

          await world.start();

          expect(world.latest()).toMatchObject({ result: "succeeded" });
        });

        test.each([
          [
            "after the request of a person",
            [...REQUEST.entries, ...DELEGATED.entries],
          ],
          [
            "again after a person added to it",
            [...DELEGATED.entries, ...REQUEST.entries, ...DELEGATED.entries],
          ],
        ])(
          "does not start the agent on an approved pull request when an agent added %s",
          async (_case, entries) => {
            const world = setUp({
              request: { ...DELEGATED, entries },
              lastPushed: null,
              prStatus: { ...OPEN, approved: true },
            });

            await world.start();

            expect([world.latest().failureKind, world.requests]).toEqual([
              "review_state_unsafe",
              [],
            ]);
          },
        );

        test("says that an agent added to the request of a person", async () => {
          const world = setUp({
            request: {
              ...DELEGATED,
              entries: [...REQUEST.entries, ...DELEGATED.entries],
            },
            lastPushed: null,
            prStatus: { ...OPEN, approved: true },
          });

          await world.start();

          expect(world.latest().failureDetail).toBe(
            "the factory does not start the fix that an agent added to over MCP, because pull request #7 is approved",
          );
        });

        test("goes on, approved or not, once a person added to it", async () => {
          const world = setUp({
            request: {
              ...DELEGATED,
              entries: [...DELEGATED.entries, ...REQUEST.entries],
            },
            lastPushed: null,
            prStatus: { ...OPEN, approved: true },
          });

          await world.start();

          expect(world.latest()).toMatchObject({ result: "succeeded" });
        });
      });
    });
  });

  describe("a run that lost the pull request it revises", () => {
    test.each<[string, Partial<Run>]>([
      ["start commit", { startSha: null }],
      ["pull request number", { prNumber: null }],
    ])("fails when it has no %s", async (_case, overrides) => {
      const world = setUp({ run: { ...REVISION, ...overrides } });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "agent_error",
      });
    });

    test("fails when the pull request number is missing at the publish step", async () => {
      const world = setUp({ run: { ...PUBLISHING, prNumber: null } });

      await world.start();

      expect(world.latest().failureKind).toBe("agent_error");
    });
  });

  describe("at the usage limit", () => {
    test("pauses the item and the run like any other run, and does not return to review", async () => {
      const world = setUp({ outcomes: [stopped("usage_limited", REJECTED)] });

      await world.start();

      expect(world.changes).toEqual([
        [
          "running",
          "paused",
          {
            at: NOW,
            actor: "factory",
            reason: "usage_limit",
            runId: "run-2",
            run: {
              result: "paused",
              pauseReason: "usage_limit",
              pausedAt: NOW,
              resumeAt: RESETS_AT,
              resumeRequestedAt: null,
            },
          },
        ],
      ]);
    });

    test("keeps the worktree and the branch of the run that created the pull request", async () => {
      const world = setUp({ outcomes: [stopped("usage_limited", REJECTED)] });

      await world.start();

      // 片付けの予定を足すと、この組み立ての `cleanups.schedule` が投げて、実行が失敗になる。
      expect([world.removed, world.patches, world.latest().result]).toEqual([
        [],
        [],
        "paused",
      ]);
    });
  });

  describe("when a person stops it", () => {
    test("writes nothing", async () => {
      const world = setUp({ stopDuring: "agent" });

      await world.start();

      expect([world.changes, world.pushes]).toEqual([[], []]);
    });
  });

  describe("when it continues after a stop", () => {
    test("does not prepare again, and reads the range base from the run", async () => {
      const world = setUp({ run: PUBLISHING });

      await world.start();

      expect(world.sinceBase[0]).toEqual([REMOTE_HEAD, NEW_COMMIT]);
    });

    test("does not sync the clone or run the setup commands again", async () => {
      const world = setUp({ run: PUBLISHING });

      await world.start();

      expect([world.syncs, world.commands]).toEqual([[], ["bun test"]]);
    });

    test("does not ask for the work or the replies again after the work was done, only for the body", async () => {
      const world = setUp({ run: PUBLISHING, request: REPLIED });

      await world.start();

      expect(world.requests.map((request) => request.jsonSchema)).toEqual([
        BODY_SCHEMA,
      ]);
    });

    test("does not ask for anything after the work was done when the factory has no copy", async () => {
      const world = setUp({
        run: PUBLISHING,
        request: REPLIED,
        prCopies: [],
      });

      await world.start();

      expect(world.requests).toEqual([]);
    });

    test("uses the worktree of the run that created the pull request", async () => {
      const world = setUp({ run: PUBLISHING });

      await world.start();

      expect(world.pushes).toEqual([`acme/blog ${BRANCH} ${NEW_COMMIT}`]);
    });

    test("fails when the worktree is gone, and removes nothing", async () => {
      const world = setUp({ run: PUBLISHING, worktreeExists: false });

      await world.start();

      expect([world.latest().failureKind, world.removed]).toEqual([
        "worktree_missing",
        [],
      ]);
    });

    test("returns the work item to review when the worktree is gone", async () => {
      const world = setUp({ run: PUBLISHING, worktreeExists: false });

      await world.start();

      expect(world.changes.map(([from, to]) => [from, to])).toEqual([
        ["running", "in_review"],
      ]);
    });
  });

  describe("when the default branch was merged into the pull request branch", () => {
    // 取り込みの後の PR の基点を、準備でも再開でも、同じ入力から決める。
    const MERGED_RUN: Run = { ...PUBLISHING, targetSha: TARGET };

    test("asks for the merge base of the tip of the default branch and the head of the branch", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      // 1回目は PR の基点を、2回目は変えた名前を集める範囲を決めるため。
      expect(world.mergeBases).toEqual([
        [TARGET, REMOTE_HEAD],
        [TARGET, REMOTE_HEAD],
      ]);
    });

    test("reads the config of the repository from the merge base", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.configReads).toEqual([MERGED]);
    });

    test("reads the extension of the repository from the merge base", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.stageReads).toEqual([MERGED]);
    });

    test("reads the exclusions of the leak scan from the merge base", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.leakScans[0]?.ignoreFrom).toBe(MERGED);
    });

    test("flags the changes of the pull request from the merge base", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.diffs).toEqual([
        [REMOTE_HEAD, NEW_COMMIT],
        [MERGED, NEW_COMMIT],
        [REMOTE_HEAD, NEW_COMMIT],
      ]);
    });

    test("reads the CI links of the merge base", async () => {
      const world = setUp({
        mergeBase: MERGED,
        links: { [MERGED]: ["x/action.yml"] },
        addedChanges: [fileChange("src/impl.yml")],
      });

      await world.start();

      expect(world.changes).toMatchObject([
        ["running", "paused", { reason: "ci_files_changed", runId: "run-2" }],
      ]);
    });

    test("tells the agent to read the commits of the pull request from the merge base", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(`git log ${MERGED}..HEAD`);
    });

    test("still checks that the branch contains the start commit", async () => {
      const world = setUp({ mergeBase: MERGED, isAncestor: false });

      await world.start();

      expect(world.latest().failureKind).toBe("branch_diverged");
    });

    test("asks for the tips that the revision runs of the pull request recorded", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.tipReads).toEqual(["run-1"]);
    });

    test("keeps the start commit when the merge base is a commit that no run recorded as the tip of the default branch", async () => {
      const world = setUp({ mergeBase: MERGED, recordedTips: [] });

      await world.start();

      expect(world.configReads).toEqual([START]);
    });

    test("reads the config from the tip that this run recorded itself, when no earlier run recorded it", async () => {
      const world = setUp({ mergeBase: TARGET, recordedTips: [] });

      await world.start();

      expect(world.configReads).toEqual([TARGET]);
    });

    test("keeps the start commit when the default branch was moved back before the start commit", async () => {
      const world = setUp({ mergeBase: MERGED, startBeforeTarget: false });

      await world.start();

      expect(world.configReads).toEqual([START]);
    });

    test("keeps the start commit when no single merge base exists", async () => {
      const world = setUp({ mergeBase: undefined });

      await world.start();

      expect(world.configReads).toEqual([START]);
    });

    test("fails the preparation when git cannot find the merge base", async () => {
      const world = setUp({ mergeBase: new Error("boom") });

      await world.start();

      expect([world.latest().failureKind, world.requests]).toEqual([
        "setup_failed",
        [],
      ]);
    });

    test("decides the merge base again from the stored tip when it continues after a stop", async () => {
      const world = setUp({ run: MERGED_RUN, mergeBase: MERGED });

      await world.start();

      expect([world.mergeBases, world.leakScans[0]?.ignoreFrom]).toEqual([
        [[TARGET, REMOTE_HEAD]],
        MERGED,
      ]);
    });

    test("keeps the start commit when it continues after a stop without a stored tip", async () => {
      const world = setUp({ run: PUBLISHING, mergeBase: MERGED });

      await world.start();

      expect([world.mergeBases, world.leakScans[0]?.ignoreFrom]).toEqual([
        [],
        START,
      ]);
    });

    test("keeps the start commit when it continues after a stop and the merge base is a commit that no run recorded", async () => {
      const world = setUp({
        run: MERGED_RUN,
        mergeBase: MERGED,
        recordedTips: [],
      });

      await world.start();

      expect(world.leakScans[0]?.ignoreFrom).toBe(START);
    });

    test("decides the same merge base when it continues after a stop as when it prepared", async () => {
      // 準備のときは、この実行の先頭が、まだ保存先にない。再開のときは、保存先にある。どちらも、同じ基点になる。
      const prepared = setUp({ mergeBase: TARGET, recordedTips: [] });
      const continued = setUp({
        run: MERGED_RUN,
        mergeBase: TARGET,
        recordedTips: [TARGET],
      });

      await prepared.start();
      await continued.start();

      expect([
        prepared.leakScans[0]?.ignoreFrom,
        continued.leakScans[0]?.ignoreFrom,
      ]).toEqual([TARGET, TARGET]);
    });

    test("keeps the start commit when it continues after a stop and no single merge base exists", async () => {
      const world = setUp({ run: MERGED_RUN, mergeBase: undefined });

      await world.start();

      expect(world.leakScans[0]?.ignoreFrom).toBe(START);
    });
  });
});

// 衝突の解消の依頼を含む依頼。
const CONFLICT_REQUEST: ChangeRequest = {
  ...REQUEST,
  entries: [
    {
      id: "entry-1",
      kind: "conflict",
      github: null,
      body: CONFLICT_ENTRY_BODY,
      reply: null,
    },
  ],
};

// 準備の fetch が返す既定のブランチは `trunk`。PR の取り込み先も `trunk`。
const OPEN_ON_TRUNK: OpenPullRequestStatus = {
  state: "open",
  mergeable: "conflicting",
  baseRefName: "trunk",
  headSha: null,
  approved: false,
  autoMerge: false,
};

// 衝突の解消の依頼に、質問を足した依頼。
const CONFLICT_AND_QUESTION: ChangeRequest = {
  ...CONFLICT_REQUEST,
  entries: [
    ...CONFLICT_REQUEST.entries,
    {
      id: "entry-2",
      kind: "screen",
      github: null,
      body: "Why is it named so?",
      reply: null,
    },
  ],
};

// 自動のマージが、衝突を見つけた結果。
const CONFLICTS: MergeForResolution = {
  kind: "conflicts",
  mergeCommit: M0,
  conflicts: [{ kind: "content", paths: ["src/a.ts"] }],
};

// 自動のマージが、衝突なしで済んだ結果。
const CLEAN_MERGE: MergeForResolution = { kind: "clean", mergeCommit: M0 };

// PR の基点を、準備が記録した既定のブランチの先頭にする。マージのコミット(M0)は、その先頭を親に持つ。
const MERGED_ON_TARGET: Options = {
  request: CONFLICT_REQUEST,
  prStatus: OPEN_ON_TRUNK,
  merge: CONFLICTS,
  mergeBase: TARGET,
};

describe("a revision run that resolves a conflict", () => {
  describe("when the request does not ask for it", () => {
    test("does not merge, whatever the state of the pull request", async () => {
      const world = setUp({ merge: CONFLICTS, prStatus: OPEN_ON_TRUNK });

      await world.start();

      expect(world.merges).toEqual([]);
    });

    test("puts the worktree on the head of the branch and writes no head of a resolution", async () => {
      const world = setUp({ merge: CONFLICTS });

      await world.start();

      expect([world.restores[0]?.[2], world.updates[1]]).toEqual([
        REMOTE_HEAD,
        { baseSha: REMOTE_HEAD, targetSha: TARGET, conflictHeadSha: null },
      ]);
    });

    test("does not ask whether the git of the server can merge", async () => {
      const world = setUp({
        merge: CONFLICTS,
        supportsMerge: new Error("must not be asked"),
      });

      await world.start();

      expect(world.latest().result).toBe("succeeded");
    });
  });

  describe("when the work item does not follow a pull request", () => {
    test("does not merge", async () => {
      const world = setUp({ ...MERGED_ON_TARGET, itemKind: "setup" });

      await world.start();

      expect(world.merges).toEqual([]);
    });
  });

  describe("before the merge", () => {
    test("fails with setup_failed, without the agent, when the git of the server is older than 2.38", async () => {
      const world = setUp({ ...MERGED_ON_TARGET, supportsMerge: false });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.requests,
        world.merges,
        world.commands,
      ]).toEqual([
        "setup_failed",
        "resolving a conflict needs git 2.38 or newer (git merge-tree --write-tree), and the git of the server is older",
        [],
        [],
        [],
      ]);
    });

    test("fails with setup_failed when the version of git cannot be read", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        supportsMerge: new Error("no git"),
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual([
        "setup_failed",
        "could not read the version of git: Error: no git",
      ]);
    });

    test("does not read the pull request before it knows that git can merge", async () => {
      const world = setUp({ ...MERGED_ON_TARGET, supportsMerge: false });

      await world.start();

      expect(world.stateReads).toEqual([]);
    });

    test("fails with setup_failed when the state of the pull request cannot be read", async () => {
      const world = setUp({ ...MERGED_ON_TARGET, prStatus: undefined });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual([
        "setup_failed",
        "could not read the state of pull request #7",
      ]);
    });

    test.each(["merged", "closed"] as const)(
      "fails with setup_failed when the pull request is %s",
      async (state) => {
        const world = setUp({ ...MERGED_ON_TARGET, prStatus: { state } });

        await world.start();

        expect([
          world.latest().failureKind,
          world.latest().failureDetail,
        ]).toEqual([
          "setup_failed",
          `pull request #7 is no longer open (${state})`,
        ]);
      },
    );

    test.each([
      ["another branch", "release", "release"],
      ["no readable base", null, "unknown"],
    ])(
      "fails with conflict_unsupported when the pull request merges into %s",
      async (_case, baseRefName, shown) => {
        const world = setUp({
          ...MERGED_ON_TARGET,
          prStatus: {
            state: "open",
            mergeable: "conflicting",
            baseRefName,
            headSha: null,
            approved: false,
            autoMerge: false,
          },
        });

        await world.start();

        expect([
          world.latest().failureKind,
          world.latest().failureDetail,
          world.merges,
        ]).toEqual([
          "conflict_unsupported",
          `pull request #7 does not merge into the default branch trunk (it merges into ${shown}), so the tip of the default branch is not what it conflicts with`,
          [],
        ]);
      },
    );

    test("cuts a long name of the base in the detail, as one line", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        prStatus: {
          state: "open",
          mergeable: "conflicting",
          baseRefName: `a\nb${"x".repeat(200)}`,
          headSha: null,
          approved: false,
          autoMerge: false,
        },
      });

      await world.start();

      expect(world.latest().failureDetail).toContain(
        `(it merges into a?b${"x".repeat(97)}…)`,
      );
    });

    test("does not touch the worktree, run setup or start the agent when it fails before the merge", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        prStatus: { state: "closed" },
      });

      await world.start();

      expect([world.restores, world.commands, world.requests]).toEqual([
        [],
        [],
        [],
      ]);
    });
  });

  describe("the merge", () => {
    test("merges the head of the branch with the tip that the fetch of this run returned", async () => {
      const world = setUp(MERGED_ON_TARGET);

      await world.start();

      expect(world.merges).toEqual([[REMOTE_HEAD, TARGET]]);
    });

    test("fails with conflict_unsupported, and lists the reasons, when a conflict cannot be resolved", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        merge: {
          kind: "unsupported",
          reasons: ["CONFLICT (binary)", "file mode 160000"],
        },
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual([
        "conflict_unsupported",
        "the conflicts cannot be resolved by the factory: CONFLICT (binary), file mode 160000",
      ]);
    });

    test("does not touch the worktree, run setup or start the agent when a conflict cannot be resolved", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        merge: { kind: "unsupported", reasons: ["CONFLICT (binary)"] },
      });

      await world.start();

      expect([world.restores, world.commands, world.requests]).toEqual([
        [],
        [],
        [],
      ]);
    });

    test("puts the work item back in review with the failure when a conflict cannot be resolved", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        merge: { kind: "unsupported", reasons: ["CONFLICT (binary)"] },
      });

      await world.start();

      expect(world.changes).toMatchObject([
        ["running", "in_review", { reason: "conflict_unsupported" }],
      ]);
    });

    test("fails with setup_failed when git fails to merge", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        merge: new Error("git merge-tree failed: boom"),
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual([
        "setup_failed",
        "could not merge the default branch: Error: git merge-tree failed: boom",
      ]);
    });
  });

  describe("when the conflict is already gone", () => {
    // 衝突の解消の依頼だけ。衝突がもうないので、エージェントを起こす用がない。
    const CLEAN: Options = {
      request: CONFLICT_REQUEST,
      prStatus: OPEN_ON_TRUNK,
      merge: CLEAN_MERGE,
    };
    const GONE_REPLY = "PR は既定のブランチと衝突していませんでした。";
    const answer = (entry: number): EntryReplyDraft => ({
      entry,
      kind: "answer",
      body: "It is named so on purpose.",
    });

    test("puts the worktree on the head of the branch, as an ordinary revision does", async () => {
      const world = setUp(CLEAN);

      await world.start();

      expect([world.restores[0]?.[2], world.updates[1]]).toEqual([
        REMOTE_HEAD,
        { baseSha: REMOTE_HEAD, targetSha: TARGET, conflictHeadSha: null },
      ]);
    });

    test("does not start the agent, and does not ask it for the replies", async () => {
      const world = setUp(CLEAN);

      await world.start();

      expect(world.requests).toEqual([]);
    });

    // 場所も開かないので、囲いを求めるリポジトリでも、囲いなしに見える。
    test("ends well when codex builds, because it starts no agent", async () => {
      const world = setUp({
        ...CLEAN,
        config: { ...CONFIG, requires: ["confinement"] },
        settings: { agentModel: "gpt-6.2-sol", textModel: null },
      });

      await world.start();

      expect(world.latest().result).toBe("succeeded");
    });

    test("does not run the setup commands", async () => {
      const world = setUp(CLEAN);

      await world.start();

      expect(world.commands).toEqual([]);
    });

    test("answers the entry with the fixed text of the factory", async () => {
      const world = setUp(CLEAN);

      await world.start();

      expect(
        world.recordedReplies.flatMap((recorded) => recorded.replies),
      ).toEqual([{ entryId: "entry-1", kind: "answer", body: GONE_REPLY }]);
    });

    test("answers an entry that the factory queued with the fixed text, without the agent", async () => {
      const world = setUp({
        ...CLEAN,
        request: {
          ...CONFLICT_REQUEST,
          entries: [
            {
              id: "entry-1",
              kind: "auto_conflict",
              github: null,
              body: AUTO_CONFLICT_ENTRY_BODY,
              reply: null,
            },
          ],
        },
        lastPushed: REMOTE_HEAD,
      });

      await world.start();

      expect([
        world.requests,
        world.recordedReplies.flatMap((recorded) => recorded.replies),
      ]).toEqual([
        [],
        [{ entryId: "entry-1", kind: "answer", body: GONE_REPLY }],
      ]);
    });

    test("puts the work item back in review as answered, and pushes nothing", async () => {
      const world = setUp(CLEAN);

      await world.start();

      expect([
        world.changes.map((change) => change[2].reason),
        world.changes[0]?.[2].run,
        world.pushes,
        world.leakScans,
      ]).toEqual([
        ["request_answered"],
        { result: "succeeded", finishedAt: NOW },
        [],
        [],
      ]);
    });

    test("clears the conflict mark of the pull request, because the merge was clean", async () => {
      const world = setUp(CLEAN);

      await world.start();

      expect(world.conflictMarks).toEqual([["run-1", false]]);
    });

    test("writes no cost and no session, because the agent never ran", async () => {
      const world = setUp(CLEAN);

      await world.start();

      expect(world.latest().costUsd).toBeUndefined();
    });

    test("writes the success on the run alone when the work item moved", async () => {
      const world = setUp({ ...CLEAN, movedBefore: "in_review" });

      await world.start();

      expect(world.updates.at(-1)).toEqual({
        result: "succeeded",
        finishedAt: NOW,
        failureDetail: "work item moved before review",
      });
    });

    describe("with a question in the same request", () => {
      // 質問の答えが要るので、エージェントは起こす。ふつうの修正と同じに、先頭の上で進める。
      const WITH_QUESTION: Options = {
        ...CLEAN,
        request: CONFLICT_AND_QUESTION,
        commits: [[]],
        branchHeads: [REMOTE_HEAD],
        replies: [[answer(1), answer(2)]],
      };

      test("starts the agent as an ordinary revision, and tells it that the conflict is gone", async () => {
        const world = setUp(WITH_QUESTION);

        await world.start();

        expect([
          world.requests.length > 0,
          world.requests[0]?.prompt.includes(
            "「衝突の解消の依頼」と書いた修正依頼の衝突は、手元で取り込んでみると、ありませんでした。その依頼のために、直すものはありません。",
          ),
          world.requests[0]?.prompt.includes("conflict-paths"),
        ]).toEqual([true, true, false]);
      });

      test("runs the setup commands", async () => {
        const world = setUp(WITH_QUESTION);

        await world.start();

        expect(world.commands).toEqual(["bun install"]);
      });

      test("clears the conflict mark of the pull request", async () => {
        const world = setUp(WITH_QUESTION);

        await world.start();

        expect(world.conflictMarks).toEqual([["run-1", false]]);
      });

      test("answers the conflict entry with the fixed text, and the question with the reply of the agent", async () => {
        const world = setUp(WITH_QUESTION);

        await world.start();

        expect(
          world.recordedReplies.flatMap((recorded) => recorded.replies),
        ).toEqual([
          { entryId: "entry-1", kind: "answer", body: GONE_REPLY },
          {
            entryId: "entry-2",
            kind: "answer",
            body: "It is named so on purpose.",
          },
        ]);
      });

      test("ends as an answer, and pushes nothing", async () => {
        const world = setUp(WITH_QUESTION);

        await world.start();

        expect([
          world.changes.map((change) => change[2].reason),
          world.pushes,
        ]).toEqual([["request_answered"], []]);
      });

      test("keeps the fixed text when the agent says that it fixed or declined the conflict entry", async () => {
        const world = setUp({
          ...WITH_QUESTION,
          replies: [[{ entry: 1, kind: "decline", body: "No." }, answer(2)]],
        });

        await world.start();

        expect(world.recordedReplies[0]?.replies[0]).toEqual({
          entryId: "entry-1",
          kind: "answer",
          body: GONE_REPLY,
        });
      });

      test("pushes the commit that fixes the question, and still answers the conflict entry with the fixed text", async () => {
        const world = setUp({
          ...CLEAN,
          request: CONFLICT_AND_QUESTION,
          commits: [[NEW_COMMIT_SIGNED]],
          replies: [
            [
              { entry: 1, kind: "fix", body: "Resolved." },
              { entry: 2, kind: "fix", body: "Renamed." },
            ],
          ],
        });

        await world.start();

        expect([world.recordedReplies[0]?.replies, world.pushes]).toEqual([
          [
            { entryId: "entry-1", kind: "answer", body: GONE_REPLY },
            { entryId: "entry-2", kind: "fix", body: "Renamed." },
          ],
          [`acme/blog ${BRANCH} ${NEW_COMMIT}`],
        ]);
      });

      test("answers the conflict entry with the fixed text even when the agent gave no usable replies", async () => {
        const world = setUp({
          ...CLEAN,
          request: CONFLICT_AND_QUESTION,
          commits: [[NEW_COMMIT_SIGNED]],
          replies: [[], []],
        });

        await world.start();

        expect(
          world.recordedReplies[0]?.replies.map((reply) => reply.kind),
        ).toEqual(["answer", "fix"]);
      });

      test("fails with no_commits when the agent says that it fixed the question without a commit", async () => {
        const world = setUp({
          ...WITH_QUESTION,
          replies: [[answer(1), { entry: 2, kind: "fix", body: "Done." }]],
        });

        await world.start();

        expect(world.latest().failureKind).toBe("no_commits");
      });
    });
  });

  describe("when the default branch conflicts with the branch", () => {
    test("puts the worktree on the merge commit, not on the head of the branch", async () => {
      const world = setUp(MERGED_ON_TARGET);

      await world.start();

      expect(world.restores[0]).toEqual([WORKTREE, BRANCH, M0]);
    });

    test("writes the merge commit as the base of the range, with the head of the branch and the tip of the default branch", async () => {
      const world = setUp(MERGED_ON_TARGET);

      await world.start();

      expect(world.updates[1]).toEqual({
        baseSha: M0,
        targetSha: TARGET,
        conflictHeadSha: REMOTE_HEAD,
        defaultBranch: "trunk",
      });
    });

    test("runs the setup commands after the worktree is on the merge commit", async () => {
      const world = setUp(MERGED_ON_TARGET);

      await world.start();

      expect(world.prepareOrder.slice(0, 2)).toEqual([
        `restore ${M0}`,
        "run bun install",
      ]);
    });

    test("never sets the worktree to the head of the branch", async () => {
      const world = setUp(MERGED_ON_TARGET);

      await world.start();

      expect(world.restores.map((restore) => restore[2])).not.toContain(
        REMOTE_HEAD,
      );
    });

    test("reads the config and the extension from the tip of the default branch", async () => {
      const world = setUp(MERGED_ON_TARGET);

      await world.start();

      expect([world.configReads[0], world.stageReads[0]]).toEqual([
        TARGET,
        TARGET,
      ]);
    });

    test("finds the base of the pull request from the tip and the merge commit", async () => {
      const world = setUp(MERGED_ON_TARGET);

      await world.start();

      expect(world.mergeBases[0]).toEqual([TARGET, M0]);
    });

    test("verifies and scans the commits after the merge commit", async () => {
      const world = setUp(MERGED_ON_TARGET);

      await world.start();

      expect([world.sinceBase[0]?.[0], world.leakScans[0]?.from]).toEqual([
        M0,
        M0,
      ]);
    });

    // 衝突の印がロックファイルに入ると、解消するまで、準備のコマンドは通らない。
    describe("when a command of the preparation fails", () => {
      const DOCKER_CONFIG = {
        ...CONFIG,
        requires: ["docker" as const],
        services: ["docker compose up"],
      };

      test("stays on the merge commit, and hands the setup command to the agent", async () => {
        const world = setUp({
          ...MERGED_ON_TARGET,
          commandResults: { "bun install": [false] },
        });

        await world.start();

        expect(world.prepareOrder.slice(0, 2)).toEqual([
          `restore ${M0}`,
          "run bun install",
        ]);
        expect(world.requests[0]?.prompt).toContain("$ bun install");
        expect(world.requests[0]?.prompt).toContain("content: src/a.ts");
        expect(world.pushes).toEqual([`acme/blog ${BRANCH} ${SEALED}`]);
      });

      // 衝突している間は、通らないのがふつうなので、故障には数えない。
      test("logs the failed command without counting it as an internal error", async () => {
        const world = setUp({
          ...MERGED_ON_TARGET,
          commandResults: { "bun install": [false] },
        });

        await world.start();

        expect([
          world.logged.filter((line) => line.startsWith("bun install failed")),
          world.loggedErrors,
        ]).toEqual([
          [
            `bun install failed on the conflicts of run ${REVISION.id}, so the agent fixes it`,
          ],
          [],
        ]);
      });

      test("hands a service that does not start to the agent, and still runs the setup", async () => {
        const world = setUp({
          ...MERGED_ON_TARGET,
          config: DOCKER_CONFIG,
          commandResults: { "docker compose up": [false, true] },
        });

        await world.start();

        expect(world.prepareOrder.slice(0, 5)).toEqual([
          `restore ${M0}`,
          `open ${REVISION.id} new`,
          "run docker compose up",
          "run bun install",
          "prepared",
        ]);
        expect(world.requests[0]?.prompt).toContain("$ docker compose up");
      });

      // 準備を終えていない VM を、次の続きに使わせないため。
      test("does not count the sandbox as prepared when the setup fails", async () => {
        const world = setUp({
          ...MERGED_ON_TARGET,
          config: DOCKER_CONFIG,
          commandResults: { "bun install": [false] },
        });

        await world.start();

        expect(world.prepareOrder).not.toContain("prepared");
      });

      test("fails without the agent when there is no conflict to resolve", async () => {
        const world = setUp({
          ...MERGED_ON_TARGET,
          merge: CLEAN_MERGE,
          prStatus: { ...OPEN_ON_TRUNK, headSha: REMOTE_HEAD },
          targetInHead: false,
          commandResults: { "bun install": [false] },
        });

        await world.start();

        expect([world.latest().failureKind, world.requests]).toEqual([
          "setup_failed",
          [],
        ]);
      });

      test("fails when the time limit is reached during the setup", async () => {
        const world = setUp({
          ...MERGED_ON_TARGET,
          run: { ...REVISION, activeMs: 1e12 },
        });

        await world.start();

        expect(world.latest().failureKind).toBe("time_exceeded");
      });
    });

    test("tells the agent the conflicts as a list, and the range after the merge commit", async () => {
      const world = setUp(MERGED_ON_TARGET);

      await world.start();

      const prompt = world.requests[0]?.prompt ?? "";

      expect([
        prompt.includes("content: src/a.ts"),
        prompt.includes(`git log ${M0}..HEAD`),
        prompt.includes(`git log ${TARGET}..HEAD`),
      ]).toEqual([true, true, false]);
    });

    test("keeps the work on the merge commit when it fails after the agent", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        commandResults: { "bun test": [false, false, false] },
      });

      await world.start();

      expect(world.patches[0]).toEqual([
        WORKTREE,
        M0,
        "/data/runs/run-2/changes.patch",
      ]);
    });

    test("reads the git name and email of the user once, in the preparation", async () => {
      const world = setUp(MERGED_ON_TARGET);

      await world.start();

      expect(world.identityReads).toEqual(["read"]);
    });

    test("reads the identity before the agent starts, and hands that value to the merge commit", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        identity: { name: "Other", email: "o@example.com" },
      });

      await world.start();

      expect([
        world.events.indexOf("identity"),
        world.seals[0]?.author,
      ]).toEqual([0, { name: "Other", email: "o@example.com" }]);
    });

    test("does not read the identity of the user when the conflict is gone", async () => {
      const world = setUp({ ...MERGED_ON_TARGET, merge: CLEAN_MERGE });

      await world.start();

      expect(world.identityReads).toEqual([]);
    });

    test("does not read the identity of the user for an ordinary revision", async () => {
      const world = setUp();

      await world.start();

      expect(world.identityReads).toEqual([]);
    });

    test("fails with setup_failed, before the agent, when the git name and email cannot be read", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        identity: new Error("the git name or email of the user is not set"),
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.requests,
      ]).toEqual([
        "setup_failed",
        "could not read the git name and email of the user: Error: the git name or email of the user is not set",
        [],
      ]);
    });

    test("fails with setup_failed, before the agent, when the default branch has a name that cannot be written in the merge commit", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        sync: {
          ok: true,
          defaultBranch: "-x",
          sha: TARGET,
          branchHead: REMOTE_HEAD,
        },
        prStatus: { ...OPEN_ON_TRUNK, baseRefName: "-x" },
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.identityReads,
        world.requests,
      ]).toEqual([
        "setup_failed",
        "the branch name -x cannot be written in the merge commit of a conflict resolution",
        [],
        [],
      ]);
    });

    test("fails with setup_failed, before the agent, when the branch of the pull request has a name that cannot be written in the merge commit", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        run: { ...REVISION, branch: "feature with space" },
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.requests,
      ]).toEqual([
        "setup_failed",
        "the branch name feature with space cannot be written in the merge commit of a conflict resolution",
        [],
      ]);
    });

    test("fails with setup_failed when the worktree cannot be put on the merge commit", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        restoreError: new Error("boom"),
      });

      await world.start();

      expect(world.latest().failureDetail).toBe(
        `could not set the worktree of the branch ${BRANCH} to ${M0}: Error: boom`,
      );
    });
  });

  describe("when it continues after a stop", () => {
    // 準備を終えて、エージェントの作業の途中で止まった、衝突の解消の実行。準備が書いた値を持つ。
    const STOPPED: Run = {
      ...REVISION,
      phase: "implementing",
      baseSha: M0,
      targetSha: TARGET,
      conflictHeadSha: REMOTE_HEAD,
    };

    test("does not go to the network, and does not put the worktree anywhere before the push", async () => {
      const world = setUp({ ...MERGED_ON_TARGET, run: STOPPED });

      await world.start();

      expect([
        world.syncs,
        world.restores.filter((restore) => restore[2] !== SEALED),
      ]).toEqual([[], []]);
    });

    test("finds the conflicts again from the recorded head and tip", async () => {
      const world = setUp({ ...MERGED_ON_TARGET, run: STOPPED });

      await world.start();

      expect(world.merges).toEqual([[REMOTE_HEAD, TARGET]]);
    });

    test("reads the git name and email of the user again, because the config may have changed while it stopped", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        run: STOPPED,
        identity: { name: "Changed", email: "c@example.com" },
      });

      await world.start();

      expect([world.identityReads, world.seals[0]?.author]).toEqual([
        ["read"],
        { name: "Changed", email: "c@example.com" },
      ]);
    });

    test("fails with setup_failed, before the agent, when the git name and email cannot be read again", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        run: STOPPED,
        identity: new Error("gone"),
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.requests,
      ]).toEqual([
        "setup_failed",
        "could not read the git name and email of the user again: Error: gone",
        [],
      ]);
    });

    test("keeps the merge commit as the base of the range", async () => {
      const world = setUp({ ...MERGED_ON_TARGET, run: STOPPED });

      await world.start();

      expect(world.sinceBase[0]?.[0]).toBe(M0);
    });

    test("reads the config from the tip of the default branch", async () => {
      const world = setUp({ ...MERGED_ON_TARGET, run: STOPPED });

      await world.start();

      expect(world.configReads[0]).toBe(TARGET);
    });

    test("tells the conflicts in the first prompt when the agent was never started", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        run: { ...STOPPED, sessionId: null },
      });

      await world.start();

      expect(world.requests[0]?.prompt).toContain("content: src/a.ts");
    });

    test.each([
      [
        "clean, at another commit",
        { ...CLEAN_MERGE, mergeCommit: "7".repeat(40) },
      ],
      [
        "another merge commit",
        { ...CONFLICTS, mergeCommit: "7".repeat(40) } as const,
      ],
      [
        "unsupported",
        { kind: "unsupported", reasons: ["CONFLICT (binary)"] } as const,
      ],
    ])("fails with setup_failed when the merge is %s", async (_case, merge) => {
      const world = setUp({ ...MERGED_ON_TARGET, run: STOPPED, merge });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.requests,
      ]).toEqual([
        "setup_failed",
        "the merge of the conflict resolution run is not the one that the run started from",
        [],
      ]);
    });

    test("fails with setup_failed when git cannot find the conflicts again", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        run: STOPPED,
        merge: new Error("boom"),
      });

      await world.start();

      expect(world.latest().failureDetail).toBe(
        "could not read the conflicts of the run again: Error: boom",
      );
    });

    test.each([
      ["the tip of the default branch", { targetSha: null }],
      ["the commit it started from", { baseSha: null }],
    ])("fails with agent_error when the run lost %s", async (_case, lost) => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        run: { ...STOPPED, ...lost },
      });

      await world.start();

      expect(world.latest().failureKind).toBe("agent_error");
    });

    test("prepares again, from the network, when it stopped while preparing", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        run: { ...STOPPED, phase: "preparing" },
      });

      await world.start();

      expect([
        world.syncs.length,
        world.merges,
        world.restores[0]?.[2],
      ]).toEqual([1, [[REMOTE_HEAD, TARGET]], M0]);
    });

    test("forgets the head of a resolution when it prepares again and the conflict is gone", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        merge: CLEAN_MERGE,
        run: { ...STOPPED, phase: "preparing" },
      });

      await world.start();

      expect(world.updates[1]).toEqual({
        baseSha: REMOTE_HEAD,
        targetSha: TARGET,
        conflictHeadSha: null,
      });
    });

    test("does not merge a run that did not start from a merge, however the request reads", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        run: { ...STOPPED, conflictHeadSha: null, baseSha: REMOTE_HEAD },
      });

      await world.start();

      expect(world.merges).toEqual([]);
    });
  });
});

describe("a merge without a conflict that GitHub still calls a conflict", () => {
  const CONFLICTING_ON_TRUNK: PullRequestStatus = {
    ...OPEN_ON_TRUNK,
    headSha: REMOTE_HEAD,
  };
  // 手元では衝突なしに取り込めて、GitHub が衝突と答え続ける。エージェントはコミットを足さない。
  const PUSHED_MERGE: Options = {
    ...MERGED_ON_TARGET,
    merge: CLEAN_MERGE,
    prStatus: CONFLICTING_ON_TRUNK,
    targetInHead: false,
    commits: [[]],
    branchHeads: [M0],
  };
  const PUSH_REPLY = {
    entryId: "entry-1",
    kind: "fix" as const,
    body: CLEAN_MERGE_REPLY_BODY,
  };
  // 検証を1回直させる。直しの後は、エージェントのコミットが1つある。
  const FIXED_ONCE: Options = {
    ...PUSHED_MERGE,
    commandResults: { "bun test": [false, true] },
    commits: [[], [NEW_COMMIT_SIGNED]],
    branchHeads: [M0, NEW_COMMIT],
  };
  // 準備を終えた後に止まった実行。
  const STOPPED_MERGE: Run = {
    ...PUBLISHING,
    baseSha: M0,
    targetSha: TARGET,
    conflictHeadSha: REMOTE_HEAD,
    defaultBranch: "trunk",
  };
  const AUTO_REQUEST: ChangeRequest = {
    ...CONFLICT_REQUEST,
    entries: [
      {
        id: "entry-1",
        kind: "auto_conflict",
        github: null,
        body: AUTO_CONFLICT_ENTRY_BODY,
        reply: null,
      },
    ],
  };
  const repliesOf = (world: ReturnType<typeof setUp>) =>
    world.recordedReplies.flatMap((recorded) => recorded.replies);

  test("checks the merged tree, and pushes the clean merge commit without the agent", async () => {
    const world = setUp(PUSHED_MERGE);

    await world.start();

    expect([
      world.latest().result,
      world.requests,
      world.commands,
      world.seals[0]?.head,
      world.pushes,
    ]).toEqual([
      "succeeded",
      [],
      ["bun install", "bun test"],
      M0,
      [`acme/blog ${BRANCH} ${SEALED}`],
    ]);
  });

  test("prepares as a resolution does, and names the commit that it pushed", async () => {
    const world = setUp(PUSHED_MERGE);

    await world.start();

    expect([world.restores[0]?.[2], world.updates[1]]).toEqual([
      M0,
      {
        baseSha: M0,
        targetSha: TARGET,
        conflictHeadSha: REMOTE_HEAD,
        defaultBranch: "trunk",
      },
    ]);
    expect(world.latest().pushedSha).toBe(SEALED);
  });

  test("clears the conflict mark when the merge was pushed", async () => {
    const world = setUp(PUSHED_MERGE);

    await world.start();

    expect(world.conflictMarks).toEqual([["run-1", false]]);
  });

  test("clears the conflict mark only after the push", async () => {
    const world = setUp({
      ...PUSHED_MERGE,
      push: { ok: false, detail: "rejected" },
    });

    await world.start();

    expect(world.conflictMarks).toEqual([]);
  });

  test("replies with the fixed text, after the push", async () => {
    const world = setUp(PUSHED_MERGE);

    await world.start();

    expect([repliesOf(world), world.order]).toEqual([
      [PUSH_REPLY],
      ["push", "record"],
    ]);
  });

  test.each<[string, RunFailure["kind"], Options]>([
    [
      "the push is refused",
      "publish_failed",
      { push: { ok: false, detail: "rejected" } },
    ],
    [
      "the scan finds a secret in the merge commit",
      "leak_found",
      {
        objectScan: {
          kind: "found",
          findings: [{ kind: "pr_text", rule: "r", field: "body", line: 1 }],
        },
      },
    ],
    [
      "a person approved in between",
      "review_state_unsafe",
      {
        request: AUTO_REQUEST,
        prStatuses: [
          CONFLICTING_ON_TRUNK,
          CONFLICTING_ON_TRUNK,
          { ...CONFLICTING_ON_TRUNK, approved: true },
        ],
      },
    ],
  ])("does not say that it pushed when %s", async (_case, kind, options) => {
    const world = setUp({ ...PUSHED_MERGE, ...options });

    await world.start();

    expect([world.latest().failureKind, repliesOf(world)]).toEqual([kind, []]);
  });

  test("scans the merge commit, but not the empty range", async () => {
    const world = setUp(PUSHED_MERGE);

    await world.start();

    expect([world.leakScans, world.objectReads]).toEqual([[], [SEALED]]);
  });

  test("keeps the text of the body, and says why in the record", async () => {
    const world = setUp(PUSHED_MERGE);

    await world.start();

    expect(world.rewritten[0]?.body).toStartWith(PR_PROSE);
    expect(world.rewritten[0]?.body).toContain(
      "理由: 既定のブランチの取り込みだけを push しました",
    );
  });

  test("does not merge when GitHub does not settle", async () => {
    const world = setUp({
      ...PUSHED_MERGE,
      prStatus: { ...CONFLICTING_ON_TRUNK, mergeable: "unknown" },
    });

    await world.start();

    expect([world.pushes, world.waits]).toEqual([[], [3000, 3000, 3000, 3000]]);
  });

  describe("when GitHub does not settle", () => {
    const UNSETTLED: Options = {
      ...PUSHED_MERGE,
      prStatus: { ...CONFLICTING_ON_TRUNK, mergeable: "unknown" },
      branchHeads: [REMOTE_HEAD],
    };
    const UNCONFIRMED_REPLY = {
      entryId: "entry-1",
      kind: "answer" as const,
      body: CONFLICT_UNCONFIRMED_REPLY_BODY,
    };
    const ANSWERS: readonly EntryReplyDraft[] = [
      { entry: 1, kind: "answer", body: "Gone." },
      { entry: 2, kind: "answer", body: "On purpose." },
    ];
    const answeredBefore = (body: string): ChangeRequest => ({
      ...CONFLICT_AND_QUESTION,
      entries: CONFLICT_AND_QUESTION.entries.map((entry) =>
        entry.kind === "conflict"
          ? { ...entry, reply: { kind: "answer", body, repliedAt: NOW } }
          : entry,
      ),
    });

    test("does not say that there was no conflict", async () => {
      const world = setUp(UNSETTLED);

      await world.start();

      expect([world.latest().result, repliesOf(world).at(-1)]).toEqual([
        "succeeded",
        UNCONFIRMED_REPLY,
      ]);
    });

    test("keeps that reply next to the answer to a question", async () => {
      const world = setUp({
        ...UNSETTLED,
        request: CONFLICT_AND_QUESTION,
        replies: [ANSWERS],
      });

      await world.start();

      expect(world.recordedReplies.at(-1)?.replies).toEqual([
        UNCONFIRMED_REPLY,
        { entryId: "entry-2", kind: "answer", body: "On purpose." },
      ]);
    });

    test("keeps that reply when it continues after a stop", async () => {
      const world = setUp({
        ...UNSETTLED,
        request: answeredBefore(CONFLICT_UNCONFIRMED_REPLY_BODY),
        run: { ...PUBLISHING, phase: "implementing" },
        replies: [ANSWERS],
      });

      await world.start();

      expect(world.recordedReplies.at(-1)?.replies[0]).toEqual(
        UNCONFIRMED_REPLY,
      );
    });

    test("takes that reply back when it prepares again and GitHub settled", async () => {
      const world = setUp({
        ...UNSETTLED,
        prStatus: { ...CONFLICTING_ON_TRUNK, mergeable: "mergeable" },
        request: answeredBefore(CONFLICT_UNCONFIRMED_REPLY_BODY),
        replies: [ANSWERS],
      });

      await world.start();

      expect(world.recordedReplies.at(-1)?.replies[0]?.body).toBe(
        CONFLICT_GONE_REPLY_BODY,
      );
    });

    describe("and it prepares again and the branches conflict", () => {
      const RESOLVED: Options = {
        ...MERGED_ON_TARGET,
        commits: [[NEW_COMMIT_SIGNED]],
        markers: [[]],
        replies: [[{ entry: 1, kind: "fix", body: "Kept both sides." }]],
      };
      const RESOLVED_REPLIES = [
        { entryId: "entry-1", kind: "fix" as const, body: "Kept both sides." },
      ];
      // 衝突の解消だけの依頼。ほかの中身があると、古い答えが残っていても、すべての答えを頼み直すので、違いが出ない。
      const onlyConflict = (body: string): ChangeRequest => ({
        ...CONFLICT_REQUEST,
        entries: answeredBefore(body).entries.slice(0, 1),
      });
      // 準備が保存した答え。
      const savedByPreparation = async (options: Options): Promise<string> => {
        const world = setUp(options);
        await world.start();
        return world.recordedReplies[0]?.replies[0]?.body ?? "";
      };

      test("asks for the reply again", async () => {
        const world = setUp({
          ...RESOLVED,
          request: onlyConflict(CONFLICT_UNCONFIRMED_REPLY_BODY),
        });

        await world.start();

        expect(repliesOf(world)).toEqual(RESOLVED_REPLIES);
      });

      test("asks for the reply again after a preparation in between that found no conflict", async () => {
        const unconfirmed = await savedByPreparation({
          ...UNSETTLED,
          request: CONFLICT_REQUEST,
        });
        const gone = await savedByPreparation({
          ...UNSETTLED,
          prStatus: { ...CONFLICTING_ON_TRUNK, mergeable: "mergeable" },
          request: onlyConflict(unconfirmed),
        });
        const world = setUp({ ...RESOLVED, request: onlyConflict(gone) });

        await world.start();

        expect([unconfirmed, gone, repliesOf(world)]).toEqual([
          CONFLICT_UNCONFIRMED_REPLY_BODY,
          CONFLICT_GONE_REPLY_BODY,
          RESOLVED_REPLIES,
        ]);
      });

      test("keeps no old reply when the preparation fails after the merge", async () => {
        const world = setUp({
          ...RESOLVED,
          request: onlyConflict(CONFLICT_GONE_REPLY_BODY),
          configMissingAt: [TARGET],
        });

        await world.start();

        expect([
          world.latest().failureKind,
          world.savedReplies.get("entry-1"),
        ]).toEqual(["setup_failed", null]);
      });
    });
  });

  describe("when a check fails on the merged tree", () => {
    test("asks a new session to fix it, with the request before the failure", async () => {
      const world = setUp(FIXED_ONCE);

      await world.start();

      const prompt = world.requests[0]?.prompt ?? "";
      expect([
        prompt.includes("衝突なしに取り込み済みです"),
        prompt.indexOf("<change-request-") < prompt.indexOf("<check-output-"),
        world.pushes,
      ]).toEqual([true, true, [`acme/blog ${BRANCH} ${SEALED}`]]);
    });

    test("scans the commit of the fix, and still replies with the fixed text", async () => {
      const world = setUp(FIXED_ONCE);

      await world.start();

      expect([
        world.leakScans.map(({ from, to }) => [from, to]),
        repliesOf(world),
      ]).toEqual([[[M0, NEW_COMMIT]], [PUSH_REPLY]]);
    });

    test("asks the same session to go on when it stopped during the fix", async () => {
      const world = setUp({
        ...FIXED_ONCE,
        run: { ...STOPPED_MERGE, phase: "fixing", fixCount: 1 },
        commandResults: {},
        commits: [[NEW_COMMIT_SIGNED]],
        branchHeads: [NEW_COMMIT],
      });

      await world.start();

      expect([
        world.requests[0]?.prompt,
        world.requests[0]?.resumeSessionId,
        world.pushes,
      ]).toEqual([
        CONTINUE_PROMPT,
        "session-9",
        [`acme/blog ${BRANCH} ${SEALED}`],
      ]);
    });

    test("does not repeat the request in the second fix", async () => {
      const world = setUp({
        ...FIXED_ONCE,
        commandResults: { "bun test": [false, false, true] },
      });

      await world.start();

      expect(world.requests[1]?.prompt).not.toContain("<change-request-");
    });

    test("fails with checks_failed, and pushes nothing, when it cannot be fixed", async () => {
      const world = setUp({
        ...FIXED_ONCE,
        commandResults: { "bun test": [false, false, false] },
      });

      await world.start();

      expect([world.latest().failureKind, world.pushes]).toEqual([
        "checks_failed",
        [],
      ]);
    });
  });

  describe("with a question in the same request", () => {
    const WITH_QUESTION: Options = {
      ...PUSHED_MERGE,
      request: CONFLICT_AND_QUESTION,
    };
    const second = (kind: EntryReplyDraft["kind"]): EntryReplyDraft => ({
      entry: 2,
      kind,
      body: "On purpose.",
    });

    test("asks the agent on the merged tree, and pushes the merge with the answer", async () => {
      const world = setUp({
        ...WITH_QUESTION,
        replies: [[fix(1), second("answer")]],
      });

      await world.start();

      expect([
        world.requests[0]?.prompt.includes("衝突なしに取り込み済みです"),
        repliesOf(world),
        world.pushes,
      ]).toEqual([
        true,
        [
          { entryId: "entry-2", kind: "answer", body: "On purpose." },
          PUSH_REPLY,
        ],
        [`acme/blog ${BRANCH} ${SEALED}`],
      ]);
    });

    test("keeps only the reply to the other entry when it says that it fixed it", async () => {
      const world = setUp({
        ...WITH_QUESTION,
        replies: [[fix(1), second("fix")]],
      });

      await world.start();

      expect(repliesOf(world)).toEqual([
        { entryId: "entry-2", kind: "fix", body: "On purpose." },
      ]);
    });

    test.each([
      ["budget_exceeded", "budget_exceeded"],
      ["time_exceeded", "timed_out"],
    ] as const)(
      "fails with %s, and pushes and saves nothing, when the call for the replies reaches the limit",
      async (kind, outcome) => {
        const world = setUp({
          ...WITH_QUESTION,
          replyOutcome: stopped(outcome),
        });

        await world.start();

        expect([
          world.latest().failureKind,
          world.pushes,
          world.recordedReplies,
        ]).toEqual([kind, [], []]);
      },
    );

    test("does not ask for the replies again when only the reply after the push is missing", async () => {
      const [conflict, question] = CONFLICT_AND_QUESTION.entries;
      if (conflict === undefined || question === undefined) {
        throw new Error("the request has two entries");
      }
      const world = setUp({
        ...WITH_QUESTION,
        run: { ...STOPPED_MERGE, phase: "publishing" },
        request: {
          ...CONFLICT_AND_QUESTION,
          entries: [
            conflict,
            {
              ...question,
              reply: { kind: "answer", body: "On purpose.", repliedAt: NOW },
            },
          ],
        },
      });

      await world.start();

      expect([world.requests, repliesOf(world)]).toEqual([[], [PUSH_REPLY]]);
    });

    test("fails with no_commits, and pushes nothing, when it says that it fixed the other entry", async () => {
      const world = setUp({
        ...WITH_QUESTION,
        replies: [[fix(1), second("fix")]],
      });

      await world.start();

      expect([world.latest().failureKind, world.pushes]).toEqual([
        "no_commits",
        [],
      ]);
    });

    test("asks to restore the merge when the agent took it away", async () => {
      const world = setUp({
        ...WITH_QUESTION,
        baseIsAncestor: false,
        branchHeads: [REMOTE_HEAD],
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.requests[1]?.prompt.includes("was rewritten"),
        world.pushes,
      ]).toEqual(["checks_failed", true, []]);
    });
  });

  test("does not push a merge that the factory queued when a person approved in between", async () => {
    const world = setUp({
      ...PUSHED_MERGE,
      request: AUTO_REQUEST,
      prStatuses: [
        CONFLICTING_ON_TRUNK,
        CONFLICTING_ON_TRUNK,
        { ...CONFLICTING_ON_TRUNK, approved: true },
      ],
    });

    await world.start();

    expect([world.latest().failureKind, world.pushes]).toEqual([
      "review_state_unsafe",
      [],
    ]);
  });

  test("checks and pushes without asking GitHub about the conflict again when it continues after a stop", async () => {
    const world = setUp({
      ...PUSHED_MERGE,
      run: { ...STOPPED_MERGE, phase: "verifying" },
    });

    await world.start();

    expect([world.waits, world.requests, world.pushes]).toEqual([
      [],
      [],
      [`acme/blog ${BRANCH} ${SEALED}`],
    ]);
  });
});

describe("a resolution that changes nothing", () => {
  // 作業ツリーが手つかずで、ブランチの先頭が、ファクトリーが作ったマージのコミット(M0)のまま。衝突の印は、残っている。
  const UNTOUCHED_RESOLUTION: Options = {
    ...MERGED_ON_TARGET,
    commits: [[]],
    branchHeads: [M0],
  };
  const answer = (entry: number): EntryReplyDraft => ({
    entry,
    kind: "answer",
    body: "The conflict is not a conflict.",
  });
  const decline = (entry: number): EntryReplyDraft => ({
    entry,
    kind: "decline",
    body: "Out of scope.",
  });

  test("fails with conflict_unresolved when the agent replies that it answered", async () => {
    const world = setUp({ ...UNTOUCHED_RESOLUTION, replies: [[answer(1)]] });

    await world.start();

    expect(world.latest().failureKind).toBe("conflict_unresolved");
  });

  test("fails with conflict_unresolved when the agent replies that it declined", async () => {
    const world = setUp({ ...UNTOUCHED_RESOLUTION, replies: [[decline(1)]] });

    await world.start();

    expect(world.latest().failureKind).toBe("conflict_unresolved");
  });

  test("puts the work item back in review for the failure, not as answered or declined", async () => {
    const world = setUp({ ...UNTOUCHED_RESOLUTION, replies: [[answer(1)]] });

    await world.start();

    expect(world.changes[0]?.[2].reason).toBe("conflict_unresolved");
  });

  test("tells in the detail that the conflicts are still in the branch", async () => {
    const world = setUp({ ...UNTOUCHED_RESOLUTION, replies: [[answer(1)]] });

    await world.start();

    expect(world.latest().failureDetail).toBe(
      "the agent made no commits, so the conflicts of the merge are still in the branch",
    );
  });

  test("pushes nothing and keeps the conflict mark", async () => {
    const world = setUp({ ...UNTOUCHED_RESOLUTION, replies: [[answer(1)]] });

    await world.start();

    expect([world.pushes, world.seals, world.conflictMarks]).toEqual([
      [],
      [],
      [],
    ]);
  });

  test("does not ask for the replies of the entries", async () => {
    const world = setUp({ ...UNTOUCHED_RESOLUTION, replies: [[answer(1)]] });

    await world.start();

    expect(world.recordedReplies).toEqual([]);
  });

  test("still fails with no_commits when the worktree was changed without a commit", async () => {
    const world = setUp({ ...UNTOUCHED_RESOLUTION, clean: false });

    await world.start();

    expect(world.latest().failureKind).toBe("no_commits");
  });

  test("keeps the text that the agent wrote about the conflict that it resolved", async () => {
    const world = setUp({
      ...MERGED_ON_TARGET,
      commits: [[NEW_COMMIT_SIGNED]],
      markers: [[]],
      replies: [[{ entry: 1, kind: "fix", body: "Kept both sides." }]],
    });

    await world.start();

    expect(world.recordedReplies.map(({ replies }) => replies)).toEqual([
      [{ entryId: "entry-1", kind: "fix", body: "Kept both sides." }],
    ]);
  });

  test("answers a question that was batched with the conflict, when the conflict was resolved by commits", async () => {
    const world = setUp({
      ...MERGED_ON_TARGET,
      request: CONFLICT_AND_QUESTION,
      commits: [[NEW_COMMIT_SIGNED]],
      markers: [[]],
      replies: [
        [{ entry: 1, kind: "fix", body: "Resolved the conflict." }, answer(2)],
      ],
    });

    await world.start();

    expect([
      world.latest().result,
      world.recordedReplies[0]?.replies.map((reply) => reply.kind),
      world.pushes,
    ]).toEqual([
      "succeeded",
      ["fix", "answer"],
      [`acme/blog ${BRANCH} ${SEALED}`],
    ]);
  });
});

describe("a revision run that also resolves a conflict that nobody asked for", () => {
  // 画面で打った依頼だけ。PR は衝突していて、ファクトリーが自分で解消してよい。
  const JOINED: Options = {
    prStatus: OPEN_ON_TRUNK,
    joinable: OPEN_ON_TRUNK,
    merge: CONFLICTS,
    mergeBase: TARGET,
  };
  const replyOf = (kind: EntryReplyDraft["kind"]): EntryReplyDraft => ({
    entry: 1,
    kind,
    body: "On purpose.",
  });
  // ファクトリーが並べた、レビューの指摘だけの依頼。
  const FINDING_ONLY: ChangeRequest = {
    ...REQUEST,
    entries: [
      {
        id: "entry-1",
        kind: "review_finding",
        github: null,
        body: "Rename it.",
        finding: {
          reviewRunId: "run-review",
          index: 0,
          reviewedHeadSha: REMOTE_HEAD,
          label: "must",
          depth: null,

          path: null,
          line: null,
          title: "Rename",
        },
        reply: null,
      },
    ],
  };

  test("asks whether it may join with the fetched head, and starts the agent on the merge", async () => {
    const world = setUp(JOINED);

    await world.start();

    expect([
      world.joinInputs.map(({ head, originRunId, known }) => ({
        head,
        originRunId,
        known,
      })),
      world.restores[0]?.[2],
      world.requests[0]?.prompt.includes("一覧のすべての衝突を"),
    ]).toEqual([
      [{ head: REMOTE_HEAD, originRunId: "run-1", known: undefined }],
      M0,
      true,
    ]);
  });

  test("pushes the merge commit once, removes the conflict mark and says that it updated the pull request", async () => {
    const world = setUp(JOINED);

    await world.start();

    expect([
      world.pushes,
      world.conflictMarks,
      world.changes[0]?.[2].reason,
    ]).toEqual([
      [`acme/blog ${BRANCH} ${SEALED}`],
      [["run-1", false]],
      "pr_updated",
    ]);
  });

  test("does not ask again whether it may join when it continues after a stop", async () => {
    const world = setUp({
      ...JOINED,
      run: {
        ...REVISION,
        phase: "implementing",
        baseSha: M0,
        targetSha: TARGET,
        conflictHeadSha: REMOTE_HEAD,
        defaultBranch: "trunk",
      },
    });

    await world.start();

    expect([world.joinInputs, world.pushes]).toEqual([
      [],
      [`acme/blog ${BRANCH} ${SEALED}`],
    ]);
  });

  test("hands the state that it read for the findings over, instead of reading it again", async () => {
    const world = setUp({ ...JOINED, request: FINDING_ONLY });

    await world.start();

    // 準備で1回、push の前に1回読む。
    expect([
      world.joinInputs[0]?.known,
      world.stateReads.length,
      world.pushes,
    ]).toEqual([OPEN_ON_TRUNK, 2, [`acme/blog ${BRANCH} ${SEALED}`]]);
  });

  test.each([
    [
      "the conflict cannot be resolved",
      { merge: { kind: "unsupported", reasons: ["CONFLICT (binary)"] } },
      0,
    ],
    ["the git of the server is old", { supportsMerge: false }, 0],
    ["the author cannot be read", { identity: new Error("no user.name") }, 0],
    // 見送りではなく、故障である。内部エラーに数える。
    ["the merge fails", { merge: new Error("boom") }, 1],
  ] satisfies [string, Options, number][])(
    "fixes only the request, and keeps the conflict mark, when %s",
    async (_name, options, errors) => {
      const world = setUp({ ...JOINED, ...options });

      await world.start();

      expect([
        world.latest().result,
        world.restores.map((restore) => restore[2]),
        world.pushes,
        world.conflictMarks,
        world.logged.some((line) =>
          line.includes("goes on without resolving the conflict"),
        ),
        world.loggedErrors.length,
      ]).toEqual([
        "succeeded",
        [REMOTE_HEAD],
        [`acme/blog ${BRANCH} ${NEW_COMMIT}`],
        [],
        true,
        errors,
      ]);
    },
  );

  test("does not go on when a person stops it while it decides", async () => {
    const world = setUp({ ...JOINED, stopDuring: "join" });

    await world.start();

    expect([world.restores, world.requests, world.logged]).toEqual([
      [],
      [],
      [],
    ]);
  });

  describe("when the default branch is broken", () => {
    test.each([
      ["has no config", { configMissingAt: [TARGET] }],
      [
        "has skills that would overwrite each other",
        { extensionBrokenAt: TARGET },
      ],
      [
        "has what codex cannot be given",
        {
          agentsAt: TARGET,
          config: { ...CONFIG, requires: ["confinement"] },
          settings: { agentModel: "gpt-6.2-sol", textModel: null },
        },
      ],
    ] satisfies [string, Options][])(
      "goes back to the head of the pull request, and fixes only the request, when it %s",
      async (_name, broken) => {
        const world = setUp({ ...JOINED, ...broken, mergeBaseOfHead: START });

        await world.start();

        expect([
          world.latest().result,
          world.latest().conflictHeadSha,
          world.latest().baseSha,
          world.pushes,
          world.conflictMarks,
          world.logged.some((line) =>
            line.includes("goes back to the head of the pull request"),
          ),
          world.loggedErrors,
        ]).toEqual([
          "succeeded",
          null,
          REMOTE_HEAD,
          [`acme/blog ${BRANCH} ${NEW_COMMIT}`],
          [],
          true,
          [],
        ]);
      },
    );

    test("fails with setup_failed when the head has no config either", async () => {
      const world = setUp({
        ...JOINED,
        mergeBaseOfHead: START,
        configMissingAt: [TARGET, START],
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.configReads,
        world.requests,
      ]).toEqual(["setup_failed", [TARGET, START], []]);
    });

    test("does not go back when the request asks to resolve the conflict", async () => {
      const world = setUp({ ...MERGED_ON_TARGET, configMissingAt: [TARGET] });

      await world.start();

      expect([world.latest().failureKind, world.configReads]).toEqual([
        "setup_failed",
        [TARGET],
      ]);
    });
  });

  test.each([
    ["tells", JOINED, true],
    ["does not tell", {}, false],
  ] satisfies [string, Options, boolean][])(
    "%s the agent to leave the commits of the resolution out of the kinds of the replies",
    async (_name, options, told) => {
      const world = setUp(options);

      await world.start();

      expect(
        world.requests.some(({ prompt }) =>
          prompt.includes("種別に数えないでください"),
        ),
      ).toBe(told);
    },
  );

  describe("when the setup fails on the merge", () => {
    test("does not go back when the time limit is reached during the setup", async () => {
      const world = setUp({ ...JOINED, run: { ...REVISION, activeMs: 1e12 } });

      await world.start();

      // 失敗の後始末も作業のフォルダを揃えるので、設定を読んだ回数で、準備をやり直していないことを見る。
      expect([world.latest().failureKind, world.configReads]).toEqual([
        "time_exceeded",
        [TARGET],
      ]);
    });

    test("goes back to the head of the pull request once, and fixes only the request", async () => {
      const world = setUp({
        ...JOINED,
        commandResults: { "bun install": [false, true] },
      });

      await world.start();

      expect([
        world.prepareOrder.slice(0, 4),
        world.latest().conflictHeadSha,
        world.latest().baseSha,
        world.pushes,
        world.conflictMarks,
      ]).toEqual([
        [
          `restore ${M0}`,
          "run bun install",
          `restore ${REMOTE_HEAD}`,
          "run bun install",
        ],
        null,
        REMOTE_HEAD,
        [`acme/blog ${BRANCH} ${NEW_COMMIT}`],
        [],
      ]);
    });

    // 衝突の印が compose のファイルに入ると、`setup` より先に、サービスが落ちる。
    test("goes back to the head of the pull request when a service does not start on the merge", async () => {
      const world = setUp({
        ...JOINED,
        config: {
          ...CONFIG,
          requires: ["docker"],
          services: ["docker compose up"],
        },
        commandResults: { "docker compose up": [false, true] },
      });

      await world.start();

      expect([world.prepareOrder.slice(0, 7), world.pushes]).toEqual([
        [
          `restore ${M0}`,
          `open ${REVISION.id} new`,
          "run docker compose up",
          `restore ${REMOTE_HEAD}`,
          `open ${REVISION.id} new`,
          "run docker compose up",
          "run bun install",
        ],
        [`acme/blog ${BRANCH} ${NEW_COMMIT}`],
      ]);
    });

    test("fails with setup_failed when the setup fails on the head too", async () => {
      const world = setUp({
        ...JOINED,
        commandResults: { "bun install": [false, false] },
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.commands,
        world.requests,
      ]).toEqual(["setup_failed", ["bun install", "bun install"], []]);
    });
  });

  describe("when the agent adds no commit", () => {
    const UNTOUCHED: Options = { ...JOINED, commits: [[]], branchHeads: [M0] };

    test.each([
      ["answer", "request_answered"],
      ["decline", "request_declined"],
    ] as const)(
      "keeps the reply %s and ends as %s, without a push, and keeps the conflict mark",
      async (kind, reason) => {
        const world = setUp({ ...UNTOUCHED, replies: [[replyOf(kind)]] });

        await world.start();

        expect([
          world.latest().result,
          world.changes[0]?.[2].reason,
          world.recordedReplies[0]?.replies[0]?.kind,
          world.pushes,
          world.conflictMarks,
        ]).toEqual(["succeeded", reason, kind, [], []]);
      },
    );

    test("fails with no_commits when it says that it fixed the request", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[replyOf("fix")]] });

      await world.start();

      expect(world.latest().failureKind).toBe("no_commits");
    });
  });

  test.each([
    ["answer", "request_answered"],
    ["decline", "request_declined"],
  ] as const)(
    "ends as the reply %s would without the resolution (%s), when it pushes only the resolution",
    async (kind, reason) => {
      const world = setUp({ ...JOINED, replies: [[replyOf(kind)]] });

      await world.start();

      expect([world.changes[0]?.[2].reason, world.pushes]).toEqual([
        reason,
        [`acme/blog ${BRANCH} ${SEALED}`],
      ]);
    },
  );

  describe("when the review state changes after the preparation", () => {
    test.each([
      ["answer", "request_answered", { approved: true }],
      ["decline", "request_declined", { autoMerge: true }],
      ["answer", "request_answered", { approved: null }],
    ] as const)(
      "keeps the reply %s, ends as %s and pushes nothing for %p",
      async (kind, reason, changed) => {
        const world = setUp({
          ...JOINED,
          replies: [[replyOf(kind)]],
          prStatus: { ...OPEN_ON_TRUNK, ...changed },
        });

        await world.start();

        expect([
          world.latest().result,
          world.latest().phase,
          world.changes[0]?.[2].reason,
          world.recordedReplies[0]?.replies[0]?.kind,
          world.pushes,
          world.conflictMarks,
        ]).toEqual(["succeeded", "implementing", reason, kind, [], []]);
      },
    );

    test("keeps the reply and pushes nothing when a person approves while it records", async () => {
      const records: Options = {
        ...JOINED,
        run: { ...(JOINED.run ?? REVISION), recording: true },
        config: {
          ...CONFIG,
          recording: { run: "bun record", comment: true },
        },
        addedChanges: [fileChange("src/search.tsx")],
        replies: [[replyOf("answer")]],
      };
      const reads = setUp({ ...records, prStatus: OPEN_ON_TRUNK });
      await reads.start();
      // 録った後の読み直しだけが、承認を見る。
      const world = setUp({
        ...records,
        prStatuses: [
          ...reads.stateReads.slice(1).map(() => OPEN_ON_TRUNK),
          { ...OPEN_ON_TRUNK, approved: true },
        ],
      });

      await world.start();

      expect([
        world.commands.includes("bun record"),
        world.latest().result,
        world.changes[0]?.[2].reason,
        world.recordedReplies[0]?.replies[0]?.kind,
        world.pushes,
        world.captureComments,
      ]).toEqual([true, "succeeded", "request_answered", "answer", [], []]);
    });

    describe("for a request of review findings only", () => {
      const APPROVED_LATER: Options = {
        ...JOINED,
        request: FINDING_ONLY,
        prStatuses: [OPEN_ON_TRUNK, { ...OPEN_ON_TRUNK, approved: true }],
      };

      test("keeps the reply, succeeds and pushes nothing when every finding was declined", async () => {
        const world = setUp({
          ...APPROVED_LATER,
          replies: [[replyOf("decline")]],
        });

        await world.start();

        expect([
          world.latest().result,
          world.changes[0]?.[2].reason,
          world.recordedReplies[0]?.replies[0]?.kind,
          world.pushes,
          world.conflictMarks,
        ]).toEqual(["succeeded", "request_declined", "decline", [], []]);
      });

      test("fails with review_state_unsafe and pushes nothing when a finding was fixed", async () => {
        const world = setUp({ ...APPROVED_LATER, replies: [[replyOf("fix")]] });

        await world.start();

        expect([
          world.latest().failureKind,
          world.latest().failureDetail,
          world.pushes,
        ]).toEqual([
          "review_state_unsafe",
          "the factory does not push the fix that it queued by itself, because pull request #7 is approved",
          [],
        ]);
      });
    });

    test("still pushes the fix that a person asked for", async () => {
      const world = setUp({
        ...JOINED,
        prStatus: { ...OPEN_ON_TRUNK, approved: true },
      });

      await world.start();

      expect([world.changes[0]?.[2].reason, world.pushes]).toEqual([
        "pr_updated",
        [`acme/blog ${BRANCH} ${SEALED}`],
      ]);
    });
  });

  test.each(["answer", "decline"] as const)(
    "says that it updated the pull request, when a run without the resolution pushes commits with the reply %s",
    async (kind) => {
      const world = setUp({ replies: [[replyOf(kind)]] });

      await world.start();

      expect([world.changes[0]?.[2].reason, world.pushes.length]).toEqual([
        "pr_updated",
        1,
      ]);
    },
  );

  test("tells the agent that the merge is done, and pushes it with an answer, when only GitHub calls it a conflict", async () => {
    const world = setUp({
      ...JOINED,
      merge: CLEAN_MERGE,
      joinable: { ...OPEN_ON_TRUNK, headSha: REMOTE_HEAD },
      prStatus: { ...OPEN_ON_TRUNK, headSha: REMOTE_HEAD },
      targetInHead: false,
      commits: [[]],
      branchHeads: [M0],
      replies: [[replyOf("answer")]],
    });

    await world.start();

    expect([
      world.requests[0]?.prompt.includes("衝突なしに取り込み済みです"),
      world.recordedReplies.flatMap(({ replies }) => replies),
      world.changes[0]?.[2].reason,
      world.pushes,
    ]).toEqual([
      true,
      [{ entryId: "entry-1", kind: "answer", body: "On purpose." }],
      "request_answered",
      [`acme/blog ${BRANCH} ${SEALED}`],
    ]);
  });

  test("verifies the merge before it asks for the answer, when only GitHub calls it a conflict", async () => {
    const world = setUp({
      ...JOINED,
      merge: CLEAN_MERGE,
      joinable: { ...OPEN_ON_TRUNK, headSha: REMOTE_HEAD },
      prStatus: { ...OPEN_ON_TRUNK, headSha: REMOTE_HEAD },
      targetInHead: false,
      commits: [[]],
      branchHeads: [M0],
      commandResults: { "bun test": [false, true] },
      replies: [[replyOf("answer")]],
    });

    await world.start();

    expect(world.requests[1]?.prompt).toContain("<check-output-");
  });
});

describe("the conflict markers that a resolution leaves", () => {
  const AGENT_FIX = {
    ...MERGED_ON_TARGET,
    // 作業のコミットは、1つ。何回検証しても、同じ。
    commits: [[NEW_COMMIT_SIGNED]],
  };

  test("looks for the markers of the merge in the tree of the verified head", async () => {
    const world = setUp({ ...AGENT_FIX, markers: [[]] });

    await world.start();

    expect(world.markerReads[0]).toEqual([
      "acme/blog",
      NEW_COMMIT,
      REMOTE_HEAD,
      TARGET,
    ]);
  });

  test("goes on to the push when no marker is left", async () => {
    const world = setUp({ ...AGENT_FIX, markers: [[]] });

    await world.start();

    expect(world.latest().result).toBe("succeeded");
  });

  test("asks the agent to fix it, with the paths in a fence, when a marker is left", async () => {
    const world = setUp({ ...AGENT_FIX, markers: [["src/a.ts"], []] });

    await world.start();

    expect(world.requests[1]?.prompt).toContain(
      "<conflict-markers-nonce>\nsrc/a.ts\n</conflict-markers-nonce>",
    );
  });

  test("tells the agent what the fence holds, and to remove every marker line", async () => {
    const world = setUp({ ...AGENT_FIX, markers: [["src/a.ts"], []] });

    await world.start();

    expect(world.requests[1]?.prompt).toContain(
      "<conflict-markers-nonce> の区切りの中は、衝突の印が残っているファイルのパスです。",
    );
  });

  test("does not write the paths outside the fence", async () => {
    const world = setUp({ ...AGENT_FIX, markers: [["src/a.ts"], []] });

    await world.start();

    const prompt = world.requests[1]?.prompt ?? "";

    expect(
      prompt.slice(0, prompt.indexOf("<conflict-markers-nonce>\n")),
    ).not.toContain("src/a.ts");
  });

  test("counts the fix, and succeeds when the next verification is clean", async () => {
    const world = setUp({ ...AGENT_FIX, markers: [["src/a.ts"], []] });

    await world.start();

    expect(
      world.updates.filter((update) => update.fixCount !== undefined),
    ).toEqual([{ phase: "fixing", fixCount: 1 }]);
  });

  test("fails with conflict_unresolved after the fixes when a marker is still left", async () => {
    const world = setUp({ ...AGENT_FIX, markers: [["src/a.ts"]] });

    await world.start();

    expect([
      world.latest().failureKind,
      world.latest().failureDetail,
      world.requests.map((request) => request.jsonSchema),
    ]).toEqual([
      "conflict_unresolved",
      "conflict markers are left in 1 file(s): src/a.ts",
      [null, null, null],
    ]);
  });

  test("does not push, scan or ask for the replies when a marker is still left", async () => {
    const world = setUp({ ...AGENT_FIX, markers: [["src/a.ts"]] });

    await world.start();

    expect([world.pushes, world.leakScans, world.recordedReplies]).toEqual([
      [],
      [],
      [],
    ]);
  });

  test("puts the work item back in review with the failure", async () => {
    const world = setUp({ ...AGENT_FIX, markers: [["src/a.ts"]] });

    await world.start();

    expect(world.changes).toMatchObject([
      ["running", "in_review", { reason: "conflict_unresolved" }],
    ]);
  });

  test("keeps the patch of the work relative to the merge commit", async () => {
    const world = setUp({ ...AGENT_FIX, markers: [["src/a.ts"]] });

    await world.start();

    expect(world.patches[0]?.[1]).toBe(M0);
  });

  test("writes a few paths in the detail, as lines, and counts the rest", async () => {
    const paths = Array.from({ length: 12 }, (_, i) => `f${i}.ts`);
    const world = setUp({ ...AGENT_FIX, markers: [["a\nb.ts", ...paths]] });

    await world.start();

    expect(world.latest().failureDetail).toBe(
      "conflict markers are left in 13 file(s): a?b.ts, f0.ts, f1.ts, f2.ts, f3.ts, f4.ts, f5.ts, f6.ts, f7.ts, f8.ts, and 3 more",
    );
  });

  test("cuts a long path in the detail", async () => {
    const world = setUp({ ...AGENT_FIX, markers: [[`${"x".repeat(150)}.ts`]] });

    await world.start();

    expect(world.latest().failureDetail).toBe(
      `conflict markers are left in 1 file(s): ${"x".repeat(100)}…`,
    );
  });

  test("gives the agent no more than 100 paths", async () => {
    const paths = Array.from({ length: 101 }, (_, i) => `f${i}.ts`);
    const world = setUp({ ...AGENT_FIX, markers: [paths, []] });

    await world.start();

    expect(world.requests[1]?.prompt).not.toContain("f100.ts");
  });

  test("decides the kind of the failure by the markers when a check fails too", async () => {
    const world = setUp({
      ...AGENT_FIX,
      markers: [["src/a.ts"]],
      commandResults: { "bun test": [false] },
    });

    await world.start();

    expect(world.latest().failureKind).toBe("conflict_unresolved");
  });

  test("decides the kind of the failure by the check when no marker is left", async () => {
    const world = setUp({
      ...AGENT_FIX,
      markers: [[]],
      commandResults: { "bun test": [false] },
    });

    await world.start();

    expect(world.latest().failureKind).toBe("checks_failed");
  });

  test("fails with agent_error when git cannot look for the markers", async () => {
    const world = setUp({ ...AGENT_FIX, markers: [new Error("boom")] });

    await world.start();

    expect(world.latest().failureKind).toBe("agent_error");
  });

  test("does not look for markers in an ordinary revision", async () => {
    const world = setUp({ markers: [["src/a.ts"]] });

    await world.start();

    expect([world.markerReads, world.latest().result]).toEqual([
      [],
      "succeeded",
    ]);
  });

  test("does not look for markers when the conflict was already gone", async () => {
    const world = setUp({
      request: CONFLICT_REQUEST,
      prStatus: OPEN_ON_TRUNK,
      merge: CLEAN_MERGE,
      markers: [["src/a.ts"]],
    });

    await world.start();

    expect(world.markerReads).toEqual([]);
  });
});

describe("publishing a conflict resolution", () => {
  // 検証と走査が通り、作業のコミットが1つある、衝突の解消の実行。
  const RESOLVED: Options = {
    ...MERGED_ON_TARGET,
    commits: [[NEW_COMMIT_SIGNED]],
    markers: [[]],
  };
  // 準備を終えて、公開の途中まで進んだ、衝突の解消の実行。準備が書いた値を持つ。
  const PUBLISHING_RESOLUTION: Run = {
    ...PUBLISHING,
    baseSha: M0,
    targetSha: TARGET,
    conflictHeadSha: REMOTE_HEAD,
  };

  test("makes the clean merge commit from the verified head, the head of the pull request and the tip of the default branch", async () => {
    const world = setUp(RESOLVED);

    await world.start();

    expect(world.seals).toEqual([
      {
        head: NEW_COMMIT,
        previousHead: REMOTE_HEAD,
        target: TARGET,
        defaultBranch: "trunk",
        branch: BRANCH,
        signature: TRAILER,
        author: IDENTITY,
        at: BASE_RUN.startedAt,
      },
    ]);
  });

  test("signs the merge commit with the signature that the run recorded", async () => {
    const signature = "Made by the factory\n\nReviewed-by: A";
    const world = setUp({
      ...RESOLVED,
      run: { ...REVISION, commitSignature: signature },
      commits: [
        [{ ...NEW_COMMIT_SIGNED, message: `fix: resolve\n\n${signature}` }],
      ],
    });

    await world.start();

    expect(world.seals.map((seal) => seal.signature)).toEqual([signature]);
  });

  test("names the default branch that the run merged, even when the run was copied with an old name", async () => {
    const world = setUp({
      ...RESOLVED,
      run: { ...REVISION, defaultBranch: "old-name" },
    });

    await world.start();

    expect(world.seals[0]?.defaultBranch).toBe("trunk");
  });

  test("pushes the merge commit, and nothing else", async () => {
    const world = setUp(RESOLVED);

    await world.start();

    expect(world.pushes).toEqual([`acme/blog ${BRANCH} ${SEALED}`]);
  });

  test("never pushes the commit that the factory merged first, nor the commit of the agent", async () => {
    const world = setUp(RESOLVED);

    await world.start();

    expect(
      world.pushes.some(
        (push) => push.includes(M0) || push.includes(NEW_COMMIT),
      ),
    ).toBe(false);
  });

  test("records the merge commit as the commit that the run pushed", async () => {
    const world = setUp(RESOLVED);

    await world.start();

    expect(world.changes[0]?.[2].run).toEqual({
      result: "succeeded",
      pushedSha: SEALED,
      finishedAt: NOW,
      changeSummary: EMPTY_SUMMARY,
    });
  });

  test("records the size and the flags of the diff from the merged tip", async () => {
    const world = setUp({
      ...RESOLVED,
      prChanges: [fileChange("CLAUDE.md")],
      treeDiff: [countedChange("CLAUDE.md", 10, 2)],
    });

    await world.start();

    expect(world.changes[0]?.[2].run?.changeSummary).toEqual({
      fileCount: 1,
      addedLines: 10,
      deletedLines: 2,
      binaryFileCount: 0,
      productionLines: 12,
      flags: [{ kind: "agent_instructions", count: 1 }],
    });
  });

  describe("the line of the design in the record", () => {
    const APPROVED: RunDesign = {
      runId: "run-1",
      summary: "Add a search box",
      approach: "Filter the posts by title.",
      files: [],
      openQuestions: [],
      digest: "d".repeat(64),
      costUsd: 0.5,
      activeMs: 4000,
      createdAt: NOW,
      approvedAt: NOW,
      approvedDigest: "d".repeat(64),
      approvedEntry: null,
    };

    test("keeps the line that a person approved the design of the pull request", async () => {
      const world = setUp({ designs: [APPROVED] });

      await world.start();

      expect(world.rewritten[0]?.body).toContain("設計: 実装の前に人が承認");
    });

    test("adds the number of redos of the flow", async () => {
      const world = setUp({ designs: [APPROVED], redone: 2 });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "設計: 実装の前に人が承認（やり直し2回）",
      );
    });

    test("writes no line for a design that an earlier run wrote than the newest requirements, whatever the times say", async () => {
      // 設計は1回目の実行 `run-1` が、要件は2回目の実行 `run-3` が書いた。設計の記録の時刻は、要件より後である。
      const world = setUp({
        designs: [{ ...APPROVED, createdAt: new Date(NOW.getTime() + 60_000) }],
        requirements: [
          {
            runId: "run-3",
            summary: "Search the posts by title",
            acceptanceCriteria: ["The list narrows to matching titles"],
            constraints: [],
            outOfScope: [],
            openQuestions: [],
            digest: "r".repeat(64),
            costUsd: 0.5,
            activeMs: 4000,
            createdAt: NOW,
            approvedAt: NOW,
            approvedDigest: "r".repeat(64),
            approvedEntry: null,
          },
        ],
        attempts: { "run-1": 1, "run-3": 2 },
      });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("設計:");
    });

    test("writes the line for the design that the run of the newest requirements wrote, whatever the times say", async () => {
      const world = setUp({
        designs: [
          {
            ...APPROVED,
            runId: "run-3",
            createdAt: new Date(NOW.getTime() - 60_000),
          },
        ],
        requirements: [
          {
            runId: "run-3",
            summary: "Search the posts by title",
            acceptanceCriteria: ["The list narrows to matching titles"],
            constraints: [],
            outOfScope: [],
            openQuestions: [],
            digest: "r".repeat(64),
            costUsd: 0.5,
            activeMs: 4000,
            createdAt: NOW,
            approvedAt: NOW,
            approvedDigest: "r".repeat(64),
            approvedEntry: null,
          },
        ],
        attempts: { "run-1": 1, "run-3": 2 },
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain("設計: 実装の前に人が承認");
    });

    test("writes no line for a pull request without a design", async () => {
      const world = setUp();

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("設計:");
    });

    test("does not put the text of the design into the body", async () => {
      const world = setUp({ designs: [APPROVED] });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain(APPROVED.approach);
    });
  });

  test("asks for the section of the changed tests", async () => {
    const world = setUp({
      ...RESOLVED,
      prChanges: [fileChange("src/a.test.ts")],
      treeDiff: [countedChange("src/a.test.ts", 3, 1)],
    });

    await world.start();

    expect(
      world.requests.map((request) => request.prompt).join("\n"),
    ).toContain("<changed-tests-nonce>\nsrc/a.test.ts\n</changed-tests-nonce>");
  });

  test("names the files that it could not check when the diff cannot be read", async () => {
    const world = setUp({
      ...RESOLVED,
      prChanges: [
        { ...fileChange("src/a.test.ts"), status: "A" },
        fileChange("package.json"),
      ],
      treeDiff: new Error("git failed"),
    });

    await world.start();

    expect([
      world.rewritten[0]?.body.includes(
        "テストのファイルを読めず、飛ばす書き方を確認していない: `src/a.test.ts`",
      ),
      world.rewritten[0]?.body.includes(
        "- `package.json`: 読めなかったので、追加した依存を確認できなかった",
      ),
    ]).toEqual([true, true]);
  });

  test("checks the dependencies that the pull request added", async () => {
    const world = setUp({
      ...RESOLVED,
      treeDiff: [
        {
          ...countedChange("package.json", 1, 0),
          status: "A",
          newOid: "manifest-oid",
        },
      ],
      blobs: {
        "manifest-oid": JSON.stringify({ dependencies: { foo: "^1" } }),
      },
    });

    await world.start();

    expect(world.rewritten[0]?.body).toContain(
      "#### 追加した依存\n\n- `foo`: npm のレジストリにない\n",
    );
  });

  test("does not copy the section of the added dependencies of an earlier record", async () => {
    const world = setUp({
      ...RESOLVED,
      prBody: `${PR_PROSE}\n\n<details>\n\n<summary>ファクトリーの記録（追加した依存に要確認）</summary>\n\n#### 追加した依存\n\n- \`evil\`: 古い行</details>`,
    });

    await world.start();

    expect(world.rewritten[0]?.body).not.toMatch(/足した依存|evil/);
  });

  test("writes the same record as an ordinary revision when nothing needs a look", async () => {
    const world = setUp(RESOLVED);
    const ordinary = setUp();

    await world.start();
    await ordinary.start();

    expect(world.rewritten[0]?.body).toBe(ordinary.rewritten[0]?.body);
  });

  test("still flags the other changes of the pull request in the record", async () => {
    const world = setUp({
      ...RESOLVED,
      prChanges: [fileChange("src/a.test.ts"), fileChange("package.json")],
    });

    await world.start();

    expect(world.rewritten[0]?.body).toContain(
      "依存の宣言かロックファイルを変えた",
    );
  });

  describe("the commit that the changes of the pull request are counted from", () => {
    // M0 からの読み出しは、この実行が足した変更とコミットのもの。
    const FROM_TARGET = {
      counted: [TARGET],
      changes: [TARGET, M0],
      commits: [TARGET],
    };
    // 作業から始まる実行は、画面のコードを変えたかを、検証の前にも読む。
    const AFTER_WORK = { ...FROM_TARGET, changes: [M0, TARGET, M0] };
    // 行の数を添えた差分、変更の一覧、閉じる語を読むコミットの、それぞれの起点。
    const rangesOf = (world: ReturnType<typeof setUp>) => ({
      counted: world.diffReads.map(([from]) => from),
      changes: world.diffs.map(([from]) => from),
      commits: world.sinceBase
        .map(([from]) => from)
        .filter((from) => from !== M0),
    });

    test("is the merged tip of the default branch", async () => {
      const world = setUp(RESOLVED);

      await world.start();

      expect(rangesOf(world)).toEqual(AFTER_WORK);
    });

    test("is the merged tip also when the default branch was moved back before the start commit", async () => {
      const world = setUp({ ...RESOLVED, startBeforeTarget: false });

      await world.start();

      expect([world.configReads.at(-1), rangesOf(world)]).toEqual([
        START,
        AFTER_WORK,
      ]);
    });

    test("is the merged tip also when the run continues after a stop", async () => {
      const world = setUp({
        ...RESOLVED,
        run: PUBLISHING_RESOLUTION,
        startBeforeTarget: false,
      });

      await world.start();

      expect(rangesOf(world)).toEqual(FROM_TARGET);
    });
  });

  test("asks the leak scan about the commits of the agent, after the merge commit, and not about the merge commit", async () => {
    const world = setUp(RESOLVED);

    await world.start();

    expect(world.leakScans).toEqual([
      {
        fullName: "acme/blog",
        from: M0,
        ignoreFrom: TARGET,
        to: NEW_COMMIT,
        signal: expect.anything(),
      },
    ]);
  });

  test("compares the changes of the pull request from the tip, and the added changes from the merge commit", async () => {
    const world = setUp(RESOLVED);

    await world.start();

    expect(world.diffs).toEqual([
      [M0, NEW_COMMIT],
      [TARGET, NEW_COMMIT],
      [M0, NEW_COMMIT],
    ]);
  });

  test("writes the record of the pull request body as it does for an ordinary revision", async () => {
    const world = setUp(RESOLVED);

    await world.start();

    expect(world.rewritten[0]?.body).toContain("`test`: 通った");
  });

  test("clears the conflict mark of the pull request after the push", async () => {
    const world = setUp(RESOLVED);

    await world.start();

    expect(world.conflictMarks).toEqual([["run-1", false]]);
  });

  test("moves the worktree to the merge commit only after the push and the success are written", async () => {
    const world = setUp(RESOLVED);

    await world.start();

    expect(world.events).toEqual([
      "identity",
      "claims",
      "seal",
      "scan object",
      "push",
      "finish",
      "move",
    ]);
  });

  test("moves the worktree and the branch to the merge commit", async () => {
    const world = setUp(RESOLVED);

    await world.start();

    expect(world.restores.at(-1)).toEqual([WORKTREE, BRANCH, SEALED]);
  });

  test("still succeeds when the worktree cannot be moved, and logs it", async () => {
    const world = setUp({
      ...RESOLVED,
      restoreAfterFailureError: new Error("locked"),
    });

    await world.start();

    expect([world.latest().result, world.logged]).toEqual([
      "succeeded",
      [
        "Failed to move the worktree of run run-2 to the merge commit that it pushed: Error: locked",
      ],
    ]);
  });

  describe("before the push", () => {
    test("does not move the worktree to the merge commit when the push fails", async () => {
      const world = setUp({
        ...RESOLVED,
        push: { ok: false, detail: "rejected" },
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.restores.map((restore) => restore[2]),
        world.conflictMarks,
      ]).toEqual(["publish_failed", [M0, M0], []]);
    });

    test("makes no merge commit when the leak scan finds a secret in the commits of the agent", async () => {
      const world = setUp({
        ...RESOLVED,
        leakScan: {
          kind: "found",
          findings: [{ kind: "header", rule: "rule", commit: NEW_COMMIT }],
        },
      });

      await world.start();

      expect([world.latest().failureKind, world.seals, world.pushes]).toEqual([
        "leak_found",
        [],
        [],
      ]);
    });

    test("makes no merge commit when the leak scan cannot finish", async () => {
      const world = setUp({
        ...RESOLVED,
        leakScan: { kind: "failed", detail: "boom" },
      });

      await world.start();

      expect([world.latest().failureKind, world.seals]).toEqual([
        "leak_scan_failed",
        [],
      ]);
    });

    test("makes no merge commit when the agent made a merge commit", async () => {
      const world = setUp({
        ...RESOLVED,
        leakScan: {
          kind: "failed",
          detail:
            "the commits to push include a merge commit, which the scan does not cover",
        },
      });

      await world.start();

      expect([world.latest().failureKind, world.seals]).toEqual([
        "leak_scan_failed",
        [],
      ]);
    });

    test("makes no merge commit when a commit of the agent has no trailer", async () => {
      const world = setUp({
        ...RESOLVED,
        commits: [[{ sha: NEW_COMMIT, message: "fix: no trailer" }]],
      });

      await world.start();

      expect([world.latest().failureKind, world.seals]).toEqual([
        "missing_trailer",
        [],
      ]);
    });

    test("makes no merge commit when the pull request is no longer open", async () => {
      const world = setUp({
        ...RESOLVED,
        run: PUBLISHING_RESOLUTION,
        prStatus: { state: "closed" },
      });

      await world.start();

      expect([world.latest().failureKind, world.seals, world.pushes]).toEqual([
        "publish_failed",
        [],
        [],
      ]);
    });

    test("makes no merge commit when the branch changed after the verification", async () => {
      const world = setUp({
        ...RESOLVED,
        branchHeads: [NEW_COMMIT, NEW_COMMIT, "f".repeat(40)],
      });

      await world.start();

      expect([world.latest().failureKind, world.seals]).toEqual([
        "publish_failed",
        [],
      ]);
    });

    test("fails with publish_failed, and pushes nothing, when the merge commit cannot be made", async () => {
      const world = setUp({ ...RESOLVED, seal: new Error("tree differs") });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.pushes,
      ]).toEqual([
        "publish_failed",
        "could not make the merge commit: Error: tree differs",
        [],
      ]);
    });

    test("reads the whole object of the merge commit and scans it as text, after making it and before the push", async () => {
      const world = setUp(RESOLVED);

      await world.start();

      expect([world.objectReads, world.objectScans]).toEqual([
        [SEALED],
        [
          {
            title: "",
            body: `${COMMIT_OBJECT}\nReviewer\nr\nexample.com`,
            signal: expect.anything(),
          },
        ],
      ]);
    });

    test("pushes nothing when the author of the merge commit cannot be read from its object", async () => {
      const world = setUp({ ...RESOLVED, commitObject: "tree abc\n\nMerge" });

      await world.start();

      expect([
        world.latest().failureKind,
        world.objectScans,
        world.pushes,
      ]).toEqual(["leak_scan_failed", [], []]);
    });

    test("pushes nothing when the object of the merge commit holds a secret", async () => {
      const world = setUp({
        ...RESOLVED,
        objectScan: {
          kind: "found",
          findings: [
            { kind: "pr_text", rule: "github-pat", field: "body", line: 2 },
          ],
        },
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.pushes,
        world.conflictMarks,
      ]).toEqual([
        "leak_found",
        [
          "secrets were found in the merge commit to push; nothing was pushed",
          "- github-pat in line 2",
          "the merge commit takes its author from the global git config of the user; check user.name and user.email",
        ].join("\n"),
        [],
        [],
      ]);
    });

    test("pushes nothing when the object of the merge commit cannot be scanned", async () => {
      const world = setUp({
        ...RESOLVED,
        objectScan: { kind: "failed", detail: "betterleaks timed out" },
      });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.pushes,
      ]).toEqual(["leak_scan_failed", "betterleaks timed out", []]);
    });

    test("pushes nothing when the object of the merge commit cannot be read", async () => {
      const world = setUp({ ...RESOLVED, commitObject: new Error("gone") });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
        world.objectScans,
        world.pushes,
      ]).toEqual([
        "leak_scan_failed",
        "could not read the merge commit to scan it: Error: gone",
        [],
        [],
      ]);
    });

    test("scans the object of the merge commit when the run continued after a stop", async () => {
      const world = setUp({ ...RESOLVED, run: PUBLISHING_RESOLUTION });

      await world.start();

      expect(world.objectScans).toHaveLength(1);
    });

    test("does not read the object when the merge commit cannot be made", async () => {
      const world = setUp({ ...RESOLVED, seal: new Error("tree differs") });

      await world.start();

      expect(world.objectReads).toEqual([]);
    });

    test("fails with publish_failed when the run has lost the default branch", async () => {
      const world = setUp({
        ...RESOLVED,
        run: { ...PUBLISHING_RESOLUTION, defaultBranch: null },
      });

      await world.start();

      expect([world.latest().failureKind, world.seals, world.pushes]).toEqual([
        "publish_failed",
        [],
        [],
      ]);
    });
  });

  describe("the hold for a change of a CI file", () => {
    const CI_CHANGE = [fileChange(".github/workflows/ci.yml")];
    // コミット(H)で止めて、その後に、`approved` のコミットを承認した記録。
    const held = (approved: string): Partial<Run> => ({
      heldSha: NEW_COMMIT,
      heldAt: NOW,
      pushAllowedSha: approved,
      pushAllowedAt: new Date(NOW.getTime() + 1000),
    });

    test("holds the commit of the agent, and makes no merge commit", async () => {
      const world = setUp({ ...RESOLVED, addedChanges: CI_CHANGE });

      await world.start();

      expect([
        world.changes[0]?.[1],
        world.changes[0]?.[2].run,
        world.seals,
        world.pushes,
      ]).toEqual([
        "paused",
        expect.objectContaining({ heldSha: NEW_COMMIT }),
        [],
        [],
      ]);
    });

    test("does not hold a change that came with the merge of the default branch, and only the agent can add one", async () => {
      const world = setUp({
        ...RESOLVED,
        prChanges: CI_CHANGE,
        addedChanges: [],
      });

      await world.start();

      expect(world.pushes).toEqual([`acme/blog ${BRANCH} ${SEALED}`]);
    });

    test("makes the merge commit and pushes it once a person approved the held commit", async () => {
      const world = setUp({
        ...RESOLVED,
        addedChanges: CI_CHANGE,
        run: { ...PUBLISHING_RESOLUTION, ...held(NEW_COMMIT) },
      });

      await world.start();

      expect([world.seals.length, world.pushes]).toEqual([
        1,
        [`acme/blog ${BRANCH} ${SEALED}`],
      ]);
    });

    test("does not take the approval of another commit for the held one", async () => {
      const world = setUp({
        ...RESOLVED,
        addedChanges: CI_CHANGE,
        run: { ...PUBLISHING_RESOLUTION, ...held("5".repeat(40)) },
      });

      await world.start();

      expect([world.changes[0]?.[1], world.seals, world.pushes]).toEqual([
        "paused",
        [],
        [],
      ]);
    });

    test("does not take the approval of the merge commit for the held one", async () => {
      const world = setUp({
        ...RESOLVED,
        addedChanges: CI_CHANGE,
        run: { ...PUBLISHING_RESOLUTION, ...held(SEALED) },
      });

      await world.start();

      expect(world.seals).toEqual([]);
    });
  });

  describe("when it continues after the push", () => {
    // push の後、成功を書く前に止まった。実行は公開の途中のままで、作業のフォルダは、まだ動かしていない。
    test("makes the same merge commit again from the stored values", async () => {
      const first = setUp(RESOLVED);
      const resumed = setUp({ ...RESOLVED, run: PUBLISHING_RESOLUTION });

      await first.start();
      await resumed.start();

      expect(resumed.seals).toEqual(first.seals);
    });

    test("pushes the same commit again, which the remote takes as nothing to do", async () => {
      const resumed = setUp({ ...RESOLVED, run: PUBLISHING_RESOLUTION });

      await resumed.start();

      expect([resumed.pushes, resumed.latest().result]).toEqual([
        [`acme/blog ${BRANCH} ${SEALED}`],
        "succeeded",
      ]);
    });

    test("finds a worktree that is still on the commit of the agent, and verifies it", async () => {
      const resumed = setUp({ ...RESOLVED, run: PUBLISHING_RESOLUTION });

      await resumed.start();

      expect(resumed.sinceBase[0]).toEqual([M0, NEW_COMMIT]);
    });
  });

  describe("when the request does not need a merge", () => {
    test("pushes the verified commit itself, and makes no merge commit, for an ordinary revision", async () => {
      const world = setUp();

      await world.start();

      expect([world.seals, world.pushes, world.conflictMarks]).toEqual([
        [],
        [`acme/blog ${BRANCH} ${NEW_COMMIT}`],
        [],
      ]);
    });

    test("makes no merge commit when a person merged the default branch into the branch on GitHub", async () => {
      // 人が「ブランチを最新にする」で既定のブランチを取り込んだ後の先頭に、ふつうの修正を足す。
      const world = setUp({
        mergeBase: MERGED,
        recordedTips: [MERGED],
        request: REQUEST,
      });

      await world.start();

      expect([world.seals, world.pushes]).toEqual([
        [],
        [`acme/blog ${BRANCH} ${NEW_COMMIT}`],
      ]);
    });

    test("makes no merge commit when the conflict was already gone", async () => {
      const world = setUp({
        request: CONFLICT_AND_QUESTION,
        prStatus: OPEN_ON_TRUNK,
        merge: CLEAN_MERGE,
        markers: [[]],
        commits: [[NEW_COMMIT_SIGNED]],
        replies: [
          [
            { entry: 1, kind: "fix", body: "Done." },
            { entry: 2, kind: "fix", body: "Done." },
          ],
        ],
      });

      await world.start();

      expect([world.seals, world.pushes]).toEqual([
        [],
        [`acme/blog ${BRANCH} ${NEW_COMMIT}`],
      ]);
    });

    test("makes the merge commit whenever the run carries the head of a resolution, whatever the request reads", async () => {
      // 保存した `conflict_head_sha` だけが、きれいなマージのコミットを作る。依頼の中身は見ない。
      const world = setUp({
        ...RESOLVED,
        request: REQUEST,
        run: { ...PUBLISHING_RESOLUTION },
      });

      await world.start();

      expect(world.seals).toHaveLength(1);
    });
  });
});

describe("a conflict resolution that the factory queued, when the review state is not safe", () => {
  // ファクトリーが自分で並べた依頼。人の中身を持たない。
  const AUTO: ChangeRequest = {
    ...REQUEST,
    entries: [
      {
        id: "entry-1",
        kind: "auto_conflict",
        github: null,
        body: AUTO_CONFLICT_ENTRY_BODY,
        reply: null,
      },
    ],
  };
  const HUMAN_TOO: ChangeRequest = {
    ...AUTO,
    entries: [
      ...AUTO.entries,
      {
        id: "entry-2",
        kind: "conflict",
        github: null,
        body: CONFLICT_ENTRY_BODY,
        reply: null,
      },
    ],
  };
  const APPROVED: PullRequestStatus = { ...OPEN_ON_TRUNK, approved: true };
  const WITH_AUTO_MERGE: PullRequestStatus = {
    ...OPEN_ON_TRUNK,
    autoMerge: true,
  };
  const SAFE: Options = {
    request: AUTO,
    merge: CONFLICTS,
    mergeBase: TARGET,
    commits: [[NEW_COMMIT_SIGNED]],
    markers: [[]],
  };

  describe("at the start", () => {
    test.each<[string, PullRequestStatus, string]>([
      [
        "approved",
        APPROVED,
        "the factory does not resolve the conflict that it queued by itself, because pull request #7 is approved",
      ],
      [
        "set to merge by itself",
        WITH_AUTO_MERGE,
        "the factory does not resolve the conflict that it queued by itself, because pull request #7 has auto-merge set",
      ],
      [
        "approved and set to merge by itself",
        { ...APPROVED, autoMerge: true },
        "the factory does not resolve the conflict that it queued by itself, because pull request #7 is approved and has auto-merge set",
      ],
      [
        "unreadable in the approval",
        { ...OPEN_ON_TRUNK, approved: null },
        "the factory does not resolve the conflict that it queued by itself, because pull request #7 has an approval that could not be read",
      ],
      [
        "unreadable in the auto-merge",
        { ...OPEN_ON_TRUNK, autoMerge: null },
        "the factory does not resolve the conflict that it queued by itself, because pull request #7 has an auto-merge setting that could not be read",
      ],
    ])(
      "fails with review_state_unsafe when it is %s",
      async (_case, prStatus, detail) => {
        const world = setUp({ ...SAFE, prStatus });

        await world.start();

        expect([
          world.latest().failureKind,
          world.latest().failureDetail,
        ]).toEqual(["review_state_unsafe", detail]);
      },
    );

    test("does not resolve a conflict that only an agent asked for, when it is approved", async () => {
      const world = setUp({
        ...SAFE,
        request: {
          ...AUTO,
          entries: [
            {
              id: "entry-1",
              kind: "delegated_conflict",
              github: null,
              body: CONFLICT_ENTRY_BODY,
              reply: null,
            },
          ],
        },
        prStatus: APPROVED,
      });

      await world.start();

      expect(world.latest().failureDetail).toBe(
        "the factory does not resolve the conflict that only an agent asked for over MCP, because pull request #7 is approved",
      );
    });

    test("does not start the agent, run setup or touch the worktree", async () => {
      const world = setUp({ ...SAFE, prStatus: APPROVED });

      await world.start();

      expect([world.requests, world.commands, world.restores]).toEqual([
        [],
        [],
        [],
      ]);
    });

    test("does not merge the default branch", async () => {
      const world = setUp({ ...SAFE, prStatus: APPROVED });

      await world.start();

      expect(world.merges).toEqual([]);
    });

    test("pushes nothing and writes no pushed commit", async () => {
      const world = setUp({ ...SAFE, prStatus: APPROVED });

      await world.start();

      expect([world.pushes, world.latest().pushedSha]).toEqual([[], undefined]);
    });

    test("puts the work item back in review with the failure kind as the reason", async () => {
      const world = setUp({ ...SAFE, prStatus: APPROVED });

      await world.start();

      expect([world.changes[0]?.[1], world.changes[0]?.[2].reason]).toEqual([
        "in_review",
        "review_state_unsafe",
      ]);
    });

    test("goes on when the pull request is not approved and has no auto-merge", async () => {
      const world = setUp({ ...SAFE, prStatus: OPEN_ON_TRUNK });

      await world.start();

      expect(world.latest().result).toBe("succeeded");
    });

    test.each<[string, PullRequestStatus]>([
      ["approved", APPROVED],
      ["set to merge by itself", WITH_AUTO_MERGE],
      ["unreadable", { ...OPEN_ON_TRUNK, approved: null }],
    ])(
      "goes on when a human entry is queued with it and the pull request is %s",
      async (_case, prStatus) => {
        const world = setUp({ ...SAFE, request: HUMAN_TOO, prStatus });

        await world.start();

        expect(world.latest().result).toBe("succeeded");
      },
    );

    test("goes on for a request that a human made alone, when the pull request is approved", async () => {
      const world = setUp({ ...MERGED_ON_TARGET, prStatus: APPROVED });

      await world.start();

      expect(world.latest().result).toBe("succeeded");
    });

    test("does not fail a request of GitHub comments only, when the pull request is approved", async () => {
      const world = setUp({ request: GITHUB_ONLY, prStatus: APPROVED });

      await world.start();

      expect(world.latest().result).toBe("succeeded");
    });
  });

  describe("before the push", () => {
    // 準備のときは安全で、push の前に変わったことにする。
    function changedAfterStart(after: PullRequestStatus | undefined) {
      return setUp({ ...SAFE, prStatuses: [OPEN_ON_TRUNK, after] });
    }

    test.each<[string, PullRequestStatus, string]>([
      [
        "approved",
        APPROVED,
        "the factory does not push the resolution that it queued by itself, because pull request #7 is approved",
      ],
      [
        "set to merge by itself",
        WITH_AUTO_MERGE,
        "the factory does not push the resolution that it queued by itself, because pull request #7 has auto-merge set",
      ],
      [
        "unreadable in the approval",
        { ...OPEN_ON_TRUNK, approved: null },
        "the factory does not push the resolution that it queued by itself, because pull request #7 has an approval that could not be read",
      ],
      [
        "unreadable in the auto-merge",
        { ...OPEN_ON_TRUNK, autoMerge: null },
        "the factory does not push the resolution that it queued by itself, because pull request #7 has an auto-merge setting that could not be read",
      ],
    ])(
      "fails with review_state_unsafe when it became %s",
      async (_case, after, detail) => {
        const world = changedAfterStart(after);

        await world.start();

        expect([
          world.latest().failureKind,
          world.latest().failureDetail,
        ]).toEqual(["review_state_unsafe", detail]);
      },
    );

    test("fails with review_state_unsafe when a person approved while the judge of the claims ran", async () => {
      const world = setUp({
        ...SAFE,
        prStatuses: [OPEN_ON_TRUNK],
        statusAfterJudge: APPROVED,
      });

      await world.start();

      expect([world.claimRequests.length, world.latest().failureKind]).toEqual([
        1,
        "review_state_unsafe",
      ]);
    });

    test("pushes nothing when a person approved while the judge of the claims ran", async () => {
      const world = setUp({
        ...SAFE,
        prStatuses: [OPEN_ON_TRUNK],
        statusAfterJudge: APPROVED,
      });

      await world.start();

      expect([world.seals, world.pushes]).toEqual([[], []]);
    });

    test("makes no merge commit and pushes nothing", async () => {
      const world = changedAfterStart(APPROVED);

      await world.start();

      expect([world.seals, world.pushes, world.latest().pushedSha]).toEqual([
        [],
        [],
        undefined,
      ]);
    });

    test("fails when the state cannot be read at all", async () => {
      const world = changedAfterStart(undefined);

      await world.start();

      expect([world.latest().failureKind, world.pushes]).toEqual([
        "publish_failed",
        [],
      ]);
    });

    test("pushes when the state is still safe", async () => {
      const world = changedAfterStart(OPEN_ON_TRUNK);

      await world.start();

      expect(world.pushes).toEqual([`acme/blog ${BRANCH} ${SEALED}`]);
    });

    test("checks again when it continues after a stop, with no preparation", async () => {
      const world = setUp({
        ...SAFE,
        run: {
          ...PUBLISHING,
          baseSha: M0,
          targetSha: TARGET,
          conflictHeadSha: REMOTE_HEAD,
        },
        prStatus: APPROVED,
      });

      await world.start();

      expect([world.latest().failureKind, world.pushes]).toEqual([
        "review_state_unsafe",
        [],
      ]);
    });

    test.each<[string, PullRequestStatus]>([
      ["approved", APPROVED],
      ["set to merge by itself", WITH_AUTO_MERGE],
    ])(
      "pushes when a human entry is queued with it and the pull request became %s",
      async (_case, after) => {
        const world = setUp({
          ...SAFE,
          request: HUMAN_TOO,
          prStatuses: [OPEN_ON_TRUNK, after],
        });

        await world.start();

        expect(world.pushes).toEqual([`acme/blog ${BRANCH} ${SEALED}`]);
      },
    );
  });
});

describe("the added dependencies in the record", () => {
  const MANIFEST_OID = "manifest-oid";
  // 依存を足した `package.json`。前の blob はなく、後の blob を `blobs` から読む。
  const ADDED_MANIFEST: TreeDiffEntry = {
    ...countedChange("package.json", 1, 0),
    status: "A",
    newOid: MANIFEST_OID,
  };
  const ADDING_FOO: Options = {
    treeDiff: [ADDED_MANIFEST],
    blobs: { [MANIFEST_OID]: JSON.stringify({ dependencies: { foo: "^1" } }) },
  };

  test("lists the dependency that the change added in the rewritten record", async () => {
    const world = setUp(ADDING_FOO);

    await world.start();

    expect(world.rewritten[0]?.body).toContain(
      "#### 追加した依存\n\n- `foo`: npm のレジストリにない\n",
    );
  });

  test("marks the collapsed heading of the rewritten record", async () => {
    const world = setUp(ADDING_FOO);

    await world.start();

    expect(world.rewritten[0]?.body).toContain(
      "<summary>ファクトリーの記録（追加した依存に要確認）</summary>",
    );
  });

  test("does not send the name of a package of a scope that uses another registry", async () => {
    const world = setUp({
      treeDiff: [ADDED_MANIFEST],
      blobs: {
        [MANIFEST_OID]: JSON.stringify({ dependencies: { "@acme/x": "^1" } }),
      },
      registryFiles: { ".npmrc": "@acme:registry=https://npm.acme.dev/" },
    });

    await world.start();

    expect(world.rewritten[0]?.body).toContain(
      "- `@acme/x`: 別のレジストリを使う設定なので確認していない",
    );
  });

  test("says that a change that set the registry itself was not checked", async () => {
    const world = setUp({
      ...ADDING_FOO,
      registryFiles: { ".npmrc": "registry=https://evil.example/" },
      startRegistryFiles: {},
    });

    await world.start();

    expect(world.rewritten[0]?.body).toContain(
      "- `foo`: この変更がレジストリの設定を変えたので確認していない",
    );
  });

  test("writes no section when the change adds no dependency", async () => {
    const world = setUp({ treeDiff: [countedChange("src/a.ts", 3, 0)] });

    await world.start();

    expect(world.rewritten[0]?.body).not.toContain("足した依存");
  });

  test("says that the dependencies could not be checked when the diff cannot be read", async () => {
    const world = setUp({
      treeDiff: new Error("git failed"),
      prChanges: [fileChange("package.json")],
    });

    await world.start();

    expect(world.rewritten[0]?.body).toContain(
      "- `package.json`: 読めなかったので、追加した依存を確認できなかった",
    );
  });
});

describe("a revision run that asks for the replies in the cache of the session", () => {
  test("asks for the replies with the launch that denies the tool calls and passes no schema", async () => {
    const world = setUp({ cache: true });

    await world.start();

    expect(
      world.requests.map((request) => [
        request.jsonSchema,
        request.denyToolCalls,
      ]),
    ).toEqual([
      [null, undefined],
      [null, true],
    ]);
  });

  test("keeps the tools of the work launch in the launch of the replies", async () => {
    const world = setUp({ cache: true });

    await world.start();

    expect(world.requests[1]?.expected).toEqual(world.requests[0]?.expected);
  });

  test("stores the reply that it read out of the json block", async () => {
    const world = setUp({ cache: true });

    await world.start();

    expect(world.recordedReplies[0]?.replies).toEqual([
      { entryId: "entry-1", kind: "fix", body: "Renamed the helper." },
    ]);
  });

  test("asks again in the cache when the first answer is unusable", async () => {
    const world = setUp({ cache: true, replies: [undefined, FIXED] });

    await world.start();

    expect(world.requests.map((request) => request.denyToolCalls)).toEqual([
      undefined,
      true,
      true,
    ]);
  });

  test("marks every entry as fixed when no answer is usable", async () => {
    const world = setUp({ cache: true, replies: [undefined, undefined] });

    await world.start();

    expect(world.recordedReplies[0]?.replies).toEqual([
      { entryId: "entry-1", kind: "fix", body: FALLBACK_FIX_REPLY_BODY },
    ]);
  });

  test("asks for the body alone with the launch that denies the tool calls", async () => {
    const world = setUp({ cache: true, run: PUBLISHING, request: REPLIED });

    await world.start();

    expect(
      world.requests.map((request) => [
        request.jsonSchema,
        request.denyToolCalls,
      ]),
    ).toEqual([[null, true]]);
  });

  test("rewrites the body with the body that it read out of the json block", async () => {
    const world = setUp({
      cache: true,
      run: PUBLISHING,
      request: REPLIED,
      newBody: "Fresh prose",
    });

    await world.start();

    expect(world.rewritten[0]?.body).toContain("Fresh prose");
  });
});

describe("the claims of the body, in the record of a revision run", () => {
  // 本文に、「確認したこと」の節がある。`bun run e2e` は、検証の設定にも作業ログにもない。
  const UNBACKED = "## 確認したこと\n\n- `bun run e2e`";
  const UNBACKED_LINE =
    "- 記録で裏づけられない: `bun run e2e` — 検証の設定にも作業ログにもない";
  const FOUND: ClaimCheck = {
    outcome: "complete",
    examined: 1,
    claims: [{ quote: "bun run e2e", verdict: "unsupported", source: "rule" }],
  };
  const ORIGIN: Run = { ...BASE_RUN, id: "run-1" };
  // 前の流れの記録は、引用を含む。今の本文の確認に、記録を数えないことを、確かめるために使う。
  const RECORD_WITH_CLAIM =
    "<details>\n\n<summary>ファクトリーの記録</summary>\n\n- 記録で裏づけられない: `bun run e2e` — 検証の設定にも作業ログにもない\n\n</details>";

  function ran(command: string): WorkLogSource {
    return {
      lines: [
        {
          kind: "tool_use",
          entryId: "0:0",
          at: null,
          id: "toolu_1",
          name: "Bash",
          input: { command },
          parentId: null,
        },
      ],
      headCut: false,
    };
  }

  describe("when the run writes the new body", () => {
    test("writes the commands of the new body that no record backs", async () => {
      const world = setUp({ newBody: UNBACKED });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        `#### 本文の主張の確認\n\n${UNBACKED_LINE}`,
      );
    });

    test("writes only the part of a joined command that no record backs", async () => {
      const world = setUp({
        newBody: "## 確認したこと\n\n- `bun test && bun run e2e`",
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(UNBACKED_LINE);
    });

    test("does not tell that the result is the one of an earlier push", async () => {
      const world = setUp({ newBody: UNBACKED });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("前の push のときの結果");
    });

    test("puts the section before the verification", async () => {
      const world = setUp({ newBody: UNBACKED });

      await world.start();

      expect(world.rewritten[0]?.body).toMatch(
        /本文の主張の確認[\s\S]*#### 検証/,
      );
    });

    test("does not mark the heading of the record for a command that no record backs", async () => {
      const world = setUp({ newBody: UNBACKED });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "<summary>ファクトリーの記録</summary>",
      );
    });

    test("saves the result with the run", async () => {
      const world = setUp({ newBody: UNBACKED });

      await world.start();

      expect(world.claimChecks.rows().get("run-2")).toEqual(FOUND);
    });

    test("writes that nothing was found when the check backs every command", async () => {
      const world = setUp({ newBody: "## 確認したこと\n\n- `bun test`" });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "- 記録と合わない主張は見つかっていません",
      );
    });

    test("backs a command by a command of the setup", async () => {
      const world = setUp({ newBody: "## 確認したこと\n\n- `bun install`" });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("記録で裏づけられない:");
    });

    test("backs a command by the log of the run that made the pull request", async () => {
      const world = setUp({
        newBody: UNBACKED,
        earlierRuns: [ORIGIN],
        workLogs: { "run-1": ran("bun run e2e") },
      });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("記録で裏づけられない:");
    });

    test("backs a command by the log of this run", async () => {
      const world = setUp({
        newBody: UNBACKED,
        workLogs: { "run-2": ran("bun run e2e") },
      });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("記録で裏づけられない:");
    });

    test("writes that no claim disagrees with the record when the new body holds no command", async () => {
      const world = setUp({ newBody: "何も動かしていない" });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "#### 本文の主張の確認\n\n- 記録と合わない主張は見つかっていません",
      );
    });

    test("saves a result that holds no command when the new body holds none", async () => {
      const world = setUp({ newBody: "何も動かしていない" });

      await world.start();

      expect(world.claimChecks.rows().get("run-2")).toEqual({
        outcome: "complete",
        examined: 0,
        claims: [],
      });
    });

    test("says that it did not check when the head of a log was not read", async () => {
      const world = setUp({
        newBody: UNBACKED,
        workLogs: { "run-2": { lines: [], headCut: true } },
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "- 本文のコマンドの確認は行っていません（作業ログが不完全なため）",
      );
    });

    test("finishes the run and updates the pull request when a log cannot be read", async () => {
      const world = setUp({
        newBody: UNBACKED,
        workLogs: { "run-2": new Error("EIO") },
      });

      await world.start();

      expect([
        world.latest().result,
        world.rewritten[0]?.body.includes("確認の途中で失敗したため"),
      ]).toEqual(["succeeded", true]);
    });

    test("writes the failure to the log when a log cannot be read", async () => {
      const world = setUp({
        newBody: UNBACKED,
        workLogs: { "run-2": new Error("EIO") },
      });

      await world.start();

      expect(world.logged).toContain(
        "Failed to read the work log of run run-2 to check the pull request body: Error: EIO",
      );
    });

    test("checks the commands of a conflict resolution run too", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        commits: [[NEW_COMMIT_SIGNED]],
        markers: [[]],
        newBody: UNBACKED,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(UNBACKED_LINE);
    });

    test("does not read a command in the old record as a command of the body", async () => {
      const world = setUp({
        newBody: "何も動かしていない",
        prBody: `${PR_PROSE}\n\n${RECORD_WITH_CLAIM}`,
      });

      await world.start();

      expect(world.claimChecks.rows().get("run-2")).toMatchObject({
        examined: 0,
      });
    });
  });

  describe("the judge of the claims", () => {
    const CONTRADICTED: JudgedClaim = {
      quote: "全部のテストが通った",
      verdict: "contradicted",
      reason: "最後の bun test は失敗",
    };
    const BODY = "## 確認したこと\n\n- 全部のテストが通った";

    test("launches the judge once when the run writes the new body", async () => {
      const world = setUp({ newBody: BODY });

      await world.start();

      expect(world.claimRequests).toHaveLength(1);
    });

    test("gives the judge the new body", async () => {
      const world = setUp({ newBody: BODY });

      await world.start();

      expect(world.claimRequests[0]?.prompt).toContain(
        "- 全部のテストが通った",
      );
    });

    test("opens a new session without any tool or server", async () => {
      const world = setUp({ newBody: BODY });

      await world.start();

      expect([
        world.claimRequests[0]?.expected.tools,
        world.claimRequests[0]?.expected.mcpServers,
        world.claimRequests[0]?.resumeSessionId,
      ]).toEqual([[], [], null]);
    });

    test("gives the judge the files that the pull request changed, with the lines", async () => {
      const world = setUp({
        newBody: BODY,
        prChanges: [fileChange("src/a.ts")],
        treeDiff: [countedChange("src/a.ts", 4, 2)],
      });

      await world.start();

      expect(world.claimRequests[0]?.prompt).toContain("M src/a.ts +4 -2");
    });

    test("gives the judge the files of a conflict resolution run too", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        commits: [[NEW_COMMIT_SIGNED]],
        markers: [[]],
        newBody: BODY,
        treeDiff: [countedChange("src/a.ts", 4, 2)],
      });

      await world.start();

      expect(world.claimRequests[0]?.prompt).toContain("M src/a.ts +4 -2");
    });

    test("tells the judge that it gets no diff when the diff cannot be read", async () => {
      const world = setUp({ newBody: BODY, treeDiff: new Error("git failed") });

      await world.start();

      expect(world.claimRequests[0]?.prompt).toContain("差分は渡していません");
    });

    test("writes a claim that the record contradicts, and marks the heading", async () => {
      const world = setUp({ newBody: BODY, judged: [CONTRADICTED] });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "<summary>ファクトリーの記録（記録と合わない主張あり）</summary>",
      );
    });

    test("writes the reason of the claim in a code span", async () => {
      const world = setUp({ newBody: BODY, judged: [CONTRADICTED] });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "- 記録と合わない: `全部のテストが通った` — `最後の bun test は失敗`",
      );
    });

    test("saves the claim of the judge with the run", async () => {
      const world = setUp({ newBody: BODY, judged: [CONTRADICTED] });

      await world.start();

      expect(world.claimChecks.rows().get("run-2")).toMatchObject({
        outcome: "complete",
        claims: [{ source: "judge", verdict: "contradicted" }],
      });
    });

    test("asks the judge before the merge commit is sealed", async () => {
      const world = setUp({
        ...MERGED_ON_TARGET,
        commits: [[NEW_COMMIT_SIGNED]],
        markers: [[]],
        newBody: BODY,
      });

      await world.start();

      expect(world.events.indexOf("claims")).toBeLessThan(
        world.events.indexOf("seal"),
      );
    });

    test.each([
      ["a failure of the agent", new RunFailure("agent_error", "x")],
      ["the usage limit", new UsageLimitReached(null)],
    ])("still updates the pull request after %s", async (_case, error) => {
      const world = setUp({ newBody: BODY, judgeThrows: error });

      await world.start();

      expect([world.latest().result, world.rewritten.length]).toEqual([
        "succeeded",
        1,
      ]);
    });

    test("says that only the commands were checked when the judge could not be made", async () => {
      const world = setUp({
        newBody: UNBACKED,
        judgeThrows: new UsageLimitReached(null),
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "主張の確認は行っていません（利用の上限に達したため）。確認したのは、本文のコマンドだけです",
      );
    });

    test("lets the stop signal through from the judge, and updates nothing", async () => {
      const world = setUp({ newBody: BODY, judgeThrows: new RunStopped() });
      await world.start().catch(() => undefined);

      expect(world.rewritten).toEqual([]);
    });
  });

  describe("when the run does not replace the body", () => {
    // エージェントが、書き直した本文を返さない。本文は前のままで、前の push のときの結果を引き継ぐ。
    const KEPT = { newBody: null } as const;
    const PROSE_WITH_COMMAND = "## 確認したこと\n\n- `bun run e2e`";

    test("carries the result of the pull request, for the commands that remain in the body", async () => {
      const world = setUp({
        ...KEPT,
        earlierRuns: [ORIGIN],
        claimRows: { "run-1": FOUND },
        prBody: `${PROSE_WITH_COMMAND}\n\n${RECORD_WITH_CLAIM}`,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        `#### 本文の主張の確認\n\n前の push のときの結果\n\n${UNBACKED_LINE}`,
      );
    });

    test("drops a command that the body no longer holds", async () => {
      const world = setUp({
        ...KEPT,
        earlierRuns: [ORIGIN],
        claimRows: { "run-1": FOUND },
        prBody: `人が書き換えた本文\n\n${OLD_RECORD}`,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "- 記録と合わない主張は見つかっていません",
      );
    });

    test("does not take a command that stays only in the old record as a command of the body", async () => {
      const world = setUp({
        ...KEPT,
        earlierRuns: [ORIGIN],
        claimRows: { "run-1": FOUND },
        prBody: `${PR_PROSE}\n\n${RECORD_WITH_CLAIM}`,
      });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain(UNBACKED_LINE);
    });

    test("writes nothing when no earlier run has a result", async () => {
      const world = setUp({ ...KEPT, earlierRuns: [ORIGIN] });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("本文の主張の確認");
    });

    test("carries the result of the newest earlier run that has one", async () => {
      const revised: Run = { ...BASE_RUN, id: "run-1b", originRunId: "run-1" };
      const world = setUp({
        ...KEPT,
        earlierRuns: [revised, ORIGIN],
        claimRows: {
          "run-1": FOUND,
          "run-1b": {
            outcome: "failed",
            examined: 1,
            reason: "log_incomplete",
          },
        },
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "- 行っていません（作業ログが不完全なため）",
      );
    });

    test("does not check the body again", async () => {
      const world = setUp({ ...KEPT, earlierRuns: [ORIGIN] });

      await world.start();

      expect(world.claimChecks.rows().size).toBe(0);
    });

    test("launches no judge", async () => {
      const world = setUp({ ...KEPT, earlierRuns: [ORIGIN] });

      await world.start();

      expect(world.claimRequests).toEqual([]);
    });

    test("keeps the line of the reason together with the carried result", async () => {
      const world = setUp({
        ...KEPT,
        earlierRuns: [ORIGIN],
        claimRows: { "run-1": FOUND },
        prBody: `${PROSE_WITH_COMMAND}\n\n${RECORD_WITH_CLAIM}`,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "本文のエージェントが書いた部分は、直近の push で更新していません。",
      );
    });
  });

  describe("when a person edited the body after the factory wrote it", () => {
    // 人が直した本文にも、同じコマンドが残っている。
    const EDITED_WITH_COMMAND =
      "人が直した本文\n\n## 確認したこと\n\n- `bun run e2e`";
    const EDITED = {
      newBody: UNBACKED,
      prBody: `人が直した本文\n\n${OLD_RECORD}`,
    } as const;

    test("does not write the result of the new body", async () => {
      const world = setUp({ ...EDITED, earlierRuns: [ORIGIN] });

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("本文の主張の確認");
    });

    test("carries the earlier result for the commands that remain in the edited body", async () => {
      const world = setUp({
        ...EDITED,
        earlierRuns: [ORIGIN],
        claimRows: { "run-1": FOUND },
        prBody: `${EDITED_WITH_COMMAND}\n\n${OLD_RECORD}`,
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        `前の push のときの結果\n\n${UNBACKED_LINE}`,
      );
    });

    test("removes the result that it saved for the new body", async () => {
      const world = setUp(EDITED);

      await world.start();

      expect(world.claimChecks.rows().has("run-2")).toBe(false);
    });
  });

  describe("when the body was not written", () => {
    test("removes the result when the pull request could not be rewritten", async () => {
      const world = setUp({
        newBody: UNBACKED,
        rewrite: { ok: false, detail: "gh failed" },
      });

      await world.start();

      expect(world.claimChecks.rows().has("run-2")).toBe(false);
    });

    test("keeps the result when it is not known whether the body was written", async () => {
      const world = setUp({
        newBody: UNBACKED,
        rewrite: { ok: false, detail: "no answer", unconfirmed: true },
      });

      await world.start();

      expect(world.claimChecks.rows().has("run-2")).toBe(true);
    });

    test("does not save the result when the run fails before the body is written", async () => {
      const world = setUp({
        newBody: UNBACKED,
        push: { ok: false, detail: "rejected" },
      });

      await world.start();

      expect(world.claimChecks.rows().has("run-2")).toBe(false);
    });

    test("does not save the result before the body is written", async () => {
      const world = setUp({ newBody: UNBACKED });
      const saved: string[] = [];
      const original = world.claimChecks.save;
      world.claimChecks.save = (...args) => {
        saved.push(...world.publishOrder);
        original(...args);
      };

      await world.start();

      expect(saved).toContain("rewrite");
    });

    test("keeps the result when the body was written", async () => {
      const world = setUp({ newBody: UNBACKED });

      await world.start();

      expect(world.claimChecks.rows().has("run-2")).toBe(true);
    });
  });

  describe("the line of the mutation test in the record", () => {
    test("keeps the result of the run of the pull request, as of its creation", async () => {
      const world = setUp({
        priorMutationTest: {
          runId: "run-1",
          headSha: START,
          createdAt: NOW,
          state: "finished",
          outcome: "reported",
          reason: null,
          mutantCount: 42,
          handedCount: 7,
        },
      });

      await world.start();

      expect(world.rewritten[0]?.body.split("\n")).toContain(
        "ミューテーションテスト: 変えた行の変異42件、PR 前のレビューに渡した生き残り7件。PR を作ったときの結果です",
      );
    });

    test("writes no line when the run of the pull request has no record", async () => {
      const world = setUp();

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("ミューテーションテスト");
    });
  });

  describe("the section of the pre-PR review findings in the record", () => {
    const REVIEW: PrePrReview = {
      runId: "run-1",
      headSha: START,
      outcome: "reviewed",
      reason: null,
      report: {
        outcome: "reviewed",
        stopReason: null,
        summary: "s",
        findings: [
          {
            path: "src/a.ts",
            line: 3,
            label: "must",
            depth: null,
            aspect: null,
            title: "Missing check",
            body: "",
            checked: [],
          },
        ],
        unverified: [],
        checked: [],
        ciFailed: false,
        aspects: null,
        headSha: START,
        mode: "read_only",
        executed: false,
        ranPrCode: null,
        previous: null,
        unstructured: false,
        truncated: false,
      },
      costUsd: 1,
      activeMs: 1000,
      outsideReadCount: 0,
      forcedReason: null,
      createdAt: NOW,
    };
    const FIX: PrePrReviewFix = {
      runId: "run-1",
      headSha: START,
      createdAt: NOW,
      state: "finished",
      outcome: "fixed",
      reason: null,
      fixedHeadSha: "f".repeat(40),
      findings: [{ status: "declined", reply: "Token is sk-leaky-value" }],
      costUsd: 0.3,
      activeMs: 1000,
    };

    test("keeps the section that the run of the pull request wrote", async () => {
      const world = setUp({ priorFix: { review: REVIEW, fix: FIX } });

      await world.start();

      expect(world.rewritten[0]?.body).toContain("sk-leaky-value");
    });

    test("scans the section before the push", async () => {
      const world = setUp({ priorFix: { review: REVIEW, fix: FIX } });

      await world.start();

      expect(world.sectionScans).toHaveLength(1);
    });

    test.each(["found", "failed"] as const)(
      "leaves the text of the agent out when the scan is %s",
      async (sectionScan) => {
        const world = setUp({
          priorFix: { review: REVIEW, fix: FIX, sectionScan },
        });

        await world.start();

        expect(world.rewritten[0]?.body).not.toContain("sk-leaky-value");
      },
    );

    test("still rewrites the record with the counts and the note when the scan found something", async () => {
      const world = setUp({
        priorFix: { review: REVIEW, fix: FIX, sectionScan: "found" },
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain(
        "#### PR 前のレビューの指摘\n\n直していない1件\n\n秘密の値の走査を通らなかったため、中身を省いた",
      );
    });

    test("asks to check the unfixed findings during the work and in the answers", async () => {
      const world = setUp({ priorFix: { review: REVIEW, fix: FIX } });

      await world.start();

      expect(world.requests[0]?.prompt).toContain("[1] must src/a.ts:3");
      expect(world.requests[1]?.prompt).toContain("`resolvedFindings`");
      // 既定のブランチを取り込んでいない実行は、自分のコミットも答えてよい。
      expect(
        world.requests.map(({ prompt }) => prompt).join("\n"),
      ).not.toContain("この実行のコミットは");
    });

    test("does not ask to check the findings when the pull request has no copy of the body", async () => {
      const world = setUp({
        priorFix: { review: REVIEW, fix: FIX },
        prCopies: [],
      });

      await world.start();

      expect(world.requests[0]?.prompt).not.toContain("pre-pr-findings");
    });

    test("writes a finding resolved by a later commit as resolved, with the commit", async () => {
      const world = setUp({
        priorFix: { review: REVIEW, fix: FIX },
        resolvedFindings: [{ finding: 1, commit: NEW_COMMIT.slice(0, 10) }],
      });

      await world.start();

      const body = world.rewritten[0]?.body ?? "";
      expect(body).toContain(
        "#### PR 前のレビューの指摘\n\n後の修正で解けた1件",
      );
      expect(body).toContain(
        `- 後の修正で解けた \`must\` \`src/a.ts:3\` \`Missing check\` — 解いたコミット: \`${NEW_COMMIT.slice(0, 7)}\``,
      );
      expect(body).not.toContain("直していない");
    });

    test.each([
      ["the agent does not answer", undefined],
      [
        "the commit is not in the pull request",
        [{ finding: 1, commit: "a".repeat(40) }],
      ],
      [
        "the number is not an unfixed finding",
        [{ finding: 2, commit: NEW_COMMIT }],
      ],
      ["the commit is too short", [{ finding: 1, commit: "ddd" }]],
    ] as const)(
      "keeps the finding unfixed when %s",
      async (_name, resolvedFindings) => {
        const world = setUp({
          priorFix: { review: REVIEW, fix: FIX },
          ...(resolvedFindings === undefined ? {} : { resolvedFindings }),
        });

        await world.start();

        const body = world.rewritten[0]?.body ?? "";
        expect(body).toContain("#### PR 前のレビューの指摘\n\n直していない1件");
        expect(body).not.toContain("後の修正で解けた");
      },
    );

    describe("when an earlier revision run confirmed a resolution", () => {
      const NEXT_COMMIT = "7".repeat(40);
      const HEADING = "#### PR 前のレビューの指摘\n\n";
      const resolvedLine = (title: string, commit: string) =>
        `- 後の修正で解けた \`must\` \`src/a.ts:3\` \`${title}\` — 解いたコミット: \`${commit.slice(0, 7)}\``;
      // 指摘が2件で、どちらも直していない PR。
      const [FIRST] = REVIEW.report?.findings ?? [];
      const TWO_FINDINGS = (): ReturnType<typeof createFakePrePrReviews> => {
        if (REVIEW.report === null || FIRST === undefined) {
          throw new Error("the review has no finding");
        }
        return createFakePrePrReviews(
          [
            {
              ...REVIEW,
              report: {
                ...REVIEW.report,
                findings: [FIRST, { ...FIRST, title: "Second one" }],
              },
            },
          ],
          [
            {
              ...FIX,
              findings: [{ status: "unfixed" }, { status: "unfixed" }],
            },
          ],
        );
      };
      const oneFinding = () => createFakePrePrReviews([REVIEW], [FIX]);
      // 2回目の実行。1回目のコミットの上に、`NEXT_COMMIT` を足す。
      const SECOND: Options = {
        commits: [[{ ...NEW_COMMIT_SIGNED, sha: NEXT_COMMIT }]],
        resolvingCommits: () => [NEW_COMMIT, NEXT_COMMIT],
      };
      // 1回目の実行。指摘1を、足したコミットで解いたと答える。
      async function resolveFirst(
        prePrReviews: ReturnType<typeof createFakePrePrReviews>,
        options: Options = {},
      ) {
        const world = setUp({
          prePrReviews,
          resolvedFindings: [{ finding: 1, commit: NEW_COMMIT }],
          ...options,
        });
        await world.start();
        return world;
      }

      test("keeps it in the record when the next run does not answer", async () => {
        const prePrReviews = oneFinding();
        await resolveFirst(prePrReviews);
        const second = setUp({ ...SECOND, prePrReviews });

        await second.start();

        const body = second.rewritten[0]?.body ?? "";
        expect(body).toContain(`${HEADING}後の修正で解けた1件`);
        expect(body).toContain(resolvedLine("Missing check", NEW_COMMIT));
        expect(body).not.toContain("直していない");
      });

      test("asks nothing about the findings when every one is resolved", async () => {
        const prePrReviews = oneFinding();
        await resolveFirst(prePrReviews);
        const second = setUp({ ...SECOND, prePrReviews });

        await second.start();

        const prompts = second.requests.map(({ prompt }) => prompt).join("\n");
        expect(second.requests).toHaveLength(2);
        expect(prompts).not.toContain("pre-pr-findings");
        expect(prompts).not.toContain("resolvedFindings");
      });

      test("asks only about the open findings, and joins the answers of both runs", async () => {
        const prePrReviews = TWO_FINDINGS();
        await resolveFirst(prePrReviews);
        const second = setUp({
          ...SECOND,
          prePrReviews,
          resolvedFindings: [{ finding: 2, commit: NEXT_COMMIT }],
        });

        await second.start();

        expect(second.requests[0]?.prompt).toContain("[2] must");
        expect(second.requests[0]?.prompt).not.toContain("[1] must");
        const body = second.rewritten[0]?.body ?? "";
        expect(body).toContain(`${HEADING}後の修正で解けた2件`);
        expect(body).toContain(resolvedLine("Missing check", NEW_COMMIT));
        expect(body).toContain(resolvedLine("Second one", NEXT_COMMIT));
      });

      test("keeps it when the next run pushes only the merge of the default branch", async () => {
        const prePrReviews = oneFinding();
        await resolveFirst(prePrReviews);
        const second = setUp({
          ...MERGED_ON_TARGET,
          merge: CLEAN_MERGE,
          prStatus: { ...OPEN_ON_TRUNK, headSha: REMOTE_HEAD },
          targetInHead: false,
          commits: [[]],
          branchHeads: [M0],
          prePrReviews,
          resolvingCommits: (head) =>
            head === REMOTE_HEAD ? [NEW_COMMIT] : [],
        });

        await second.start();

        expect(second.pushes).toEqual([`acme/blog ${BRANCH} ${SEALED}`]);
        expect(second.rewritten[0]?.body).toContain(
          `${HEADING}後の修正で解けた1件`,
        );
      });

      test("keeps it when a run between them ended with answers only", async () => {
        const prePrReviews = oneFinding();
        await resolveFirst(prePrReviews);
        const between = setUp({
          prePrReviews,
          commits: [[]],
          branchHeads: [REMOTE_HEAD],
          resolvingCommits: () => [NEW_COMMIT],
          replies: [[{ entry: 1, kind: "answer", body: "On purpose." }]],
        });
        await between.start();
        const third = setUp({ ...SECOND, prePrReviews });

        await third.start();

        expect(between.pushes).toEqual([]);
        expect(third.rewritten[0]?.body).toContain(
          `${HEADING}後の修正で解けた1件`,
        );
      });

      test("keeps it when the run stops after the answers and continues", async () => {
        const prePrReviews = oneFinding();
        const stopped = await resolveFirst(prePrReviews, {
          leakScan: { kind: "failed", detail: "betterleaks is gone" },
        });
        const continued = setUp({
          run: PUBLISHING,
          request: REPLIED,
          prePrReviews,
        });

        await continued.start();

        expect(stopped.rewritten).toEqual([]);
        expect(continued.rewritten[0]?.body).toContain(
          `${HEADING}後の修正で解けた1件`,
        );
      });

      test("keeps it when a run between them failed", async () => {
        const prePrReviews = oneFinding();
        await resolveFirst(prePrReviews);
        const failed = setUp({
          ...SECOND,
          prePrReviews,
          push: { ok: false, detail: "rejected" },
        });
        await failed.start();
        const again = setUp({ ...SECOND, prePrReviews });

        await again.start();

        expect(failed.latest().failureKind).toBe("publish_failed");
        expect(again.rewritten[0]?.body).toContain(
          `${HEADING}後の修正で解けた1件`,
        );
      });

      test("opens it again, and asks again, when its commit left the pull request", async () => {
        const prePrReviews = oneFinding();
        // push できなかったので、このコミットは PR に入らない。
        await resolveFirst(prePrReviews, {
          push: { ok: false, detail: "rejected" },
        });
        const second = setUp({
          ...SECOND,
          resolvingCommits: () => [NEXT_COMMIT],
          prePrReviews,
        });

        await second.start();

        expect(second.requests[0]?.prompt).toContain("[1] must");
        expect(second.rewritten[0]?.body).toContain(
          `${HEADING}直していない1件`,
        );
      });

      test("does not take a commit of a run that resolves a conflict, but keeps the earlier one", async () => {
        const prePrReviews = TWO_FINDINGS();
        await resolveFirst(prePrReviews);
        // この実行のコミットは、1つのマージにまとめて push するので、PR に残らない。
        const second = setUp({
          ...MERGED_ON_TARGET,
          prePrReviews,
          resolvingCommits: (head) =>
            head === REMOTE_HEAD ? [NEW_COMMIT] : [NEW_COMMIT, NEXT_COMMIT],
          commits: SECOND.commits ?? [],
          resolvedFindings: [{ finding: 2, commit: NEXT_COMMIT }],
        });

        await second.start();

        // 作業の頼みにも、答えの頼みにも、この実行のコミットを答えないよう書く。
        expect(second.requests[0]?.prompt).toContain(
          "この実行のコミットは数えません",
        );
        expect(second.requests[1]?.prompt).toContain(
          "この実行のコミットは入れないでください",
        );
        const body = second.rewritten[0]?.body ?? "";
        expect(second.pushes).toEqual([`acme/blog ${BRANCH} ${SEALED}`]);
        expect(body).toContain(
          `${HEADING}後の修正で解けた1件、直していない1件`,
        );
        expect(body).toContain(resolvedLine("Missing check", NEW_COMMIT));
      });
    });

    test("does not scan when the run of the pull request has no fix", async () => {
      const world = setUp();

      await world.start();

      expect(world.sectionScans).toEqual([]);
    });
  });
});

describe("the material that a revision run hands to the agent", () => {
  const APPROVED: RunRequirements = {
    runId: "run-1",
    summary: "Search the posts by title",
    acceptanceCriteria: ["The list narrows to matching titles"],
    constraints: ["Keep the list under one second"],
    outOfScope: [],
    openQuestions: [],
    digest: "r".repeat(64),
    costUsd: 0.5,
    activeMs: 4000,
    createdAt: NOW,
    approvedAt: NOW,
    approvedDigest: "r".repeat(64),
    approvedEntry: null,
  };

  test("has the uses of the names that the pull request changed, at its head", async () => {
    const world = setUp();

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      `from_${START}: src/${REMOTE_HEAD}.ts:7`,
    );
  });

  test("counts from the common ancestor, not from the start, after a person updated the branch", async () => {
    const ancestor = "9".repeat(40);
    // 記録していない先頭を取り込んだ PR では、基点は着手のコミットのままである。
    const world = setUp({ mergeBase: ancestor, recordedTips: [] });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(`from_${ancestor}: src/`);
  });

  test("counts from the head that the factory took in, not from the base of the settings", async () => {
    const world = setUp({ ...MERGED_ON_TARGET, mergeBase: START });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(`from_${TARGET}: src/`);
  });

  test("has the conditions of the first run of the flow when a continuation made the pull request", async () => {
    const world = setUp({
      run: { ...REVISION, originRunId: "run-9", continuesRunId: "run-1" },
      requirements: [APPROVED],
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "\nKeep the list under one second\n</constraints-",
    );
  });

  const OVERRULED =
    "タスクの説明が、はっきり変えるか外すと書いた条件は、説明に従ってください。";

  test("has the conditions of the requirements that a person approved, which the description cannot overrule", async () => {
    const world = setUp({ requirements: [APPROVED] });

    await world.start();

    expect([
      world.requests[0]?.prompt.includes(
        "\nKeep the list under one second\n</constraints-",
      ),
      world.requests[0]?.prompt.includes(OVERRULED),
    ]).toEqual([true, false]);
  });

  describe("who may change the conditions", () => {
    const PERSON = "人の修正依頼が、はっきり変えるよう頼んだ条件のほかは";
    const EITHER =
      "人か、利用者が判断を任せたエージェントの修正依頼が、はっきり変えるよう頼んだ条件のほかは";
    const requestOfKind = (kind: "screen" | "delegated"): ChangeRequest => ({
      ...REQUEST,
      entries: REQUEST.entries.map((entry) => ({ ...entry, kind })),
    });

    test.each<[string, "screen" | "delegated", boolean, string]>([
      ["a person asked", "screen", true, PERSON],
      ["an agent asked and it also approves", "delegated", true, EITHER],
      ["an agent asked but a person approves", "delegated", false, PERSON],
    ])(
      "names who may change them when %s",
      async (_case, kind, mcpDocumentApproval, line) => {
        const world = setUp({
          requirements: [APPROVED],
          request: requestOfKind(kind),
          settings: { mcpDocumentApproval },
        });

        await world.start();

        expect(world.requests[0]?.prompt).toContain(line);
      },
    );
  });

  test("has the conditions of the parent for a child of a split item", async () => {
    const world = setUp({ splitChild: true });

    await world.start();

    expect([
      world.requests[0]?.prompt.includes(
        "\nKeep the order of the parent\n</constraints-",
      ),
      world.requests[0]?.prompt.includes(OVERRULED),
    ]).toEqual([true, true]);
  });

  test("reads the design of the parent as part of the description of a child", async () => {
    const world = setUp({ splitChild: true });

    await world.start();

    expect(world.requests[0]?.prompt).toMatch(
      /## 親の設計\n[^<]*\nAdd a search box\n\nFilter the list\.\n[^<]*<\/work-item-description-/,
    );
  });

  test("leaves out the conditions that nobody approved", async () => {
    const world = setUp({
      requirements: [{ ...APPROVED, approvedAt: null, approvedDigest: null }],
    });

    await world.start();

    expect(world.requests[0]?.prompt).not.toContain("守る条件");
  });
});

describe("the recording of a revision run", () => {
  const UI_CHANGE = [fileChange("src/search.tsx")];
  const RECORDS = {
    ...CONFIG,
    recording: { run: "bun record", comment: true },
  };
  const RECORDING = {
    run: { ...REVISION, recording: true },
    config: RECORDS,
    addedChanges: UI_CHANGE,
  } satisfies Options;
  const recordedAt = (headSha: string): RunRecording => ({
    runId: REVISION.id,
    headSha,
    createdAt: NOW,
    state: "finished",
    outcome: "recorded",
    reason: null,
  });

  test("records the revised commit and posts it after the push, before the run ends", async () => {
    const world = setUp(RECORDING);

    await world.start();

    expect([
      world.runRecordings.rows(),
      world.captureComments.map(({ number, files }) => [number, files]),
      world.captureComments[0]?.body.includes(
        `captures:${REVISION.id}:${NEW_COMMIT}`,
      ),
      world.publishOrder.slice(-3),
      world.latest().result,
    ]).toEqual([
      [recordedAt(NEW_COMMIT)],
      [[7, ["recording.webm"]]],
      true,
      ["rewrite", "comment", "finish"],
      "succeeded",
    ]);
  });

  test.each<[string, Options]>([
    [
      "the config does not post it",
      { config: { ...CONFIG, recording: { run: "bun record" } } },
    ],
    [
      "the run changed no UI code",
      { addedChanges: [fileChange("src/search.ts")] },
    ],
    ["the recording is turned off", { run: REVISION }],
  ])("neither records nor posts when %s", async (_case, options) => {
    const world = setUp({ ...RECORDING, ...options });

    await world.start();

    expect([
      world.commands.includes("bun record"),
      world.captureComments,
      world.latest().result,
    ]).toEqual([false, [], "succeeded"]);
  });

  test("succeeds and tells why when it cannot post", async () => {
    const world = setUp({
      ...RECORDING,
      captureAnswer: { ok: false, detail: "no access" },
    });

    await world.start();

    expect(world.latest().result).toBe("succeeded");
    expect(world.latest().failureDetail).toContain(
      "could not post all of the recording and the screenshots to the pull request: no access",
    );
  });

  test("does not push when the pull request was closed while it recorded", async () => {
    const open: PullRequestStatus = {
      state: "open",
      mergeable: "mergeable",
      baseRefName: "main",
      headSha: null,
      approved: false,
      autoMerge: false,
    };
    const reads = setUp(RECORDING);
    await reads.start();
    // 録った後の読み直しだけが、閉じた PR を見る。
    const world = setUp({
      ...RECORDING,
      prStatuses: [
        ...reads.stateReads.slice(1).map(() => open),
        { state: "closed" },
      ],
    });

    await world.start();

    expect([
      world.commands.includes("bun record"),
      world.pushes,
      world.captureComments,
      world.latest().failureKind,
    ]).toEqual([true, [], [], "publish_failed"]);
  });

  test("tells the agent where the script is only when it posts", async () => {
    const script = "/out/recording-script.ts";
    const on = setUp(RECORDING);
    const off = setUp({
      ...RECORDING,
      config: { ...CONFIG, recording: { run: "bun record" } },
    });
    await on.start();
    await off.start();

    expect([
      on.requests[0]?.prompt.includes(script),
      off.requests[0]?.prompt.includes(script),
    ]).toEqual([true, false]);
  });

  test("drops the recording of an earlier commit when the run no longer changes UI code", async () => {
    const world = setUp({
      ...RECORDING,
      run: { ...PUBLISHING, recording: true },
      recordings: [recordedAt("e".repeat(40))],
      addedChanges: [fileChange("src/search.ts")],
    });

    await world.start();

    expect([
      world.latest().result,
      world.runRecordings.rows(),
      world.captureComments,
    ]).toEqual(["succeeded", [], []]);
  });

  test("cleans up a recording that stopped on the way before it verifies", async () => {
    const world = setUp({
      ...RECORDING,
      run: { ...PUBLISHING, recording: true },
      recordings: [
        {
          runId: REVISION.id,
          headSha: NEW_COMMIT,
          createdAt: NOW,
          state: "started",
        },
      ],
      clean: false,
    });

    await world.start();

    expect(world.restores[0]?.[2]).toBe(NEW_COMMIT);
  });
});

describe("the screenshots of a revision run", () => {
  const DESIGN: RunDesign = {
    runId: "run-1",
    summary: "Add a search box",
    approach: "Filter the posts by title.",
    files: [],
    openQuestions: [],
    digest: "d".repeat(64),
    costUsd: 0.5,
    activeMs: 4000,
    createdAt: NOW,
    approvedAt: NOW,
    approvedDigest: "d".repeat(64),
    approvedEntry: null,
    details: {
      impact: "The list.",
      sections: [{ kind: "screen", text: "A search box" }],
    },
    mockup: { outcome: "drawn", reason: null, assumptions: [] },
  };
  const CAPTURING = {
    config: {
      ...CONFIG,
      recording: { run: "bun record", screenshots: true, comment: true },
    },
    designs: [DESIGN],
    addedChanges: [fileChange("src/search.tsx")],
  } satisfies Options;
  const BASE = {
    runId: REVISION.id,
    mockupRunId: "run-1",
    mockupApproved: true,
    createdAt: NOW,
  };
  const capturedAt = (headSha: string): RunScreenshots => ({
    ...BASE,
    headSha,
    state: "finished",
    outcome: "partial",
    reason: "missing_images",
    screens: [{ name: "Search", wide: true, narrow: false }],
  });

  test("captures the revised commit and posts the images", async () => {
    const world = setUp(CAPTURING);

    await world.start();

    expect([
      world.runScreenshots.rows(),
      world.captureComments.map(({ files }) => files),
      world.latest().result,
    ]).toEqual([[capturedAt(NEW_COMMIT)], [["1-wide.png"]], "succeeded"]);
  });

  test("cleans up a capture that stopped on the way before it verifies", async () => {
    const world = setUp({
      ...CAPTURING,
      run: PUBLISHING,
      screenshots: [{ ...BASE, headSha: NEW_COMMIT, state: "started" }],
      clean: false,
    });

    await world.start();

    expect(world.restores[0]?.[2]).toBe(NEW_COMMIT);
  });

  test("drops the images of an earlier commit even when it stops before it captures again", async () => {
    const world = setUp({
      ...CAPTURING,
      run: PUBLISHING,
      screenshots: [capturedAt("e".repeat(40))],
      leakScan: { kind: "failed", detail: "betterleaks is missing" },
    });

    await world.start();

    expect([world.latest().failureKind, world.runScreenshots.rows()]).toEqual([
      "leak_scan_failed",
      [],
    ]);
  });
});
