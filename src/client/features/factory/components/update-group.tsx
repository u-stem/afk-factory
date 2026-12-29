import { useEffect, useRef } from "react";

import { SettingGroup } from "@/client/components/setting-group";
import { Button } from "@/client/components/ui/button";
import type { Factory } from "@/client/features/factory/api/factory-api";
import { AutoUpdateIntervalRow } from "@/client/features/factory/components/auto-update-interval-row";
import { AutoUpdateRow } from "@/client/features/factory/components/auto-update-row";
import { VersionRow } from "@/client/features/factory/components/version-row";
import { useFactorySwitch } from "@/client/features/factory/hooks/use-factory-switch";
import { useUpdateControl } from "@/client/features/factory/hooks/use-update-control";
import { useUpdateOutage } from "@/client/features/factory/hooks/use-update-outage";
import type { AutoUpdateIntervalChoice } from "@/client/features/factory/lib/auto-update-interval";
import {
  autoUpdateIntervalUnavailableReason,
  describeUpdate,
} from "@/client/features/factory/lib/update-text";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";

/**
 * 設定の「全般」のページの「更新」のまとまり。「バージョン」の行に「更新する」と「取り消す」を持たせ、その下に「自動で更新する」の行と「更新の間隔」の行を置く。
 *
 * 「自動で更新する」の入切は、「バージョン」の行の文(入っていれば「作業の合間に更新します」)と、「更新の間隔」を選べるかにも効く。
 * 押したらすぐ替わる見た目(`useFactorySwitch`)を、3つの行が同じに見る。
 *
 * 文と操作の決め方は `describeUpdate`、押したときの動きは `useUpdateControl`、サーバーが答えない間の見せ方は `useUpdateOutage` にある。
 * 「更新する」と「取り消す」は、同じボタンの名前だけを替える。待ちに入っても、フォーカスは、そのボタンに残る。
 * 更新が始まると、ボタンはなくなる。フォーカスを持っていたときは、見出しへ移す。フォーカスが、文書の外へ落ちないため。
 * 確認のダイアログは置かない。ボタンの名前が動詞で、押すことが同意である。待っている間は、取り消せる。
 *
 * @param version 動いているサーバーの版。
 * @param update ルートの loader が読んだ、更新の状態。
 * @param running 実行が進行中か。「更新する」の文に、終わってから更新することを添えるかを決める。
 * @param autoUpdate ルートの loader が読んだ、「自動で更新する」の設定。
 * @param autoUpdateIntervalHours ルートの loader が読んだ、「更新の間隔」の設定。
 */
export function UpdateGroup({
  version,
  update,
  running,
  autoUpdate,
  autoUpdateIntervalHours,
}: {
  version: Factory["version"];
  update: Factory["update"];
  running: boolean;
  autoUpdate: boolean;
  autoUpdateIntervalHours: AutoUpdateIntervalChoice;
}) {
  const { shown, act } = useUpdateControl(update, running);
  const outage = useUpdateOutage(shown.kind);
  const autoUpdateSwitch = useFactorySwitch(
    "autoUpdate",
    autoUpdate,
    "自動の更新を切り替えられませんでした。もう一度試してください。",
  );
  // 間隔を待ち終わる時刻が過ぎたら、読み直しがなくても、文から時刻を消すため。
  const now = useMinuteClock(true);
  const display = describeUpdate(shown, {
    running,
    outage,
    autoUpdate: autoUpdateSwitch.checked,
    now: new Date(now),
  });
  const { action } = display;

  const hadAction = useRef(false);
  useEffect(() => {
    if (hadAction.current && action === null) focusMainHeadingIfLost();
    hadAction.current = action !== null;
  }, [action]);

  return (
    <SettingGroup title="更新">
      <VersionRow
        version={version}
        display={display}
        action={
          action === null ? null : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={(event) => {
                // 2回目以降の押下は受けない。「更新する」を押した場所に、すぐ「取り消す」が出るので、
                // 続けて押した人が、始めたばかりの予約を、自分で取り消さないため。キーボードの操作は、1回目(detail が 0)である。
                if (event.detail > 1) return;
                void act(action);
              }}
            >
              {action === "start" ? "更新する" : "取り消す"}
            </Button>
          )
        }
      />
      <AutoUpdateRow
        checked={autoUpdateSwitch.checked}
        update={shown}
        onCheckedChange={(next) => void autoUpdateSwitch.setChecked(next)}
      />
      <AutoUpdateIntervalRow
        current={autoUpdateIntervalHours}
        unavailableReason={autoUpdateIntervalUnavailableReason(
          shown,
          autoUpdateSwitch.checked,
        )}
      />
    </SettingGroup>
  );
}
