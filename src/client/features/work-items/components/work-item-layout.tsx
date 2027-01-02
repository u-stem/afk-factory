import { type ReactNode, useId, useState } from "react";

import type { FormDialog } from "@/client/components/form-dialog";
import { Tabs } from "@/client/components/ui/tabs";
import { AttachedImagesList } from "@/client/features/work-items/components/attached-images";
import { ComposerActions } from "@/client/features/work-items/components/composer-actions";
import { ComposerChips } from "@/client/features/work-items/components/composer-chips";
import { ComposerSheets } from "@/client/features/work-items/components/composer-sheet";
import { DescriptionSwitch } from "@/client/features/work-items/components/description-field";
import { PaperChips } from "@/client/features/work-items/components/paper-chips";
import { WorkItemComposer } from "@/client/features/work-items/components/work-item-composer";
import { WorkItemDialogFooter } from "@/client/features/work-items/components/work-item-dialog-footer";
import { WorkItemDialogMessages } from "@/client/features/work-items/components/work-item-dialog-messages";
import { WorkItemPaper } from "@/client/features/work-items/components/work-item-paper";
import type { AttachedImages } from "@/client/features/work-items/hooks/use-attached-images";
import { useComposer } from "@/client/features/work-items/hooks/use-composer";
import type { DescriptionTabs } from "@/client/features/work-items/hooks/use-description-tabs";
import { focusInput } from "@/client/features/work-items/hooks/use-form-elements";
import { useFormShortcuts } from "@/client/features/work-items/hooks/use-form-shortcuts";
import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import type { WorkItemDialogControls } from "@/client/features/work-items/lib/work-item-dialog-controls";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";

/** 幅ごとの中身を組み立てる材料。 */
export type WorkItemLayoutSource = {
  /** 入力の画面が開いているか。 */
  open: boolean;
  inputs: WorkItemInputs;
  controls: WorkItemDialogControls;
  /** 開いたまま、入力を空に戻した回数。 */
  emptied?: number;
  /** 付けている画像と、ファイルを運んでいる途中か。画像を付けられない画面では省く。 */
  images?: { readonly attached: AttachedImages; readonly dragging: boolean };
  /** 保存する関数。 */
  onSave: () => void;
};

type LayoutProps = WorkItemLayoutSource & {
  tabs: DescriptionTabs;
  errorId: (field: ErrorField) => string;
};

type Layout = Pick<
  Parameters<typeof FormDialog>[0],
  "composer" | "paper" | "footer" | "children"
> & { readonly sheets?: ReactNode };

// スマホの幅。題と説明を枠なしで書き、ほかの欄は、キーボードのすぐ上の札から選ぶ。
function usePhoneLayout({
  open,
  inputs,
  controls,
  emptied = 0,
  images,
  errorId,
}: LayoutProps): Layout {
  const { session, elements, values, questionLockedNote } = inputs;
  const composer = useComposer(`${session}-${emptied}`);
  return {
    composer: {
      showsDescription: false,
      actions: (
        <ComposerActions
          controls={controls}
          composer={composer}
          written={questionLockedNote === undefined}
          empty={values.title.trim() === ""}
          focusDescription={() => focusInput(elements.description)}
        />
      ),
    },
    footer: (
      <ComposerChips
        inputs={inputs}
        attached={images?.attached}
        onPress={composer.sheet.show}
        errorId={errorId}
      >
        <WorkItemDialogMessages
          key={`message-${session}`}
          controls={controls}
          className="pt-2.5"
        />
      </ComposerChips>
    ),
    children: (
      <WorkItemComposer inputs={inputs} errorId={errorId}>
        {images !== undefined && (
          <AttachedImagesList
            key={`images-${session}`}
            attached={images.attached}
          />
        )}
      </WorkItemComposer>
    ),
    sheets: <ComposerSheets open={open} composer={composer} inputs={inputs} />,
  };
}

// ほかの幅。1枚の紙のように書く窓にし、ほかの欄は、紙の下の札から選ぶ。
function usePaperLayout({
  tabs,
  inputs,
  controls,
  emptied = 0,
  images,
  errorId,
}: LayoutProps): Layout {
  const { session, values, questionLockedNote } = inputs;
  const { insertHeadings } = controls;
  // 押した「見出し」は、入れると消える。入れた説明が描かれてから、説明へ移る。
  const focusWritten = useFocusAfterRender(() => tabs.showTab("write"));
  // 開いている間に、説明を変えられない状態に変わっても、窓の高さは変えない。
  const [height, setHeight] = useState({
    session,
    fitsContent: questionLockedNote !== undefined,
  });
  if (height.session !== session) {
    setHeight({ session, fitsContent: questionLockedNote !== undefined });
  }
  return {
    paper: {
      showsDescription: false,
      fitsContent: height.fitsContent,
      actions: (
        <DescriptionSwitch
          tabs={tabs}
          show={
            questionLockedNote === undefined && values.description.trim() !== ""
          }
          session={session}
        />
      ),
    },
    footer: (
      <>
        <PaperChips inputs={inputs} errorId={errorId} emptied={emptied} />
        <WorkItemDialogFooter
          controls={controls}
          session={session}
          attached={images?.attached}
          empty={values.title.trim() === ""}
          onHeadings={
            insertHeadings === undefined
              ? undefined
              : () => {
                  insertHeadings();
                  focusWritten("description");
                }
          }
        />
      </>
    ),
    children: (
      <WorkItemPaper
        inputs={inputs}
        tabs={tabs}
        errorId={errorId}
        images={images}
      />
    ),
  };
}

/**
 * 幅に合う、入力の画面の中身とキー操作を組み立てる。ダイアログと、入力だけの画面が、それぞれの枠に入れる。
 *
 * @param source 中身の材料と、説明のタブ。
 * @returns 帯の操作(スマホの幅では `composer`、ほかの幅では `paper`)、本文、下端の行、枠の外に置く面 `sheets`、フォームの `onKeyDown`。
 */
export function useWorkItemLayout(
  source: WorkItemLayoutSource & { tabs: DescriptionTabs },
) {
  const { tabs, onSave, inputs } = source;
  const onPhone = usePhoneWidth();
  const id = useId();
  const layoutProps = {
    ...source,
    errorId: (field: ErrorField) => `${id}-${field}-error`,
  };
  const phone = usePhoneLayout(layoutProps);
  const paper = usePaperLayout(layoutProps);
  // 説明が空の間は、見せるものがないので、プレビューへ切り替えない。
  const written = inputs.values.description.trim() !== "";
  const onKeyDown = useFormShortcuts(
    onPhone || !written ? undefined : tabs,
    onSave,
  );
  // 幅が変わっても枠を作り直さないよう、使う側は枠を1つだけ置き、渡すものを替える。
  return { ...(onPhone ? phone : paper), onKeyDown };
}

/** 説明の切り替え(上の帯)と、入れ替わる面(本文)を結ぶ。2つは離れているので、枠ごと包む。 */
export function WorkItemTabs({
  tabs,
  children,
}: {
  tabs: DescriptionTabs;
  children: ReactNode;
}) {
  return (
    <Tabs
      value={tabs.tab}
      onValueChange={(next) => {
        if (next === "write" || next === "preview") tabs.setTab(next);
      }}
      className="contents"
    >
      {children}
    </Tabs>
  );
}
