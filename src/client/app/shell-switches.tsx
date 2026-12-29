import { createContext, type ReactNode, useContext } from "react";

import type { GithubSync } from "@/client/features/factory/hooks/use-github-sync";
import type { NotificationsSwitch } from "@/client/hooks/use-notifications";
import type { SwitchState } from "@/client/lib/switch-state";

/** 枠が持つ入切と操作のうち、画面も使うもの。 */
export type ShellSwitches = {
  /** 「スリープの防止」の入切。 */
  readonly keepAwake: SwitchState;
  /** 「Issue からの追加」の入切。 */
  readonly issueIntake: SwitchState;
  /** 「PR のレビュー」の入切。 */
  readonly pullRequestReview: SwitchState;
  /** 通知の入切。通知の API がないブラウザでは undefined。 */
  readonly notifications: NotificationsSwitch | undefined;
  /** ラベルを付けた Issue と PR の同期。タスクの全体の一覧の上の帯の「同期」が使う。 */
  readonly githubSync: GithubSync;
  /** 「自動進行」の入切。ファクトリーの状態を読めていなければ undefined。「メニュー」の画面が使う。 */
  readonly autoRun: SwitchState | undefined;
  /** 離席を始める。「メニュー」の画面が使う。 */
  readonly startAway: () => void;
  /** プロダクトを追加するダイアログを開く。追加できない画面(登録したデバイス)では undefined。「メニュー」の画面が使う。 */
  readonly addProduct: (() => void) | undefined;
  /** 一度も読めなかったプロダクトの一覧を、読み直す。「メニュー」の画面が使う。 */
  readonly retryProducts: () => void;
};

const ShellSwitchesContext = createContext<ShellSwitches | undefined>(
  undefined,
);

/**
 * 入切と操作を、アプリの枠から、画面へ渡す。画面を包むように置く。
 *
 * 入切は、コマンドパレットとサイドバーと、画面のスイッチの両方が使う。どちらから押しても見た目が同じになるよう、枠で1つだけ持つ。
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
 * 枠が持つ入切と操作を返す。`ShellSwitchesProvider` の内側でだけ使える。
 *
 * @returns 枠が持つ入切と操作。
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
