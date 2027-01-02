import type { ReactNode } from "react";

import { FormDialog } from "@/client/components/form-dialog";
import {
  useWorkItemLayout,
  type WorkItemLayoutSource,
  WorkItemTabs,
} from "@/client/features/work-items/components/work-item-layout";
import type { useWorkItemDialogLifecycle } from "@/client/features/work-items/hooks/use-work-item-dialog-lifecycle";

type DialogProps = WorkItemLayoutSource & {
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  lifecycle: ReturnType<typeof useWorkItemDialogLifecycle>;
};

/**
 * タスクの追加と編集のダイアログの、共有する枠と中身。入力の値と、保存の決まりは、使う側が持つ。
 *
 * どの幅でも、題と説明を、枠なしで、1枚の紙のように書く。ほかの欄は、下に並ぶ札から選ぶ。
 * スマホの幅では、画面いっぱいに広げ、札からは、下から出る面を開く。ほかの幅では、窓にして、札の隣にメニューを開く。
 * どちらも同じ入力を受けるので、開いたまま幅が変わっても、書いた内容は残る。
 *
 * @param description ダイアログの説明。読み上げだけが使い、画面には出さない。
 */
export function WorkItemDialog(props: DialogProps) {
  const { open, onOpenChange, title, description, lifecycle, onSave } = props;
  const { tabs, dialogProps } = lifecycle;
  const { sheets, ...layout } = useWorkItemLayout({ ...props, tabs });
  return (
    <WorkItemTabs tabs={tabs}>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={description}
        {...dialogProps}
        losesInput={false}
        onSubmit={onSave}
        {...layout}
      />
      {sheets}
    </WorkItemTabs>
  );
}
