import { type ReactNode, useId } from "react";

import { CopyableCode } from "@/client/components/copyable-code";
import { SettingGroup } from "@/client/components/setting-group";
import { SETTING_ROW_BELOW, SettingRow } from "@/client/components/setting-row";
import type { DataLocation } from "@/client/features/data-location/api/data-location-api";
import {
  describeDataLocation,
  type WorkspaceUsage,
} from "@/client/features/data-location/lib/data-location-text";

/**
 * 1つの置き場の行。名前と量を1行に並べ、その下に絶対パスを置く。
 *
 * 量は、右端に置く。「計測中」から値に替わっても、行の高さと名前の位置は動かない。
 * パスを持たない置き場(メモリの DB)は、パスの箱を置かない。
 * 量は読み上げの領域(`role="status"`)にする。測り終えて替わる値を、読み上げるため。
 * 読み上げは「データのフォルダ 4.4 GB」のように、名前を添える。見た目は、量だけである。
 */
function PlaceRow({
  name,
  description,
  amount,
  path,
}: {
  name: string;
  description: string;
  amount: string;
  path: string | null;
}) {
  return (
    <AmountRow
      name={name}
      description={description}
      amount={
        <p role="status">
          {/* 値だけが読まれないよう、何の量かを、見えない文で添える。 */}
          <span className="sr-only">{name} </span>
          {amount}
        </p>
      }
    >
      {path !== null && (
        <div className={SETTING_ROW_BELOW}>
          <CopyableCode key={path} code={path} className="pt-3" />
        </div>
      )}
    </AmountRow>
  );
}

function AmountRow({
  name,
  description,
  amount,
  children,
}: {
  name: string;
  description?: string;
  amount: ReactNode;
  children?: ReactNode;
}) {
  const titleId = useId();
  return (
    <SettingRow
      labelId={titleId}
      title={name}
      description={description}
      layout="inline"
    >
      <div className="text-sm text-muted-foreground tabular-nums">{amount}</div>
      {children}
    </SettingRow>
  );
}

/**
 * 設定の画面の「全般」のページの「データの場所」のまとまり。データベースとデータのフォルダの場所と量、ディスクの空きを出す。
 *
 * 場所とデータベースの量と空きは、すぐに出る。データのフォルダの量は、前に測れた値をすぐに出し、測り終えたら替える。
 * 前に測れた値がなければ、測り終えるまで「計測中」、測れなければ「不明」と出し、ほかの値は出したままにする。
 * 場所を移す手順は、ここには書かない(`docs/reference/data.md` の「置き場所を移す」)。
 * 測りの様子を持つ部品は、呼ぶ側(`LiveDataLocationGroup`)である。
 *
 * @param location サーバーが答えた場所と、データベースの量と、ディスクの空き。
 * @param usage データのフォルダの量の、測りの様子。
 * @param children 量の下に並べる行。データの量を減らす設定を、ほかの機能が置く。
 */
export function DataLocationGroup({
  location,
  usage,
  children,
}: {
  location: DataLocation;
  usage: WorkspaceUsage;
  children?: ReactNode;
}) {
  const text = describeDataLocation(location, usage);

  return (
    <SettingGroup title="データの場所">
      <PlaceRow
        name="データベース"
        description="タスクと設定があります。"
        amount={text.database.amount}
        path={text.database.path}
      />
      <PlaceRow
        name="データのフォルダ"
        description="リポジトリの複製と、実行の記録があります。"
        amount={text.workspace.amount}
        path={text.workspace.path}
      />
      <AmountRow name="ディスクの空き" amount={text.free} />
      {children}
    </SettingGroup>
  );
}
