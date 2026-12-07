import type { Factory, WorkItemStatus } from "@/shared/api-types";
import {
  PREPARATION_DRAFTING_TEXT,
  PREPARATION_VERIFYING_TEXT,
} from "@/shared/preparation-text";

/** 未完了の一覧の区切り。 */
export type SectionId =
  "failed" | "in_review" | "paused" | "running" | "todo" | "on_hold";

/**
 * 区切りの並び。人の出番の順で、人が手を付けるもの(失敗、確認待ち、一時停止)を上に、ファクトリーに任せたもの(進行中、待機中)を下に置く。
 * 保留は、人が手を付ける必要もファクトリーが進める予定もないので、いちばん下に置く。
 *
 * 一時停止は、再開するか中止するかを人が決めるまで進まないので、進行中より上に置く。
 */
export const SECTION_ORDER = [
  "failed",
  "in_review",
  "paused",
  "running",
  "todo",
  "on_hold",
] as const satisfies readonly SectionId[];

// 区切りの見出しの横に添える、並びの意味。ない区切りは添えない。画面の一覧と `afkctl list` は、`sectionNote` を通して出す。
const SECTION_NOTES: Partial<Record<SectionId, string>> = {
  todo: "上から順に着手します",
  on_hold: "着手されません",
};

// 自動進行が切れているときの、待機中の見出しの横の文。切れていると、待機中の項目は着手されない。
// 保留の文(「着手されません」)と言い回しをそろえる。
const AUTO_RUN_OFF_TODO_NOTE = "自動進行が切れているため、着手されません";

// リポジトリの準備の流れが枠を使っているときの、待機中の見出しの横の文。リポジトリの準備の行の文(`preparation-text.ts`)と同じ文に、着手されないことを続ける。
// 「終わったら着手します」とは書かない。終わっても、その案の承認待ちや、確認待ちの上限などで、着手されないことがあるため。
// 自動進行が切れているときの文、保留の文(「着手されません」)と、言い回しをそろえる。
const PREPARING_TODO_NOTES = {
  drafting: `${PREPARATION_DRAFTING_TEXT}。終わるまで着手されません`,
  verifying: `${PREPARATION_VERIFYING_TEXT}。終わるまで着手されません`,
} as const satisfies Record<NonNullable<Factory["preparing"]>, string>;

/** 待機中の見出しの横の文を決めるための、ファクトリーの状態。 */
export type SectionFactory = {
  /** 自動進行が入っているか。 */
  readonly autoRun: boolean;
  /** 枠を使っているリポジトリの準備の流れ。作業項目の実行が使っているときと、空いているときは null。 */
  readonly preparing: Factory["preparing"];
};

/**
 * ファクトリーの状態から、見出しの横の文を決めるための値を取り出す。
 *
 * @param factory ファクトリーの状態。読めていなければ null か undefined。
 * @returns 取り出した値。ファクトリーの状態を読めていなければ undefined。
 */
export function sectionFactory(
  factory:
    | (Pick<Factory, "preparing"> & {
        readonly settings: Pick<Factory["settings"], "autoRun">;
      })
    | null
    | undefined,
): SectionFactory | undefined {
  return factory === null || factory === undefined
    ? undefined
    : { autoRun: factory.settings.autoRun, preparing: factory.preparing };
}

/**
 * 区切りの見出しの横に添える文を決める。
 *
 * 待機中の文は、自動進行が切れているときと、リポジトリの準備の流れが枠を使っているときに替える。
 * 切れていると、上から順にも着手されないため。リポジトリの準備の流れが枠を使っていると、終わるまで着手されない。
 * 自動進行が切れているときの文を先にする。枠が空いても、着手されないため。
 * ファクトリーの状態を読めていないとき(`factory` が undefined)は、替えない。切れていると分からないものを、切れていると言わないため。
 *
 * @param id 区切り。
 * @param factory ファクトリーの状態(`sectionFactory`)。読めていなければ undefined。
 * @returns 添える文。添えない区切りは undefined。
 */
export function sectionNote(
  id: SectionId,
  factory: SectionFactory | undefined,
): string | undefined {
  if (id === "todo" && factory !== undefined) {
    if (!factory.autoRun) return AUTO_RUN_OFF_TODO_NOTE;
    // `preparing` を知らない古いサーバーは、値を返さない(undefined)。そのときは、ふつうの文にする。
    const preparing =
      factory.preparing === null
        ? undefined
        : PREPARING_TODO_NOTES[factory.preparing];
    if (preparing !== undefined) return preparing;
  }
  return SECTION_NOTES[id];
}

// 終わった項目(完了と中止)は、未完了の一覧の区切りに入れない。完了の表示に並ぶため。
const SECTION_OF = {
  failed: "failed",
  in_review: "in_review",
  paused: "paused",
  running: "running",
  todo: "todo",
  on_hold: "on_hold",
  done: undefined,
  canceled: undefined,
} as const satisfies Record<WorkItemStatus, SectionId | undefined>;

/**
 * 項目が終わっている(完了か中止)かを答える。終わった項目は、未完了ではなく完了の表示に並ぶ。
 *
 * @param status 項目の状態。
 */
export function isFinished(status: WorkItemStatus): boolean {
  return SECTION_OF[status] === undefined;
}

/**
 * 未完了の作業項目を、状態の区切りに分ける。
 *
 * 区切りは人の出番の順に並べる。項目がない区切りは返さない。
 * 終わった項目は、どの区切りにも入れない。
 *
 * @param items 一覧の並び順の項目。
 * @returns 区切りと、その中の項目。各区切りの中は、一覧の並び順のまま。
 */
export function groupWorkItems<T extends { readonly status: WorkItemStatus }>(
  items: readonly T[],
): readonly { readonly id: SectionId; readonly items: readonly T[] }[] {
  return SECTION_ORDER.flatMap((id) => {
    const inSection = items.filter((item) => SECTION_OF[item.status] === id);
    return inSection.length === 0 ? [] : [{ id, items: inSection }];
  });
}
