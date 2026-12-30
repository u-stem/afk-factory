import { type ReactNode, useId, useState } from "react";

import { FormDialog } from "@/client/components/form-dialog";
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
import { focusInput } from "@/client/features/work-items/hooks/use-form-elements";
import { useFormShortcuts } from "@/client/features/work-items/hooks/use-form-shortcuts";
import type { useWorkItemDialogLifecycle } from "@/client/features/work-items/hooks/use-work-item-dialog-lifecycle";
import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import type { WorkItemDialogControls } from "@/client/features/work-items/lib/work-item-dialog-controls";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";

type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  showsDescription?: boolean;
  lifecycle: ReturnType<typeof useWorkItemDialogLifecycle>;
  inputs: WorkItemInputs;
  controls: WorkItemDialogControls;
  emptied?: number;
  images?: { readonly attached: AttachedImages; readonly dragging: boolean };
  losesInput: boolean;
  onSave: () => void;
};

/** 幅ごとの形に渡すもの。 */
type LayoutProps = DialogProps & {
  errorId: (field: ErrorField) => string;
};

type Layout = Pick<
  Parameters<typeof FormDialog>[0],
  "composer" | "paper" | "footer" | "children"
> & { readonly sheets?: ReactNode };

// スマホの幅。題と説明を枠なしで書き、ほかの欄は、キーボードのすぐ上の札から選ぶ。
function usePhoneLayout({
  open,
  showsDescription = false,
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
      showsDescription,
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
  showsDescription = false,
  lifecycle: { tabs },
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
      showsDescription,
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
 * タスクの追加と編集のダイアログの、共有する枠と中身。入力の値と、保存の決まりは、使う側が持つ。
 *
 * どの幅でも、題と説明を、枠なしで、1枚の紙のように書く。ほかの欄は、下に並ぶ札から選ぶ。
 * スマホの幅では、画面いっぱいに広げ、札からは、下から出る面を開く。ほかの幅では、窓にして、札の隣にメニューを開く。
 * どちらも同じ入力を受けるので、開いたまま幅が変わっても、書いた内容は残る。
 *
 * @param description 見出しの下の文。
 * @param showsDescription その文を見せるか。書く人が知らないこと(元にした提案など)を言うときに見せ、ほかでは、読み上げだけに残す。
 * @param emptied 開いたまま、入力を空に戻した回数。
 * @param images 付けている画像と、ファイルを運んでいる途中か。画像を付けられないダイアログでは省く。
 * @param losesInput 閉じると消える書きかけがあるか(`FormDialog`)。
 * @param onSave 保存する関数。
 */
export function WorkItemDialog(props: DialogProps) {
  const {
    open,
    onOpenChange,
    title,
    description,
    lifecycle,
    losesInput,
    onSave,
  } = props;
  const { tabs, dialogProps } = lifecycle;
  const onPhone = usePhoneWidth();
  const id = useId();
  const layoutProps = {
    ...props,
    errorId: (field: ErrorField) => `${id}-${field}-error`,
  };
  const phone = usePhoneLayout(layoutProps);
  const paper = usePaperLayout(layoutProps);
  // 幅が変わっても枠を作り直さないよう、枠は1つだけ置き、渡すものを替える。
  const { sheets, ...layout } = onPhone ? phone : paper;
  // 説明が空の間は、見せるものがないので、プレビューへ切り替えない。
  const written = props.inputs.values.description.trim() !== "";
  const onKeyDown = useFormShortcuts(
    onPhone || !written ? undefined : tabs,
    onSave,
  );
  return (
    // 切り替え(上の帯)と、入れ替わる面(本文)が離れているので、枠ごと包む。
    <Tabs
      value={tabs.tab}
      onValueChange={(next) => {
        if (next === "write" || next === "preview") tabs.setTab(next);
      }}
      className="contents"
    >
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={description}
        {...dialogProps}
        losesInput={losesInput}
        onSubmit={onSave}
        onKeyDown={onKeyDown}
        {...layout}
      />
      {sheets}
    </Tabs>
  );
}
