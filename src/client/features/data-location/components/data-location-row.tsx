import { useId } from "react";

import { CopyableCode } from "@/client/components/copyable-code";
import { SettingRow } from "@/client/components/setting-row";
import type { DataLocation } from "@/client/features/data-location/api/data-location-api";
import {
  describeDataLocation,
  type WorkspaceUsage,
} from "@/client/features/data-location/lib/data-location-text";

/**
 * 1つの置き場の、名前と量を1行に並べ、その下に絶対パスを置く。
 *
 * 量は、右に寄せて並べる。「計測中」から値に替わっても、行の高さと名前の位置は動かない。
 * パスを持たない置き場(メモリの DB)は、パスの箱を置かない。
 * 量は読み上げの領域(`role="status"`)にする。測り終えて替わる値を、読み上げるため。
 * 読み上げは「データのフォルダ 4.4 GB」のように、名前を添える。見た目は、量だけである。
 */
function Place({
  name,
  amount,
  path,
}: {
  name: string;
  amount: string;
  path: string | null;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium">{name}</p>
        <p role="status" className="text-sm text-muted-foreground tabular-nums">
          {/* 値だけが読まれないよう、何の量かを、見えない文で添える。 */}
          <span className="sr-only">{name} </span>
          {amount}
        </p>
      </div>
      {path !== null && (
        <CopyableCode key={path} code={path} className="pt-2" />
      )}
    </div>
  );
}

/**
 * 設定の画面の「全般」のページの「データの場所」の行。データベースとデータのフォルダの場所と量、ディスクの空きを出す。
 *
 * 場所とデータベースの量と空きは、すぐに出る。データのフォルダの量は、測り終えるまで「計測中」と出す。
 * 測れなければ「不明」と出し、ほかの値は出したままにする。
 * 場所を移す手順は、ここには書かない(`docs/reference/data.md` の「置き場所を移す」)。
 * 測りの様子を持つ部品は、呼ぶ側(`LiveDataLocationRow`)である。
 *
 * @param location サーバーが答えた場所と、データベースの量と、ディスクの空き。
 * @param usage データのフォルダの量の、測りの様子。
 */
export function DataLocationRow({
  location,
  usage,
}: {
  location: DataLocation;
  usage: WorkspaceUsage;
}) {
  const titleId = useId();
  const text = describeDataLocation(location, usage);

  return (
    <SettingRow
      labelId={titleId}
      title="データの場所"
      description="作業項目と設定はデータベースに、リポジトリの複製と実行の記録はデータのフォルダにあります。"
    >
      <div className="min-w-0 space-y-5">
        <Place
          name="データベース"
          amount={text.database.amount}
          path={text.database.path}
        />
        <Place
          name="データのフォルダ"
          amount={text.workspace.amount}
          path={text.workspace.path}
        />
        <p className="text-[13px] text-muted-foreground">
          ディスクの空き <span className="tabular-nums">{text.free}</span>
        </p>
      </div>
    </SettingRow>
  );
}
