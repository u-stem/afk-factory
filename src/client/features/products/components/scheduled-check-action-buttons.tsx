import {
  CheckIcon,
  type LucideIcon,
  PlayIcon,
  PowerIcon,
  PowerOffIcon,
  RotateCwIcon,
  Settings2Icon,
  Trash2Icon,
} from "lucide-react";

import { PageActionButtons } from "@/client/components/page-action-buttons";
import { useOnPhone } from "@/client/components/phone-mode";
import type { CheckActionControl } from "@/client/features/products/hooks/use-scheduled-check-actions";
import type { CheckAction } from "@/client/features/products/lib/scheduled-check-view";

/** 操作の名前。ボタンと、コマンドパレットが使う。 */
export const CHECK_ACTION_LABELS = {
  run: "今すぐ点検",
  configure: "設定",
  disable: "無効にする",
  enable: "有効にする",
  approve: "新しいコマンドを承認",
  recheck: "再確認",
  remove: "設定を削除",
} as const satisfies Record<CheckAction, string>;

/** 操作のアイコン。ボタンと、コマンドパレットが使う。 */
export const CHECK_ACTION_ICONS = {
  run: PlayIcon,
  configure: Settings2Icon,
  disable: PowerOffIcon,
  enable: PowerIcon,
  approve: CheckIcon,
  recheck: RotateCwIcon,
  remove: Trash2Icon,
} as const satisfies Record<CheckAction, LucideIcon>;

/**
 * 点検の詳細の、操作のボタンの並び。デバイスの入口は設定の変更を断るので、デバイスの画面では何も出さない。
 *
 * 実行している間は、「今すぐ点検」だけを、押せない「実行中」にする。設定と、無効にすることは、その間もできる。
 *
 * @param props.actions 操作。先頭が、主な操作である。
 * @param props.active 実行しているか、始まるのを待っているか。
 * @param props.floating 下に浮かせるか。
 */
export function CheckActionButtons({
  actions,
  control: { running, pending, start },
  active,
  floating = false,
}: {
  actions: readonly CheckAction[];
  control: CheckActionControl;
  active: boolean;
  floating?: boolean;
}) {
  if (useOnPhone()) return null;
  return (
    <PageActionButtons
      floating={floating}
      actions={actions.map((action, index) => {
        const executing = action === "run" && active;
        return {
          id: action,
          label: executing ? "実行中" : CHECK_ACTION_LABELS[action],
          icon: CHECK_ACTION_ICONS[action],
          primary: index === 0 && action !== "disable",
          busy: running === action,
          disabled: executing,
          pending: pending && running === action,
          ...(action === "run" && { pendingText: "開始しています" }),
          onPress: () => void start(action),
        };
      })}
    />
  );
}
