import { useBackCloses } from "@/client/hooks/use-back-closes";

/** スマホの「戻る」で、開いている面を閉じる(`useBackCloses`)。`BackClosesSlot` に渡す。 */
export function BackCloses({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  useBackCloses(open ? 1 : 0, onClose);
  return null;
}
