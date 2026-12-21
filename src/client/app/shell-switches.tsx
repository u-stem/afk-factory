import { createContext, type ReactNode, useContext } from "react";

import type { GithubSync } from "@/client/features/factory/hooks/use-github-sync";
import type { NotificationsSwitch } from "@/client/hooks/use-notifications";
import type { SwitchState } from "@/client/lib/switch-state";

/** 枠が持つ入切と同期のうち、画面も使うもの。 */
export type ShellSwitches = {
  /** 「スリープの防止」の入切。 */
  readonly keepAwake: SwitchState;
  /** 「Issue からの追加」の入切。 */
  readonly issueIntake: SwitchState;
  /** 「PR のレビュー」の入切。 */
  readonly pullRequestReview: SwitchState;
  /** 通知の入切。通知の API がないブラウザでは undefined。 */
  readonly notifications: NotificationsSwitch | undefined;
  /** ラベルを付けた Issue と PR の同期。作業項目の全体の一覧の上の帯の「同期」が使う。 */
  readonly githubSync: GithubSync;
};

const ShellSwitchesContext = createContext<ShellSwitches | undefined>(
  undefined,
);

/**
 * 設定の入切を、アプリの枠から、設定の画面のページへ渡す。画面を包むように置く。
 *
 * 入切は、コマンドパレットと、設定の画面のスイッチの両方が使う。どちらから押しても見た目が同じになるよう、枠で1つだけ持つ。
 * 機能どうしは import しないので、ルーターが、ここから受け取ったものを機能の部品へ渡す。
 */
export function ShellSwitchesProvider({
  value,
  children,
}: {
  value: ShellSwitches;
  children: ReactNode;
}) {
  return <ShellSwitchesContext value={value}>{children}</ShellSwitchesContext>;
}

/**
 * 枠が持つ設定の入切を返す。`ShellSwitchesProvider` の内側でだけ使える。
 *
 * @returns 枠が持つ入切。
 */
export function useShellSwitches(): ShellSwitches {
  const switches = useContext(ShellSwitchesContext);
  if (switches === undefined) {
    throw new Error(
      "useShellSwitches must be used inside ShellSwitchesProvider",
    );
  }
  return switches;
}
