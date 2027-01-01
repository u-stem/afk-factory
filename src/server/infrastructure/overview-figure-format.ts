import { z } from "zod";

import {
  FIGURE_SIZES as SIZES,
  FLOW_ACTORS,
} from "@/server/domain/overview-figure";

/**
 * エージェントに書かせる1行の形。頼む長さの1.5倍まで受け取る。文が1つ少し長いだけで、全部を失わないようにするためである。
 *
 * @param asked 頼む長さ(コードポイントの数)。
 * @returns 空の文と、緩めた上限を超える文を断る形。
 */
export const line = (asked: number) =>
  z
    .string()
    .min(1)
    .max(Math.ceil(asked * 1.5));

/** どの図にもある欄。 */
export const FIGURE_CAPTION = { title: line(SIZES.title), omits: z.boolean() };

/** 流れの段。 */
export const FLOW_STEP = z.strictObject({
  text: line(SIZES.step),
  by: z.enum(FLOW_ACTORS),
});

/** 表の行。列の数が見出しと同じかは、頼む形では比べられない。読む側(`tidyTable`)が、合わない行を落とす。 */
export const TABLE_ROW = z.strictObject({
  cells: z.array(line(SIZES.cell)).min(2).max(SIZES.columns),
});

/**
 * 流れの図の形。
 *
 * @param step 段の形。
 * @returns 段と枝の件数を、頼む上限までにした形。
 */
export const flowFigure = <Step extends z.ZodType>(step: Step) =>
  z.strictObject({
    kind: z.literal("flow"),
    ...FIGURE_CAPTION,
    trunk: z.array(step).min(1).max(SIZES.trunk),
    branches: z
      .array(
        z.strictObject({ when: line(SIZES.when), action: line(SIZES.action) }),
      )
      .max(SIZES.branches),
  });

/**
 * 表の図の形。
 *
 * @param row 行の形。
 * @returns 列と行の件数を、頼む上限までにした形。
 */
export const tableFigure = <Row extends z.ZodType>(row: Row) =>
  z.strictObject({
    kind: z.literal("table"),
    ...FIGURE_CAPTION,
    head: z.array(line(SIZES.head)).min(2).max(SIZES.columns),
    rows: z.array(row).min(1).max(SIZES.rows),
  });
