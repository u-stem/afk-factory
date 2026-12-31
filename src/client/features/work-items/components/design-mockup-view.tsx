import type { Ref } from "react";

import { Phrases } from "@/client/components/phrases";
import { DesignSectionLabel } from "@/client/features/work-items/components/design-section-label";
import { EnlargeDialog } from "@/client/features/work-items/components/enlarge-dialog";
import { LimitPlaceNote } from "@/client/features/work-items/components/limit-place-note";
import { LoadFailed } from "@/client/features/work-items/components/load-failed";
import { TextLines } from "@/client/features/work-items/components/text-lines";
import { useDesignMockup } from "@/client/features/work-items/hooks/use-design-mockup";
import { cn } from "@/client/lib/utils";
import {
  missingMockupText,
  MOCKUP_ASSUMPTIONS_LABEL,
  MOCKUP_LABEL,
  MOCKUP_LOAD_FAILED_TEXT,
  MOCKUP_NOTE,
  mockupLimitPlaceText,
} from "@/shared/design-mockup-text";
import type { GateContent } from "@/shared/gate-review";
import type { MockupRevisionNotice } from "@/shared/mockup-revision-text";

/**
 * 見本を描く、隔離した枠。隔離の決まりは `mockupDocument` にある。
 *
 * 見本は明るい配色で書かれるので、画面が暗い配色でも、枠の地を白にし、明るい配色で描く。
 *
 * @param props `srcDoc` には、`use-design-mockup.ts` のフックが作った文書だけを渡す。`title` は、読み上げの名前。
 */
export function MockupFrame({
  srcDoc,
  title = MOCKUP_LABEL,
  className,
  ref,
}: {
  srcDoc: string;
  title?: string;
  className: string;
  ref?: Ref<HTMLIFrameElement>;
}) {
  // `sandbox` は空にする。値を足すと、見本のスクリプトや移動が動く。
  return (
    <iframe
      ref={ref}
      title={title}
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={srcDoc}
      style={{ colorScheme: "light" }}
      className={cn("block w-full bg-white", className)}
    />
  );
}

// 直しが見本を替えずに終わったことの知らせ。見本のすぐ下で、今の見本が前のままであることを伝える。
// 直さなかった理由は、エージェントが書いた文なので、書かれたとおりの文字で出す。
function RevisionNotice({ notice }: { notice: MockupRevisionNotice }) {
  return (
    <div className="mt-3">
      <p className="text-sm text-pretty">
        <Phrases text={notice.text} />
      </p>
      {notice.detail !== undefined && (
        <p className="mt-1 text-note/relaxed wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          理由: {notice.detail}
        </p>
      )}
      <LimitPlaceNote text={notice.limitPlace} />
    </div>
  );
}

// 見本の名前。設計の要点では、「変わるもの」の節の中の小見出しにする。
function MockupLabel({ inOverview }: { inOverview: boolean }) {
  return inOverview ? (
    <h4 className="text-sm font-medium">{MOCKUP_LABEL}</h4>
  ) : (
    <DesignSectionLabel>{MOCKUP_LABEL}</DesignSectionLabel>
  );
}

/**
 * 設計に書いていないので、仮に決めて描いたこと。枠の中だけにあると、承認する前に読み落とすので、枠のすぐ下に出す。
 *
 * @param props `items` は、エージェントが書いた文。空なら、見出しも出さない。`inOverview` は、設計の要点の中に出すか。
 */
export function MockupAssumptions({
  items,
  inOverview = false,
}: {
  items: readonly string[];
  inOverview?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mt-4">
      {inOverview ? (
        <h5 className="text-sm font-medium">{MOCKUP_ASSUMPTIONS_LABEL}</h5>
      ) : (
        <DesignSectionLabel>{MOCKUP_ASSUMPTIONS_LABEL}</DesignSectionLabel>
      )}
      <div className="mt-1">
        <TextLines items={items} />
      </div>
    </div>
  );
}

