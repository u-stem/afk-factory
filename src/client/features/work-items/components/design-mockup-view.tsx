import { type Ref, useLayoutEffect } from "react";

import { WrappedText } from "@/client/components/wrapped-text";
import { DesignSectionLabel } from "@/client/features/work-items/components/design-section-label";
import { EnlargeDialog } from "@/client/features/work-items/components/enlarge-dialog";
import { LimitPlaceNote } from "@/client/features/work-items/components/limit-place-note";
import { LoadFailed } from "@/client/features/work-items/components/load-failed";
import { TextLines } from "@/client/features/work-items/components/text-lines";
import { useDesignMockup } from "@/client/features/work-items/hooks/use-design-mockup";
import {
  type MockupDisplay,
  mockupKeyOf,
} from "@/client/features/work-items/lib/gate-review";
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
 * @param props `srcDoc` には、`use-design-mockup.ts` のフックが作った文書だけを渡す。`title` は、読み上げの名前。`onLoad` は、枠が見本を描き終わったときに呼ぶ。
 */
export function MockupFrame({
  srcDoc,
  title = MOCKUP_LABEL,
  className,
  onLoad,
  ref,
}: {
  srcDoc: string;
  title?: string;
  className: string;
  onLoad?: (() => void) | undefined;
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
      onLoad={onLoad}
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
        <WrappedText text={notice.text} />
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
  mockupKey,
  itemId,
  runId,
  assumptions,
  notice,
  inOverview,
  onDisplay,
}: {
  mockupKey: string;
  itemId: string;
  runId: string;
  assumptions: readonly string[];
  notice: MockupRevisionNotice | undefined;
  inOverview: boolean;
  onDisplay: ((display: MockupDisplay) => void) | undefined;
}) {
  const { mockup, reload, reloaded } = useDesignMockup(itemId, runId);
  const failed = mockup.kind === "failed";
  // 読めただけでは、まだ枠に出ていない。出たことは、下の枠の `onLoad` が伝える。
  useLayoutEffect(() => {
    onDisplay?.({ key: mockupKey, state: failed ? "failed" : "loading" });
  }, [onDisplay, mockupKey, failed]);
  return (
    <div>
      {/* 「大きく開く」が後から出ても、下の承認のボタンが動かないよう、行の高さを決めておく。 */}
      <div className="flex min-h-6 items-center justify-between gap-3">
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
        <WrappedText text={MOCKUP_NOTE} />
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
            <MockupFrame
              srcDoc={mockup.document}
              className="h-full"
              onLoad={() => onDisplay?.({ key: mockupKey, state: "shown" })}
            />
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
 * @param props `gate` は、実行の文書。`itemId` と `runId` は、見本の HTML を読むのに使う。`notice` は、直しが見本を替えずに終わったことの知らせで、設計の確認の節だけが渡す。`onDisplay` は、見本の枠の状態が替わるたびに呼ぶ関数で、同じく確認の節だけが渡す。描くたびに替わらない関数にする。
 */
export function DesignMockup({
  gate,
  itemId,
  runId,
  notice,
  onDisplay,
}: {
  gate: GateContent;
  itemId: string;
  runId: string;
  notice?: MockupRevisionNotice | undefined;
  onDisplay?: (display: MockupDisplay) => void;
}) {
  if (gate.document !== "design") return null;
  const { mockup, overview } = gate.content;
  // 画面がない変更だという知らせは、要点があっても、畳んだ全文の中に出る。
  const inOverview = overview !== null && mockup?.outcome !== "not_needed";
  if (mockup === null) return null;
  if (mockup.outcome === "drawn") {
    const mockupKey = mockupKeyOf(gate, runId);
    // 描けた見本には、いつも鍵がある。型を絞るためだけに確かめる。
    if (mockupKey === undefined) return null;
    // 実行か見本の版が替わったら、前の見本を残さず、読むところから始める。承認のボタンの上に、違う見本を出さないため。
    return (
      <DrawnMockup
        key={mockupKey}
        mockupKey={mockupKey}
        itemId={itemId}
        runId={runId}
        assumptions={mockup.assumptions}
        notice={notice}
        inOverview={inOverview}
        onDisplay={onDisplay}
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
          <WrappedText text={missingMockupText(mockup)} />
        )}
      </p>
      <LimitPlaceNote text={mockupLimitPlaceText(mockup)} />
    </div>
  );
}
