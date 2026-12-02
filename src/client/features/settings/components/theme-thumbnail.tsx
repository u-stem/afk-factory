import type { Theme, ThemePreference } from "@/client/lib/theme";
import { cn } from "@/client/lib/utils";

// 縮図は今のテーマに関係なく、そのテーマの色で描く。
const SURFACES: Record<
  Theme,
  { sidebar: string; main: string; line: string; button: string }
> = {
  light: {
    sidebar: "bg-neutral-100",
    main: "bg-white",
    line: "bg-neutral-200",
    button: "bg-(--primary-light)",
  },
  dark: {
    sidebar: "bg-neutral-800",
    main: "bg-neutral-900",
    line: "bg-neutral-700",
    button: "bg-(--primary-dark)",
  },
};

function Miniature({ theme, className }: { theme: Theme; className?: string }) {
  const surface = SURFACES[theme];
  return (
    <span
      className={cn(
        "absolute inset-0 grid grid-cols-[28%_1fr]",
        surface.sidebar,
        className,
      )}
    >
      <span className="flex flex-col gap-[9%] px-[12%] py-[14%]">
        <span className={cn("block h-[6%] rounded-[3px]", surface.line)} />
        <span
          className={cn("block h-[6%] w-[70%] rounded-[3px]", surface.line)}
        />
        <span
          className={cn("block h-[6%] w-[80%] rounded-[3px]", surface.line)}
        />
      </span>
      <span
        className={cn(
          "my-[6%] mr-[6%] flex flex-col gap-[9%] rounded-md p-[10%]",
          surface.main,
        )}
      >
        <span
          className={cn("block h-[9%] w-[55%] rounded-[3px]", surface.line)}
        />
        <span
          className={cn("block h-[6%] w-[85%] rounded-[3px]", surface.line)}
        />
        <span
          className={cn("block h-[6%] w-[70%] rounded-[3px]", surface.line)}
        />
        <span className={cn("block h-[14%] w-[38%] rounded", surface.button)} />
      </span>
    </span>
  );
}

/** テーマのカードに入れる、画面の縮図。「自動」はライトとダークを斜めに分けて描く。 */
export function ThemeThumbnail({
  preference,
}: {
  preference: ThemePreference;
}) {
  if (preference !== "system") return <Miniature theme={preference} />;
  return (
    <>
      <Miniature theme="light" />
      <Miniature
        theme="dark"
        className="[clip-path:polygon(62%_0,100%_0,100%_100%,38%_100%)]"
      />
    </>
  );
}
