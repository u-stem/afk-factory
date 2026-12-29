import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

/** 「メニュー」の画面の、押せる行の見た目。行の全体を押せて、押している間だけ、地の色で応える(iOS の一覧と同じ)。 */
export const MENU_ROW =
  "flex min-h-13 w-full items-center gap-3.5 pl-4 text-left text-[17px] outline-none select-none active:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset";

/** ほかの画面へ移る行の、右端の印。 */
export const MENU_ROW_GOES = (
  <ChevronRightIcon
    aria-hidden="true"
    className="size-4.5 shrink-0 text-muted-foreground"
  />
);

/**
 * 「メニュー」の画面の、行のまとまり。`children` には、行の `<li>` を並べる。
 *
 * @param label まとまりの上に出す見出し。
 */
export function MenuGroup({
  label,
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return (
    <section>
      {label !== undefined && (
        <h2 className="px-4 pb-2.5 text-sm text-muted-foreground">{label}</h2>
      )}
      <ul
        role="list"
        className="overflow-hidden rounded-2xl border border-border bg-card [&>:not(:last-child)_[data-menu-row-body]]:border-b"
      >
        {children}
      </ul>
    </section>
  );
}

/**
 * 行の中身。アイコンと、名前と、右端に置くものを並べる。区切りの線は、名前の左端から引く。
 *
 * @param mark アイコンか、プロダクトの印。省くと、名前だけにする。
 * @param end 右端に置くもの。
 */
export function MenuRowBody({
  mark,
  end,
  children,
}: {
  mark?: ReactNode;
  end?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      {mark !== undefined && (
        <span className="grid w-5.5 shrink-0 place-items-center text-muted-foreground [&>svg]:size-5">
          {mark}
        </span>
      )}
      <span
        data-menu-row-body
        className="flex min-w-0 flex-1 items-center gap-3 self-stretch border-border pr-4"
      >
        <span className="min-w-0 flex-1 truncate">{children}</span>
        {end}
      </span>
    </>
  );
}