function DrawnMockup({
  itemId,
  runId,
  assumptions,
  notice,
  inOverview,
}: {
  itemId: string;
  runId: string;
  assumptions: readonly string[];
  notice: MockupRevisionNotice | undefined;
  inOverview: boolean;
}) {
  const { mockup, reload, reloaded } = useDesignMockup(itemId, runId);
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <MockupLabel inOverview={inOverview} />
        {mockup.kind === "ready" && (
          <EnlargeDialog
            trigger="大きく開く"
            title={MOCKUP_LABEL}
            takesFocus={reloaded}
          >
            <MockupFrame srcDoc={mockup.document} className="min-h-0 flex-1" />
          </EnlargeDialog>
        )}
      </div>
      <p className="mt-0.5 text-note text-pretty text-muted-foreground">
        <Phrases text={MOCKUP_NOTE} />
      </p>
      {mockup.kind === "failed" ? (
        <div className="mt-2">
          <LoadFailed
            text={MOCKUP_LOAD_FAILED_TEXT}
            reloading={mockup.reloading}
            onReload={reload}
          />
        </div>
      ) : (
        // 読む間も、枠の場所を空けておく。見本が出たときに、下の承認のボタンが跳ばないようにするため。
        <div
          aria-busy={mockup.kind === "loading" || undefined}
          className="mt-2 h-[60svh] overflow-hidden rounded-lg border border-border bg-white"
        >
          {mockup.kind === "ready" && (
            <MockupFrame srcDoc={mockup.document} className="h-full" />
          )}
        </div>
      )}
      {notice !== undefined && <RevisionNotice notice={notice} />}
      <MockupAssumptions items={assumptions} inOverview={inOverview} />
    </div>
  );
}

/**
 * 設計の「画面と出力」の節の下に出す、画面のモックアップ。要点のある設計では、要点の「変わるもの」の中に出す。
 *
 * 見本は、隔離した枠の中に、決まった高さで出す。枠の中の高さは、スクリプトを止めているので測れない。「大きく開く」で、画面いっぱいに出す。
 * 枠の下には、エージェントが仮に決めたことを並べる。
 * 見本がないときは、理由を1行で出す。画面がない変更だという理由は、エージェントが書いた文なので、書かれたとおりの文字で出す。
 *
 * 要件と、見本の記録のない設計には、何も出さない。
 *
 * @param props `gate` は、実行の文書。`itemId` と `runId` は、見本の HTML を読むのに使う。`notice` は、直しが見本を替えずに終わったことの知らせで、設計の確認の節だけが渡す。
 */
export function DesignMockup({
  gate,
  itemId,
  runId,
  notice,
}: {
  gate: GateContent;
  itemId: string;
  runId: string;
  notice?: MockupRevisionNotice | undefined;
}) {
  if (gate.document !== "design") return null;
  const { mockup, mockupVersion, overview } = gate.content;
  // 画面がない変更だという知らせは、要点があっても、畳んだ全文の中に出る。
  const inOverview = overview !== null && mockup?.outcome !== "not_needed";
  if (mockup === null) return null;
  if (mockup.outcome === "drawn") {
    // 実行か見本の版が替わったら、前の見本を残さず、読むところから始める。承認のボタンの上に、違う見本を出さないため。
    return (
      <DrawnMockup
        key={`${runId}:${mockupVersion}`}
        itemId={itemId}
        runId={runId}
        assumptions={mockup.assumptions}
        notice={notice}
        inOverview={inOverview}
      />
    );
  }
  return (
    <div>
      <MockupLabel inOverview={inOverview} />
      <p className="mt-0.5 text-note/relaxed wrap-anywhere">
        {mockup.outcome === "not_needed" ? (
          mockup.reason
        ) : (
          <Phrases text={missingMockupText(mockup)} />
        )}
      </p>
      <LimitPlaceNote text={mockupLimitPlaceText(mockup)} />
    </div>
  );
}
