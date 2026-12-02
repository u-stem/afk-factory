import { useSyncExternalStore } from "react";
import { getAnnouncement, subscribeAnnouncement } from "@/client/lib/announcer";

/**
 * 画面の外の読み上げ領域。`announce` で伝えた文を、見た目には出さずに読み上げる。
 *
 * 領域は、伝える前から置いておく。後から現れた領域は、読み上げに届かないことがある。
 * 文は `key` を替えて差し替える。同じ文が続いても、読み上げ直されるようにするため。
 */
export function Announcer() {
  const announcement = useSyncExternalStore(
    subscribeAnnouncement,
    getAnnouncement,
  );
  return (
    <p role="status" className="sr-only">
      {announcement !== undefined && (
        <span key={announcement.id}>{announcement.message}</span>
      )}
    </p>
  );
}
