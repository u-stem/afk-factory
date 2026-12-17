import { z } from "zod";

/**
 * エージェントに頼む答えの形から、`--json-schema` に渡す文字列を作る。
 *
 * 形ごとに、頼む形(asked)を zod で1つだけ書く。
 * 結果を読む schema は、頼む形から派生させる(`extend`、欄ごとの上書き)。
 * 頼む形と読む形の差は、読む側の上書きだけに現れる。差は、意図したものだけを残す。
 * 欄を足すと、読む側の型が変わる。上書きし忘れた欄は、頼んだとおりに厳しく読む。
 *
 * 次の3点を、ここで1か所に決める。
 * - 方言の印(`$schema`)は付けない。手書きのころから、CLI に渡していない。
 * - 整数の下限と上限(安全な整数の範囲)は付けない。頼む整数を、範囲で縛らない。
 * - 余計な項目を断る(`additionalProperties: false`)のは、`z.strictObject` を使った所だけにする。
 *
 * 頼む形に、`transform` と `default` は書かない。読むときの変換と既定値は、読む側にだけ書く。
 *
 * @param asked 頼む形。長さと件数の上限は、JSON Schema に載せたい形にだけ書く。
 * @returns `--json-schema` に渡す JSON の文字列。
 */
export function toAgentJsonSchema(asked: z.ZodType): string {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(asked, {
    // 頼む形は、エージェントの答え(読む側の入力)の形である。入力側で書くと、plain な object が、余計な項目を許したままになる。
    io: "input",
    override({ jsonSchema }) {
      if (jsonSchema.type !== "integer") return;
      if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) {
        delete jsonSchema.minimum;
      }
      if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) {
        delete jsonSchema.maximum;
      }
    },
  });
  return JSON.stringify(schema);
}
