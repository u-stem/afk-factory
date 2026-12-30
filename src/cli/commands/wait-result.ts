/**
 * `afktory wait` が返る理由と、その中身の型。
 *
 * `--json` は、この値を1つのオブジェクトとして出す。外のスクリプトが読むので、鍵の名前と `event` の値は変えない。
 * どの理由でも、同じ鍵を持つ。当てはまらない鍵は null にする。
 */

import type { Run, WorkItemDetail } from "@/cli/client";
import type { AttentionEntry } from "@/shared/attention-text";

/** 返る理由。`--json` の `event` の値である。 */
export const WAIT_EVENTS = [
  "status_changed",
  "run_changed",
  "attention_added",
  "pull_request_checkable",
  "pull_request_created",
  "stalled",
  "timeout",
  "deleted",
] as const;

export type WaitEvent = (typeof WAIT_EVENTS)[number];

type Status = WorkItemDetail["status"];

/** タスク。`title` は利用者が書いた値で、そのまま持つ。 */
export type WaitItem = {
  readonly number: number;
  readonly id: string;
  readonly title: string;
};

/** 始まったか、結果が変わった実行。 */
export type WaitRun = {
  readonly id: string;
  /** 何回目の実行か。 */
  readonly attempt: number;
  /** 修正の実行か。 */
  readonly revision: boolean;
  /** 前に読んだときの結果。新しく始まった実行なら null。 */
  readonly from: Run["result"] | null;
  readonly to: Run["result"];
};

/** 確かめられるようになった PR か、できた PR か、待つのをやめたタスク(`stalled`)の PR。 */
export type WaitPullRequest = {
  readonly number: number;
  /** `owner/name` の形。欄を返さない古いサーバーでは null。 */
  readonly repository: string | null;
  readonly url: string | null;
};

type Fields = {
  readonly item: WaitItem | null;
  /** タスクを指したときの、前に読んだ状態。 */
  readonly from: Status | null;
  /** タスクを指したときの、今の状態。 */
  readonly to: Status | null;
  readonly run: WaitRun | null;
  readonly attention: AttentionEntry | null;
  readonly pullRequest: WaitPullRequest | null;
};

// 理由ごとに、必ず持つ値と、必ず null の値を `Present` で狭める。
type Variant<Event extends WaitEvent, Present extends Partial<Fields>> = {
  readonly event: Event;
} & Omit<Fields, keyof Present> &
  Readonly<Present>;

/** 起きたことの1件。 */
export type WaitOccurrence =
  | Variant<
      "status_changed",
      { item: WaitItem; from: Status; to: Status; pullRequest: null }
    >
  | Variant<
      "run_changed",
      {
        item: WaitItem;
        from: Status;
        to: Status;
        run: WaitRun;
        pullRequest: null;
      }
    >
  | Variant<
      "attention_added",
      { run: null; attention: AttentionEntry; pullRequest: null }
    >
  | Variant<
      "pull_request_checkable",
      {
        item: WaitItem;
        from: null;
        to: null;
        run: null;
        attention: null;
        pullRequest: WaitPullRequest;
      }
    >
  | Variant<
      "pull_request_created",
      {
        item: WaitItem;
        from: Status;
        to: Status;
        run: null;
        attention: null;
        pullRequest: WaitPullRequest;
      }
    >
  // `--for` を付けて、待っても進まないか、人の出番があって、待つのをやめた。人の出番がなければ、`attention` は null である。
  | Variant<"stalled", { item: WaitItem; from: Status; to: Status; run: null }>
  | Variant<"timeout", { run: null; attention: null; pullRequest: null }>
  | Variant<
      "deleted",
      {
        item: WaitItem;
        from: Status;
        to: null;
        run: null;
        attention: null;
        pullRequest: null;
      }
    >;

/** `--json` が出す1つのオブジェクト。 */
export type WaitResult = WaitOccurrence & {
  /** `--json` を付けないときに出す文。複数の件は、改行でつなぐ。 */
  readonly message: string;
  /** 同じときに起きた、2件目より後。`message` は、これらの分も持つ。 */
  readonly others: readonly WaitOccurrence[];
};

/** 当てはまる値のない状態。理由ごとの値を、これに重ねる。 */
export const NO_FIELDS = {
  item: null,
  from: null,
  to: null,
  run: null,
  attention: null,
  pullRequest: null,
} as const satisfies Fields;
