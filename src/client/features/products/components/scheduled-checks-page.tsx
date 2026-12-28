import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";

import {
  BelowFieldReveal,
  FieldError,
} from "@/client/components/form-feedback";
import { Page } from "@/client/components/page";
import { MacOnlyNote, useOnPhone } from "@/client/components/phone-mode";
import { Phrases } from "@/client/components/phrases";
import { RowList } from "@/client/components/row-list";
import type { ProductScheduledCheckRow } from "@/client/features/products/api/products-api";
import { ScheduledCheckDialog } from "@/client/features/products/components/scheduled-check-dialog";
import {
  ScheduledCheckRow,
  UnreadRepositoryRow,
} from "@/client/features/products/components/scheduled-check-row";
import { useRefreshScheduledChecks } from "@/client/features/products/hooks/use-refresh-scheduled-checks";
import { useScheduledCheckArrival } from "@/client/features/products/hooks/use-scheduled-check-arrival";
import { focusScheduledCheckIfLost } from "@/client/features/products/lib/scheduled-check-focus";
import { scheduledCheckKey } from "@/client/features/products/lib/scheduled-check-form";
import {
  groupScheduledChecks,
  hasNoScheduledChecks,
} from "@/client/features/products/lib/scheduled-check-list";
import { useMenuFrame } from "@/client/hooks/use-menu-frame";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";
import type { ScheduledCheckTarget } from "@/shared/scheduled-check-path";

// 並びが替わると読み直しが走るので、同じものを渡し続ける。
const NO_PRODUCTS: readonly {
  readonly id: string;
  readonly repositories: readonly string[];
}[] = [];

// 行のまとまり1つ。行がなければ、見出しごと出さない。
// 最後の行が出ていく間は、見出しも一緒に縮む。下の一覧を飛ばさず、出ていく行が、自分が出ていくことを知れるよう、枠は残す。
function RowGroup({
  heading,
  rows,
  children,
}: {
  heading: string;
  rows: readonly ProductScheduledCheckRow[];
  children: (row: ProductScheduledCheckRow) => ReactNode;
}) {
  const headingId = useId();
  const empty = rows.length === 0;
  return (
    <section aria-labelledby={headingId}>
      <BelowFieldReveal show={!empty}>
        <h2
          id={headingId}
          className="pt-9 text-[13px] font-semibold text-muted-foreground"
        >
          {heading}
        </h2>
      </BelowFieldReveal>
      <RowList empty={empty}>{rows.map(children)}</RowList>
    </section>
  );
}

// 名前のある行が1つもないときの案内。目的と、登録のしかたを伝える。
function RegistrationGuide({ none }: { none: boolean }) {
  return (
    <div className="grid gap-3 pt-9 text-sm text-pretty text-muted-foreground">
      {none && <p>定期の確認はまだありません。</p>}
      <p>
        <Phrases text="リポジトリに登録した確認を、決めた間隔で流します。問題が見つかると、タスクを足します。" />
      </p>
      <p>
        リポジトリの{" "}
        <code className="font-mono text-[13px] wrap-anywhere">
          .afk-factory/config.json
        </code>{" "}
        の <code className="font-mono text-[13px]">scheduledChecks</code>{" "}
        に書くと、ここに出ます。
      </p>
      <p>
        <Link
          to="/docs/$page"
          params={{ page: "scheduled-checks" }}
          // 「戻る」で帰ったときに、フォーカスを受ける印。
          data-arrival-focus="/docs/scheduled-checks"
          className={TEXT_LINK_CLASS_NAME}
        >
          定期の確認の書き方を読む
        </Link>
      </p>
    </div>
  );
}

/**
 * 定期の確認の画面(`/scheduled-checks`)。消していないすべてのプロダクトの確認を、1つの一覧に並べる。
 *
 * 登録(名前、コマンド、頼み)は、リポジトリの設定のファイルにあり、ここでは読むだけで出す。人が決めるのは、流し方だけである。
 * 人の手が要る確認、ほかの確認、登録を読めていないリポジトリの順に、まとまりを並べる(`groupScheduledChecks`)。
 * 開いたときに、設定のファイルを1プロダクトずつ読み直す。その間も、前に読んだ行を出し、操作を止めない。
 * 流した結果と次の時刻は、ファクトリーの状態の読み直しに合わせて新しくなる。
 */
