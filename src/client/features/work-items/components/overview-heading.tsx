import { UserRoundIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/client/lib/utils";

/** 人の番の印。設計の要点の見出しと、流れの図の段に付ける。語は、隣の文か読み上げの文が伝える。 */
export function YouMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex size-5 shrink-0 items-center justify-center rounded-full border border-tone-person-line bg-tone-person-fill text-tone-person",
        className,
      )}
    >
      <UserRoundIcon className="size-3" />
    </span>
  );
}

/**
 * 設計の要点と、説明の要点の、節の見出し。
 *
 * @param props `yours` は、読む人が決めるか、することの節か。人の番の印を付ける。
 */
export function OverviewHeading({
  id,
  yours = false,
  children,
}: {
  id?: string;
  yours?: boolean;
  children: ReactNode;
}) {
  return (
    <h3 id={id} className="flex items-center gap-2 text-base/6 font-semibold">
      {yours && <YouMark />}
      {children}
    </h3>
  );
}

/**
 * 設計の要点と、説明の要点の、1つの節。
 *
 * @param props `yours` は、読む人が決めるか、することの節か。
 */
export function OverviewSection({
  title,
  yours = false,
  children,
}: {
  title: string;
  yours?: boolean;
  children: ReactNode;
}) {
  return (
    <section>
      <OverviewHeading yours={yours}>{title}</OverviewHeading>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}
