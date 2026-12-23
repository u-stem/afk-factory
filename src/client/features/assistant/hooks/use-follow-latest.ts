import { useLayoutEffect, useRef } from "react";

import type { Conversation } from "@/client/features/assistant/lib/conversation";
import { nextFollowing } from "@/client/features/assistant/lib/follow";

/**
 * 会話の枠を、流れる答えに合わせて下へ追う。利用者が上へ読み戻したら、追わない。次の質問では、また追う。
 *
 * @param conversation 今の会話。変わるたびに、追うなら終わりへ送る。
 * @returns 枠の `ref` に渡す `box` と、`onScroll` に渡す関数。
 */
export function useFollowLatest(conversation: Conversation) {
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const previousTop = useRef(0);
  const latestId = conversation.at(-1)?.id;

  useLayoutEffect(() => {
    following.current = true;
  }, [latestId]);

  useLayoutEffect(() => {
    const element = box.current;
    if (element !== null && following.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [conversation]);

  const onScroll = () => {
    const element = box.current;
    if (element === null) return;
    following.current = nextFollowing(
      following.current,
      previousTop.current,
      element,
    );
    previousTop.current = element.scrollTop;
  };

  return { box, onScroll };
}
