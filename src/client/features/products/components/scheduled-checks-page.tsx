import { Link } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";
import { useState } from "react";

import {
  BelowFieldReveal,
  FieldError,
} from "@/client/components/form-feedback";
import { Page } from "@/client/components/page";
import { useOnPhone } from "@/client/components/phone-mode";
import { Phrases } from "@/client/components/phrases";
import type { ProductScheduledCheckRow } from "@/client/features/products/api/products-api";
import { RecheckButton } from "@/client/features/products/components/recheck-button";
import { ScheduledCheckSection } from "@/client/features/products/components/scheduled-check-section";
import {
  type RefreshedProduct,
  useRefreshScheduledChecks,
} from "@/client/features/products/hooks/use-refresh-scheduled-checks";
import { SCHEDULED_CHECKS_SCREEN } from "@/client/features/products/hooks/use-scheduled-check-actions";
import {
  type CheckProblem,
  scheduledCheckListModel,
} from "@/client/features/products/lib/scheduled-check-sections";
import { useMenuFrame } from "@/client/hooks/use-menu-frame";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";

// 点検が1つもないときの案内。目的と、登録のしかたを伝える。
function RegistrationGuide({ none }: { none: boolean }) {
  return (
    <div className="grid gap-3 pt-9 text-sm text-pretty text-muted-foreground">
      {none && <p>点検はまだありません</p>}
      <p>
        <Phrases text="リポジトリに登録したコマンドを定期的に実行し、問題が見つかるとタスクを追加します。" />
      </p>
      <p>
        リポジトリの{" "}
        <code className="font-mono text-note wrap-anywhere">
          .afk-factory/config.json
        </code>{" "}
        の <code className="font-mono text-note">scheduledChecks</code>{" "}
        に登録すると、ここに表示されます。
      </p>
      <p>
        <Link
          to="/docs/$page"
          params={{ page: "scheduled-checks" }}
          // 「戻る」で帰ったときに、フォーカスを受ける印。
          data-arrival-focus="/docs/scheduled-checks"
          className={TEXT_LINK_CLASS_NAME}
        >
          点検の登録方法を見る
        </Link>
      </p>
    </div>
  );
}

// 点検を読み取れなかったリポジトリの、理由の文と「再確認」。点検ではないので、行にはしない。
function Problems({
  problems,
  busy,
  refresh,
}: {
  problems: readonly CheckProblem[];
  busy: ReadonlySet<string>;
  refresh: (productId: string) => Promise<void>;
}) {
  return problems.map(({ key, productId, repository, text }) => (
    <p
      key={key}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-4 text-note text-muted-foreground"
    >
      <span className="min-w-0 text-pretty">
        <Phrases text={text} />
      </span>
      <RecheckButton
        subject={repository}
        busy={busy.has(productId)}
        onPress={() => void refresh(productId)}
      />
    </p>
  ));
}

// 無効な点検を開いたか。詳細と行き来しながら続けて決められるよう、画面を移っても覚える。読み込み直すと忘れる。
let disabledOpen = false;

/**
 * 点検の一覧(`/scheduled-checks`)。消していないすべてのプロダクトの点検を、次に何が起きるかで分けて並べる。
 *
 * 何を並べるかは、`scheduledCheckListModel` が決める。設定と操作は、点検ごとの詳細(`ScheduledCheckPage`)に置く。
 * 開いたときに、設定ファイルを1プロダクトずつ読み直す。その間も、前に読んだ行を出す。
 */
export function ScheduledChecksPage({
  rows,
  products,
}: {
  rows: readonly ProductScheduledCheckRow[];
  products: readonly (RefreshedProduct & { readonly name: string })[];
}) {
  const onPhone = useOnPhone();
  const { refresh, busy, failures } = useRefreshScheduledChecks(products);
  // 予定の時刻が来ると、文が「まもなく実行します」に変わる。中身の変わらない読み直しでは描き直さないので、時計を動かす。
  const now = new Date(useMinuteClock(true));
  const [open, setOpen] = useState(disabledOpen);
  const { sections, problems, guide } = scheduledCheckListModel({
    rows,
    now,
    onPhone,
    failed: products.some(({ id }) => failures.has(id)),
  });
  return (
    <Page {...useMenuFrame()} title={SCHEDULED_CHECKS_SCREEN.title}>
      <BelowFieldReveal show={guide !== undefined}>
        <RegistrationGuide none={guide === "none"} />
      </BelowFieldReveal>
      <AnimatePresence initial={false}>
        {sections.map((section) => (
          <ScheduledCheckSection
            key={section.id}
            section={section}
            open={!section.folds || open}
            onToggle={() => {
              disabledOpen = !open;
              setOpen(!open);
            }}
          />
        ))}
      </AnimatePresence>
      <Problems problems={problems} busy={busy} refresh={refresh} />
      {/* 読み上げの領域は、文の前から置いておく。開いたときの読み直しの失敗は、割り込まずに伝える。 */}
      <div role="status" className="pt-2">
        {products.map(({ id, name }) => {
          const reason = failures.get(id);
          return (
            <FieldError
              key={id}
              id={`check-failure-${id}`}
              message={
                reason === undefined
                  ? undefined
                  : `「${name}」の設定ファイルを読み直せませんでした。${reason}`
              }
            />
          );
        })}
      </div>
    </Page>
  );
}
