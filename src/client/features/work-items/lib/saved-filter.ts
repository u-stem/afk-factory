import type { SavedFilterFailure } from "@/client/features/work-items/api/saved-filters-api";
import {
  isSameFilter,
  WORK_ONLY,
  type WorkFilter,
} from "@/client/features/work-items/lib/work-filter";
import {
  connectionFailureMessage,
  type SingleFieldMessages,
} from "@/client/lib/form-errors";
import type { QuotedMessage } from "@/client/lib/quoted-message";

/** 名前を付けて保存した、絞る条件。 */
export type SavedFilter = {
  readonly id: string;
  readonly name: string;
  readonly filter: WorkFilter;
};

/** 今の条件と、それを選んだときの、保存したフィルター。 */
export type FilterChoice = {
  readonly filter: WorkFilter;
  /** 選んだ、保存したフィルターの ID。条件を変えても残し、上書きできるようにする。選んでいなければ undefined。 */
  readonly savedId: string | undefined;
};

/** 今の条件と、保存したフィルターとの関わり。 */
export type SavedFilterState = {
  /** 選んである、保存したフィルター。消されていれば undefined。 */
  readonly current: SavedFilter | undefined;
  /** 選んだ後に、条件を変えたか。 */
  readonly changed: boolean;
  /** メニューで選ばれている印を付けるもの。保存したフィルターの ID か、`work`、`all`。どれとも違えば空。 */
  readonly chosen: string;
};

/**
 * 今の条件が、保存したフィルターのどれに当たるかを決める。
 *
 * @param choice 今の条件。
 * @param saved 保存したフィルターのすべて。
 */
export function savedFilterStateOf(
  { filter, savedId }: FilterChoice,
  saved: readonly SavedFilter[],
): SavedFilterState {
  const current = saved.find(({ id }) => id === savedId);
  if (current !== undefined) {
    const changed = !isSameFilter(current.filter, filter);
    return { current, changed, chosen: changed ? "" : current.id };
  }
  return { current: undefined, changed: false, chosen: presetOf(filter) };
}

function presetOf(filter: WorkFilter): string {
  if (filter.length === 0) return "all";
  return isSameFilter(filter, WORK_ONLY) ? "work" : "";
}

/**
 * 保存したフィルターを変えられなかったことを、名前の欄の下と、保存の操作の近くに出す文にする。
 *
 * @param failure API の失敗。
 */
export function savedFilterFailureMessages(
  failure: SavedFilterFailure,
): SingleFieldMessages {
  if (failure.reason === "not_found") {
    return { field: undefined, form: "このフィルターは削除されています。" };
  }
  if (failure.reason !== "invalid") {
    return { field: undefined, form: connectionFailureMessage(failure.reason) };
  }
  const [error] = failure.errors;
  switch (error?.code) {
    case "required":
      return { field: "入力してください。", form: undefined };
    case "too_long":
      return {
        field: `${error.max}文字以内で入力してください。`,
        form: undefined,
      };
    case "name_taken":
      return { field: "同じ名前のフィルターがあります。", form: undefined };
    default:
      return { field: undefined, form: connectionFailureMessage("server") };
  }
}

/**
 * 上書きに失敗したときの、トーストの文。
 *
 * @param failure API の失敗。
 */
export function overwriteFailureText(failure: SavedFilterFailure): string {
  return failure.reason === "not_found"
    ? "このフィルターは削除されています。別名で保存してください。"
    : "保存できませんでした。もう一度お試しください。";
}

/**
 * フィルターを消したことを知らせる文。
 *
 * @param name 消したフィルターの名前。
 */
export function filterDeletedMessage(name: string): QuotedMessage {
  return { quoted: name, after: "を削除しました" };
}

/**
 * 保存したフィルターの「…」の、読み上げの名前。
 *
 * @param name フィルターの名前。
 */
export function savedActionsLabel(name: string): string {
  return `「${name}」の操作`;
}

/** フィルターを消すのに失敗したときの文。 */
export const FILTER_DELETE_FAILED_TEXT =
  "削除できませんでした。もう一度お試しください。";

/**
 * 消したフィルターを戻すのに失敗したときの文。
 *
 * @param failure API の失敗。
 */
export function filterRestoreFailureText(failure: SavedFilterFailure): string {
  return failure.reason === "invalid"
    ? "同じ名前のフィルターがあるため戻せません。"
    : "元に戻せませんでした。もう一度お試しください。";
}
