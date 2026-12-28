import { useMediaQuery } from "@/client/hooks/use-media-query";

/**
 * スマホの幅(Tailwind の `md` 未満)のメディアクエリ。画面の下に帯(`BottomBar`)が出る幅と同じである。
 */
const PHONE_WIDTH_QUERY = "(width < 48rem)";

/**
 * スマホの幅かを返す。画面の大きさが変わると、描き直す。
 *
 * 見た目だけを替えるなら、CSS の `max-md:` を使う。描く部品そのものが替わるときに使う。
 */
export function usePhoneWidth(): boolean {
  return useMediaQuery(PHONE_WIDTH_QUERY);
}
