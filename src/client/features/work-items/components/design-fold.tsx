import type { ReactNode } from "react";

import { FoldRow } from "@/client/features/work-items/components/fold-row";
import type {
  DesignDisclosure,
  DisclosureKey,
} from "@/client/features/work-items/hooks/use-design-disclosure";

/**
 * 設計の中の、押すと下に中身を開く1行。畳んだ反論と、設計の全文が使う。
 *
 * @param props `name` は、開閉する所の名前。`disclosure` は、設計の中の開閉(`useDesignDisclosure`)。
 */
export function DesignFold({
  name,
  text,
  disclosure,
  children,
}: {
  name: DisclosureKey;
  text: string;
  disclosure: DesignDisclosure;
  children: ReactNode;
}) {
  return (
    <FoldRow
      text={text}
      open={disclosure.isOpen(name)}
      bodyId={disclosure.bodyIdOf(name)}
      onToggle={disclosure.toggleOf(name)}
    >
      {children}
    </FoldRow>
  );
}
