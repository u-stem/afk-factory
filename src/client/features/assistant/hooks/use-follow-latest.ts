import { useEffect, useLayoutEffect, useRef } from "react";

import type { Conversation } from "@/client/features/assistant/lib/conversation";
import { nextFollowing } from "@/client/features/assistant/lib/follow";

/**
 * 会話の枠を、流れる答えと、枠の高さの変化に合わせて下へ追う。利用者が上へ読み戻したら、追わない。次の質問では、また追う。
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

  const showLatest = () => {
    const element = box.current;
    if (element !== null && following.current) {
      element.scrollTop = element.scrollHeight;
    }
  };
  useLayoutEffect(showLatest, [conversation]);

  // 枠が縮んだときも、終わりを見せ続ける。スマホのキーボードが出ると、会話の最後が入力欄の裏に隠れるため。
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    const observer = new ResizeObserver(showLatest);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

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
