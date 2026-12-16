import { CircleAlertIcon, CircleXIcon } from "lucide-react";

import type { LaunchNote } from "@/client/features/work-items/lib/launch-calls";

/**
 * 作業ログの区切りの終わりに出す、起動の一言。
 *
 * 形は、エラーで終わった起動の知らせ(「エラーで終了」)と同じ。アイコンと文字を並べ、色だけで伝えない。
 * 失敗した呼び出しは、エラーの色で書く。文脈が上限に近いことは、エラーではないので、控えめな色で書く。
 * アイコンは、どちらも円の形で、同じ大きさにそろえる(失敗は ⊗、文脈は円の中の感嘆符)。
 *
 * @param note 一言(`launchCallsViewOf` の `notes`)。
 */
export function LaunchNoteView({ note }: { note: LaunchNote }) {
  const failed = note.kind === "failed_calls";
  const Icon = failed ? CircleXIcon : CircleAlertIcon;
  return (
    <p
      className={
        failed
          ? "flex items-center gap-1.5 text-[13px] text-destructive"
          : "flex items-center gap-1.5 text-[13px] text-muted-foreground"
      }
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>{note.text}</span>
    </p>
  );
}
