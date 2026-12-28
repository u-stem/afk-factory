import { useRouterState } from "@tanstack/react-router";
import { type RefObject, useRef, useState } from "react";

import {
  defaultFilterOf,
  type FilterField,
  type FilterFormField,
  withoutField,
  type WorkFilter,
} from "@/client/features/work-items/lib/work-filter";
import type { FilterPage } from "@/client/features/work-items/lib/work-filter-menu";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { isOnScreen } from "@/client/lib/arrival-focus";
import { listPath, type ListView } from "@/client/lib/list-paths";

/** 一覧のフィルターが、画面から受け取るもの。 */
export type WorkFilterInput = {
  /** 今並べているものを絞った条件。 */
  readonly shown: WorkFilter;
  readonly onChange: (next: WorkFilter) => void;
  /** 選べるプロダクト。プロダクトのページでは、そのプロダクトだけを渡す。 */
  readonly products: readonly ProductOption[];
};

/** フィルターの、条件と、開いている面。ボタン、条件の札、面が共有する。 */
export type WorkFilterControl = {
  readonly view: ListView;
  readonly inProduct: boolean;
  readonly products: readonly ProductOption[];
  readonly filter: WorkFilter;
  readonly change: (next: WorkFilter) => void;
  /** 条件を外し、消える札の代わりに、入口のボタンへフォーカスを移す。 */
  readonly remove: (field: FilterField) => void;
  readonly clear: () => void;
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
  /** 広い幅で、値を打つダイアログ。 */
  readonly form: {
    readonly field: FilterFormField;
    readonly dialog: ReturnType<typeof useScreenDialog>;
    readonly show: (field: FilterFormField) => void;
  };
};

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
  { shown, onChange, products }: WorkFilterInput,
): WorkFilterControl {
  const path = listPath(
    view,
    productId === undefined ? "" : `/products/${productId}`,
  );
  const inUrl = useRouterState({
    select: ({ location }) =>
      isOnScreen(location.pathname, path)
        ? (location.search.filter ?? defaultFilterOf(view))
        : undefined,
  });
  const filter = inUrl ?? shown;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState<readonly FilterPage[]>(["root"]);
  const [field, setField] = useState<FilterFormField>("title");
  const dialog = useScreenDialog();
  const focusButton = () => buttonRef.current?.focus();
  return {
    view,
    inProduct: productId !== undefined,
    products,
    filter,
    change: onChange,
    remove: (removed) => {
      onChange(withoutField(filter, removed));
      focusButton();
    },
    clear: () => {
      onChange(defaultFilterOf(view));
      focusButton();
    },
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
      field,
      dialog,
      show: (next) => {
        setField(next);
        dialog.setOpen(true);
      },
    },
  };
}
