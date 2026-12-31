import { z } from "zod";

import type { DesignOverviewFormat } from "@/server/application/ports/design-overview-format";
import { QUESTION_SIZES } from "@/server/domain/asked-question";
import { TURN_TIMINGS } from "@/server/domain/design-decision";
import {
  DESIGN_OVERVIEW_SIZES as SIZES,
  FILE_CHANGES,
  FLOW_ACTORS,
  OVERVIEW_QUESTIONS_MAX,
  type RecordedOverview,
} from "@/server/domain/design-overview";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";
import { ASKED_QUESTION } from "@/server/infrastructure/asked-question-format";

// 頼む長さの1.5倍まで受け取る。文が1つ少し長いだけで、1ページごと失わないようにするためである。
const line = (asked: number) =>
  z
    .string()
    .min(1)
    .max(Math.ceil(asked * 1.5));

const drawn = { title: line(SIZES.title), omits: z.boolean() };

const figure = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("sample"),
    ...drawn,
    lines: z
      .array(
        z.strictObject({
          text: z.string().max(SIZES.line),
          added: z.boolean(),
        }),
      )
      .min(1)
      .max(SIZES.lines),
  }),
  z.strictObject({
    kind: z.literal("files"),
    ...drawn,
    items: z
      .array(
        z.strictObject({
          path: line(SIZES.path),
          change: z.enum(FILE_CHANGES),
          note: line(SIZES.cell),
        }),
      )
      .min(1)
      .max(SIZES.files),
  }),
  z.strictObject({
    kind: z.literal("flow"),
    ...drawn,
    trunk: z
      .array(
        z.strictObject({
          text: line(SIZES.step),
          by: z.enum(FLOW_ACTORS),
          added: z.boolean(),
        }),
      )
      .min(1)
      .max(SIZES.trunk),
    branches: z
      .array(
        z.strictObject({ when: line(SIZES.when), action: line(SIZES.action) }),
      )
      .max(SIZES.branches),
  }),
  z.strictObject({
    kind: z.literal("table"),
    ...drawn,
    head: z.array(line(SIZES.head)).min(2).max(SIZES.columns),
    rows: z
      .array(
        z.strictObject({
          cells: z.array(line(SIZES.cell)).min(2).max(SIZES.columns),
          added: z.boolean(),
        }),
      )
      .min(1)
      .max(SIZES.rows),
  }),
]);

const question = ASKED_QUESTION.extend({
  points: z.array(z.int()).min(1),
  when: z.strictObject({ question: z.int(), option: z.int() }).nullable(),
  redoOptions: z.array(z.int()).max(QUESTION_SIZES.options),
});

const changeText = z.strictObject({ text: line(SIZES.change) });

// 件数と長さの上限は、頼む形に書く。上限を超える答えは、決まった形でないものとして扱う。
// 点と選択肢の番号の範囲と、図が設計どおりかは、頼む形では比べられない。読む側(`readOverview`)が、合わないものを落とす。
// 欄は、画面で上から読まれる順に並べる。
const asked = z.strictObject({
  headline: line(SIZES.headline),
  reason: line(SIZES.reason).nullable(),
  irreversible: z.array(line(SIZES.warning)).max(SIZES.irreversible),
  change: changeText.extend({ figure: figure.nullable() }),
  cautions: z.array(line(SIZES.warning)).max(SIZES.cautions),
  rollback: line(SIZES.warning).nullable(),
  questions: z.array(question).max(OVERVIEW_QUESTIONS_MAX),
  yourTurn: z
    .array(z.strictObject({ at: z.enum(TURN_TIMINGS), text: line(SIZES.item) }))
    .max(SIZES.yourTurn),
  notDoing: z.array(line(SIZES.item)).max(SIZES.notDoing),
  alternatives: z
    .array(
      z.strictObject({
        option: line(SIZES.option),
        reason: line(SIZES.optionReason),
      }),
    )
    .max(SIZES.alternatives),
});

// 画面のモックアップがある設計に頼む形。図の欄がない。
// 「モックアップがあれば図は要らない」と頼んでも、欄があると、いつも図が付いたためである。
const askedWithMockup = asked.extend({ change: changeText });

// 保存した要点の形。問いは、点と場合の番号ではなく、その文を持つ。
// 取り返しがつかないことと、人がすることは、設計の文をそのまま持つことがあるので(`readOverview`)、頼む長さより長くてよい。
const stored = asked.extend({
  irreversible: z.array(z.string().min(1)).max(SIZES.irreversible),
  yourTurn: z
    .array(
      z.strictObject({ at: z.enum(TURN_TIMINGS), text: z.string().min(1) }),
    )
    .max(SIZES.yourTurn),
  questions: z.array(
    question.extend({
      points: z.array(z.string()),
      when: z
        .strictObject({ question: z.string(), option: z.string() })
        .nullable(),
    }),
  ),
  requirementPoints: z.array(z.string()),
});

/** 設計の要点の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。 */
export const DESIGN_OVERVIEW_FORMAT: DesignOverviewFormat = {
  jsonSchema: toAgentJsonSchema(asked),
  jsonSchemaWithMockup: toAgentJsonSchema(askedWithMockup),
  parse(value) {
    return asked.safeParse(value).data ?? askedWithMockup.safeParse(value).data;
  },
};

/**
 * 保存した要点を読み戻す。
 *
 * @param text 列の値。
 * @returns 要点。JSON でないか、形が合わなければ undefined。画面は、設計の全文を見せる。
 */
export function parseStoredOverview(
  text: string | null,
): RecordedOverview | undefined {
  try {
    return stored.safeParse(JSON.parse(text ?? "null")).data;
  } catch {
    return undefined;
  }
}