export function ScheduledChecksPage({
  rows,
  products,
  target,
  onArrived,
}: {
  rows: readonly ProductScheduledCheckRow[];
  products: readonly {
    readonly id: string;
    readonly name: string;
    readonly repositories: readonly string[];
  }[];
  /** 着いたときに開いて、フォーカスを移す確認。 */
  target: ScheduledCheckTarget | undefined;
  /** 着いたときに呼ぶ。URL の問い合わせを消す。 */
  onArrived: () => void;
}) {
  const onPhone = useOnPhone();
  // 読み直しも、スマホの入口が断る。
  const { refresh, busy, failures } = useRefreshScheduledChecks(
    onPhone ? NO_PRODUCTS : products,
  );
  const { isOpen, toggle, arrivalKey, pointed } = useScheduledCheckArrival(
    rows,
    target,
    onArrived,
  );
  const dialog = useScreenDialog();
  // ダイアログで流し方を決める行の、開いたときの姿。閉じた後も、次に開くまで残す。閉じる動きの間も中身を描くため。
  const [editing, setEditing] = useState<ProductScheduledCheckRow | null>(null);
  const failureId = useId();
  const { attention, others, unread } = groupScheduledChecks(rows);
  const failed = products.some(({ id }) => failures.has(id));
  const refreshOf = ({ product }: ProductScheduledCheckRow) => ({
    busy: busy.has(product.id),
    refresh: () => refresh(product.id),
  });
  const frame = useMenuFrame();
  const checkRow = (row: ProductScheduledCheckRow) => {
    const key = scheduledCheckKey(row);
    return (
      <ScheduledCheckRow
        key={key}
        row={row}
        open={isOpen(key)}
        onToggle={() => toggle(key)}
        arrival={key === arrivalKey}
        returnable={!pointed}
        refresh={refreshOf(row)}
        onEdit={() => {
          setEditing(row);
          dialog.setOpen(true);
        }}
      />
    );
  };
  return (
    <Page {...frame} title="定期の確認">
      <MacOnlyNote text="流し方を変えられるのは、Mac の画面だけです。" />
      <BelowFieldReveal show={attention.length + others.length === 0}>
        <RegistrationGuide none={hasNoScheduledChecks(rows, failed)} />
      </BelowFieldReveal>
      <RowGroup heading={`要対応 ${attention.length}件`} rows={attention}>
        {checkRow}
      </RowGroup>
      <RowGroup heading="確認" rows={others}>
        {checkRow}
      </RowGroup>
      <RowGroup heading="登録を読めていないリポジトリ" rows={unread}>
        {(row) => (
          <UnreadRepositoryRow
            key={scheduledCheckKey(row)}
            row={row}
            refresh={refreshOf(row)}
          />
        )}
      </RowGroup>
      {/* 読み上げの領域は、文の前から置いておく。開いたときの読み直しの失敗は、割り込まずに伝える。 */}
      <div role="status" className="pt-2">
        {products.map(({ id, name }) => {
          const reason = failures.get(id);
          return (
            <FieldError
              key={id}
              id={`${failureId}-${id}`}
              message={
                reason === undefined
                  ? undefined
                  : `「${name}」の定期の確認を読み直せませんでした。${reason}`
              }
            />
          );
        })}
      </div>
      {editing !== null && (
        <ScheduledCheckDialog
          // 前の行の保存が続いていても、別の行を決められるよう、行ごとに作り直す。
          key={scheduledCheckKey(editing)}
          row={editing}
          dialog={dialog}
          onFocusLost={() =>
            focusScheduledCheckIfLost(scheduledCheckKey(editing))
          }
        />
      )}
    </Page>
  );
}
