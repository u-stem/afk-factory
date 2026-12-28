import { useRouter, useRouterState } from "@tanstack/react-router";
import { type RefObject, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  addSavedFilter,
  changeSavedFilter,
  deleteSavedFilter,
  type SavedFilterFailure,
} from "@/client/features/work-items/api/saved-filters-api";
import {
  FILTER_DELETE_FAILED_TEXT,
  type FilterChoice,
  filterDeletedMessage,
  filterRestoreFailureText,
  overwriteFailureText,
  type SavedFilter,
  type SavedFilterState,
  savedFilterStateOf,
} from "@/client/features/work-items/lib/saved-filter";
import {
  defaultFilterOf,
  type FilterField,
  withoutField,
  type WorkFilter,
} from "@/client/features/work-items/lib/work-filter";
import type {
  FilterFormPage,
  FilterPage,
} from "@/client/features/work-items/lib/work-filter-menu";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { isOnScreen } from "@/client/lib/arrival-focus";
import { listPath, type ListView } from "@/client/lib/list-paths";
import { createUndoableRemoval } from "@/client/lib/undoable-removal";

/** 一覧のフィルターが、画面から受け取るもの。 */
export type WorkFilterInput = {
  /** 今並べているものを絞った条件。 */
  readonly shown: FilterChoice;
  readonly onChange: (next: FilterChoice) => void;
  /** 保存したフィルターのすべて。 */
  readonly saved: readonly SavedFilter[];
  /** 選べるプロダクト。プロダクトのページでは、そのプロダクトだけを渡す。 */
  readonly products: readonly ProductOption[];
};

/** 保存したフィルターへの操作。 */
type SavedFilterActions = SavedFilterState & {
  readonly all: readonly SavedFilter[];
  /** メニューの「…」で選んだ、保存したフィルター。名前の変更と削除が指す。 */
  readonly managed: SavedFilter | undefined;
  readonly manage: (target: SavedFilter) => void;
  readonly apply: (target: SavedFilter) => void;
  /** 今の条件に名前を付けて保存し、それを選んだことにする。 */
  readonly saveAs: (name: string) => Promise<SavedFilterFailure | undefined>;
  /** `managed` の名前を変える。 */
  readonly rename: (name: string) => Promise<SavedFilterFailure | undefined>;
  /** 選んである、保存したフィルターの条件を、今の条件に替える。 */
  readonly overwrite: () => void;
  readonly discard: (target: SavedFilter) => void;
};

/** フィルターの、条件と、開いている面。ボタン、条件の札、面が共有する。 */
export type WorkFilterControl = {
  readonly view: ListView;
  readonly inProduct: boolean;
  readonly products: readonly ProductOption[];
  readonly filter: WorkFilter;
  readonly change: (next: WorkFilter) => void;
  /** 「作業」か「すべて」を選ぶ。保存したフィルターは、選んでいないことになる。 */
  readonly pick: (next: WorkFilter) => void;
  /** 条件を外し、消える札の代わりに、入口のボタンへフォーカスを移す。 */
  readonly remove: (field: FilterField) => void;
  readonly clear: () => void;
  readonly saved: SavedFilterActions;
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  /** スマホの幅で、下から出る面。`pages` は、開いた段の並び。閉じる動きの間も、最後に出していた段を保つ。 */
  readonly sheet: {
    readonly open: boolean;
    readonly pages: readonly FilterPage[];
    readonly show: (page: FilterPage) => void;
    readonly enter: (page: FilterPage) => void;
    readonly back: () => void;
    readonly close: () => void;
  };
  /** 広い幅で、値や名前を打つダイアログ。 */
  readonly form: {
    readonly page: FilterFormPage;
    readonly dialog: ReturnType<typeof useScreenDialog>;
    readonly show: (page: FilterFormPage) => void;
  };
};

/** 入口のボタンの目印。消したフィルターを戻したときに、フォーカスを移すのに使う。 */
export const FILTER_BUTTON_MARK = "data-filter-button";

const discardWithUndo = createUndoableRemoval<
  { readonly target: SavedFilter; readonly path: string },
  SavedFilterFailure
