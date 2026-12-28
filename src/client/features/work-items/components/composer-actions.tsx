import {
  EyeIcon,
  HeadingIcon,
  ListPlusIcon,
  SearchCheckIcon,
  Trash2Icon,
} from "lucide-react";

import { SaveButton } from "@/client/components/form-feedback";
import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import type { Composer } from "@/client/features/work-items/hooks/use-composer";
import { READINESS_TEXTS } from "@/client/features/work-items/lib/readiness-check";
import type { WorkItemDialogControls } from "@/client/features/work-items/lib/work-item-dialog-controls";

type MenuActions = Parameters<typeof MoreActionsMenu>[0]["actions"];

/**
 * スマホの入力の画面の、上の帯の右に並べる操作。「…」と、塗った「追加」か「保存」を置く。
 *
 * ふだん使わない操作は、「…」に入れる。パソコンの下端の行にある操作は、どれもここで選べる。
 *
 * @param controls 保存、確かめ、破棄、続けて追加の状態と操作。
 * @param composer 画面の状態。プレビューと、見出しを入れる操作に使う。
 * @param written 説明を書ける画面か。変えられないタスクの編集では、説明の操作を出さない。
 * @param empty 題がまだ空か。保存のボタンを、押せない見た目にする。押すと、題の下に理由が出る。
 * @param focusDescription 説明の欄へフォーカスを移す関数。
 */
export function ComposerActions({
  controls,
  composer,
  written,
  empty,
  focusDescription,
}: {
  controls: WorkItemDialogControls;
  composer: Composer;
  written: boolean;
  empty: boolean;
  focusDescription: () => void;
}) {
  const { readiness, keepAdding, discard, save } = controls;
  const { insertTemplate } = composer;
  const actions: MenuActions = [
    ...(written
      ? [
          {
            id: "preview",
            label: "プレビュー",
            icon: EyeIcon,
            afterClose: true,
            onSelect: () => composer.preview.onOpenChange(true),
          },
        ]
      : []),
    ...(written && controls.offersTemplate && insertTemplate !== undefined
      ? [
          {
            id: "template",
            label: "見出しを入れる",
            icon: HeadingIcon,
            onSelect: insertTemplate,
            focusAfterClose: focusDescription,
          },
        ]
      : []),
    ...(readiness === undefined
      ? []
      : [
          {
            id: "readiness",
            label: READINESS_TEXTS.button,
            icon: SearchCheckIcon,
            onSelect: readiness.check,
          },
        ]),
    ...(keepAdding === undefined
      ? []
      : [
          {
            id: "keep-adding",
            label: "続けて追加",
            icon: ListPlusIcon,
            checked: keepAdding.checked,
            onSelect: () => keepAdding.onChange(!keepAdding.checked),
          },
        ]),
    // 保存の途中は、捨てられない。
    ...(discard.visible && !save.saving
      ? [
          {
            id: "discard",
            label: "破棄",
            icon: Trash2Icon,
            destructive: true,
            afterClose: true,
            onSelect: discard.onDiscard,
          },
        ]
      : []),
  ];
  return (
    <>
      {actions.length > 0 && (
        <MoreActionsMenu
          label="その他の操作"
          roundOnPhone
          pending={readiness?.pending === true}
          actions={actions}
        />
      )}
      <SaveButton
        label={save.label}
        saving={save.saving}
        pending={save.pending}
        disabled={empty}
        showShortcut={false}
        className="h-11 rounded-full px-5 text-base font-semibold"
      />
    </>
  );
}
