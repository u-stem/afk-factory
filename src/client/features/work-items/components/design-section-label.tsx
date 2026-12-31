import type { ReactNode } from "react";

import { OverviewHeading } from "@/client/features/work-items/components/overview-heading";

/**
 * 設計の中の、節の名前。文字を小さく、薄くして、本文と見分ける。
 *
 * @param props `prominent` は、設計の要点と並べて出す節か。要点の節と同じ見出しにする。
 */
export function DesignSectionLabel({
  prominent = false,
  children,
}: {
  prominent?: boolean;
  children: ReactNode;
}) {
  return prominent ? (
    <OverviewHeading>{children}</OverviewHeading>
  ) : (
    <p className="text-xs text-muted-foreground">{children}</p>
  );
}