>({
  remove: ({ target }) => deleteSavedFilter(target.id),
  // 印を付けて残す作りではないので、同じ名前と条件で足し直す。
  restore: async ({ target: { name, filter } }) => {
    const result = await addSavedFilter({ name, filter });
    return result.ok ? { ok: true } : result;
  },
  removingKey: ({ target }) => target.id,
  restoringKey: ({ target }) => target.id,
  listPath: ({ path }) => path,
  // 戻したフィルターはメニューの中にあって見えないので、メニューの入口へ移す。
  restoredSelector: () => `[${FILTER_BUTTON_MARK}]`,
  removedMessage: ({ target }) => filterDeletedMessage(target.name),
  removeFailedMessage: FILTER_DELETE_FAILED_TEXT,
  restoreFailedMessage: filterRestoreFailureText,
  canRetryRestore: (reason) => reason !== "invalid",
  reloadsOnRestoreFailure: (reason) => reason === "invalid",
});

// 保存したフィルターへの操作をまとめる。どれも、変えた後に読み直し、メニューに今のものを出す。
function useSavedFilters(
  choice: FilterChoice,
  all: readonly SavedFilter[],
  path: string,
  onChange: (next: FilterChoice) => void,
): SavedFilterActions {
  const router = useRouter();
  const [managed, manage] = useState<SavedFilter>();
  const state = savedFilterStateOf(choice, all);
  // 読み直しに失敗しても、変えることはできている。
  const reload = () => router.invalidate().catch(() => undefined);
  const overwrite = async (target: SavedFilter) => {
    const result = await changeSavedFilter(target.id, {
      filter: choice.filter,
    });
    if (!result.ok) notifyError(overwriteFailureText(result));
    await reload();
  };
  return {
    ...state,
    all,
    managed,
    manage,
    apply: ({ id, filter }) => onChange({ filter, savedId: id }),
    saveAs: async (name) => {
      const result = await addSavedFilter({ name, filter: choice.filter });
      if (!result.ok) return result;
      await reload();
      onChange({ filter: choice.filter, savedId: result.id });
      return undefined;
    },
    rename: async (name) => {
      if (managed === undefined) return undefined;
      const result = await changeSavedFilter(managed.id, { name });
      if (!result.ok) return result;
      await reload();
      return undefined;
    },
    overwrite: () => {
      if (state.current !== undefined) void overwrite(state.current);
    },
    discard: (target) => {
      void discardWithUndo(router, { target, path });
    },
  };
}

/**
 * 一覧か履歴の、フィルターの状態を持つ。
 *
 * 条件は URL が持つ。読み終えるのを待たずに見た目を替えるため、この画面にいる間は、移り先を含む今の URL から読む。
 * ほかの画面へ移る間は、前の画面が出たままになるので、並べているものの条件を出し続ける。見た目が一瞬替わらないようにするため。
 *
 * @param view 画面。
 * @param productId プロダクトのページなら、そのプロダクトの ID。
 */
export function useWorkFilter(
  view: ListView,
  productId: string | undefined,
  { shown, onChange, saved, products }: WorkFilterInput,
): WorkFilterControl {
  const path = listPath(
    view,
    productId === undefined ? "" : `/products/${productId}`,
  );
  const search = useRouterState({
    select: ({ location }) =>
      isOnScreen(location.pathname, path) ? location.search : undefined,
  });
  const choice: FilterChoice =
    search === undefined
      ? shown
      : {
          filter: search.filter ?? defaultFilterOf(view),
          savedId: search.saved,
        };
  const { filter, savedId } = choice;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState<readonly FilterPage[]>(["root"]);
  const [formPage, setFormPage] = useState<FilterFormPage>("title");
  const dialog = useScreenDialog();
  const focusButton = () => buttonRef.current?.focus();
  const pick = (next: WorkFilter) =>
    onChange({ filter: next, savedId: undefined });
  return {
    view,
    inProduct: productId !== undefined,
    products,
    filter,
    change: (next) => onChange({ filter: next, savedId }),
    pick,
    remove: (removed) => {
      onChange({ filter: withoutField(filter, removed), savedId });
      focusButton();
    },
    clear: () => {
      pick(defaultFilterOf(view));
      focusButton();
    },
    saved: useSavedFilters(choice, saved, path, onChange),
    buttonRef,
    sheet: {
      open,
      pages,
      show: (page) => {
        setPages([page]);
        setOpen(true);
      },
      enter: (page) => setPages((current) => [...current, page]),
      back: () => setPages((current) => current.slice(0, -1)),
      close: () => setOpen(false),
    },
    form: {
      page: formPage,
      dialog,
      show: (next) => {
        setFormPage(next);
        dialog.setOpen(true);
      },
    },
  };
}
