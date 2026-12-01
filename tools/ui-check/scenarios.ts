import { z } from "zod";
import { ACCENT_IDS, type AccentId, DEFAULT_ACCENT } from "@/client/lib/accent";
import type { Theme } from "@/client/lib/theme";

// 撮る画面、テーマ、幅の標準の一式。幅は広い画面とスマホ。
const PATHS = ["/", "/settings", "/nope"] as const;
const THEMES = ["light", "dark"] as const satisfies readonly Theme[];
const WIDTHS = [1280, 390] as const;

type Path = (typeof PATHS)[number];

/** 1 枚の撮影の条件。 */
export type Scenario = {
  path: Path;
  theme: Theme;
  accent: AccentId;
  width: number;
};

const filtersSchema = z.object({
  path: z.enum(PATHS).optional(),
  theme: z.enum(THEMES).optional(),
  accent: z.enum(ACCENT_IDS).optional(),
  // 320px はこのアプリが支える最小の幅(index.css の body の min-width)。
  width: z.coerce.number().int().min(320).max(3840).optional(),
});

/** コマンドの引数で指定された絞り込み。指定のない項目は絞らない。 */
export type Filters = z.infer<typeof filtersSchema>;

/**
 * コマンドの引数を検証し、絞り込みにする。
 *
 * @param values `parseArgs` が返した値。
 * @returns 検証済みの絞り込み。
 * @throws 不正な値があれば、理由を含む `Error`。
 */
export function parseFilters(values: Record<string, unknown>): Filters {
  const result = filtersSchema.safeParse(values);
  if (!result.success) {
    throw new Error(`Invalid options:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

function combine(
  paths: readonly Path[],
  themes: readonly Theme[],
  widths: readonly number[],
  accents: readonly AccentId[],
): Scenario[] {
  return paths.flatMap((path) =>
    themes.flatMap((theme) =>
      widths.flatMap((width) =>
        accents.map((accent) => ({ path, theme, accent, width })),
      ),
    ),
  );
}

/**
 * 撮影の組み合わせを作る。
 *
 * 色を指定しないときは、全画面を既定の色で撮り、設定画面だけ残りの色も撮る。
 *
 * @param filters 絞り込み。空なら標準の一式。
 * @returns 撮る順に並べた組み合わせ。重複はない。
 */
export function buildScenarios(filters: Filters): Scenario[] {
  const paths = filters.path === undefined ? PATHS : [filters.path];
  const themes = filters.theme === undefined ? THEMES : [filters.theme];
  const widths = filters.width === undefined ? WIDTHS : [filters.width];

  if (filters.accent !== undefined) {
    return combine(paths, themes, widths, [filters.accent]);
  }

  const base = combine(paths, themes, widths, [DEFAULT_ACCENT]);
  if (!paths.includes("/settings")) return base;

  // 色の一覧は、設定画面を 1 つの幅で撮れば足りる。
  const sweepWidth = filters.width ?? WIDTHS[0];
  const others = ACCENT_IDS.filter((accent) => accent !== DEFAULT_ACCENT);
  return [...base, ...combine(["/settings"], themes, [sweepWidth], others)];
}

/**
 * 撮影の条件から、画像のファイル名(拡張子なし)を作る。
 *
 * @param scenario 撮影の条件。
 * @returns `<画面>-<テーマ>-<色>-<幅>`。トップの画面は `home` と呼ぶ。
 */
export function scenarioName({ path, theme, accent, width }: Scenario): string {
  const page = path === "/" ? "home" : path.slice(1).replaceAll("/", "-");
  return `${page}-${theme}-${accent}-${width}`;
}
