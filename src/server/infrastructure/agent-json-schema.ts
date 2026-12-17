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
 * 頼む形に、変換や既定値を持つ schema は書けない(投げる)。読むときの変換と既定値は、読む側にだけ書く。
 * 対象は、`transform`、`pipe`、`preprocess`、`default`、`prefault`、`catch`、`lazy` である。
 * 入力側で JSON Schema を作ると、これらは入力側だけに置き換わり、出力側の制限が黙って消えるため。
 *
 * @param asked 頼む形。長さと件数の上限は、JSON Schema に載せたい形にだけ書く。
 * @returns `--json-schema` に渡す JSON の文字列。
 * @throws 頼む形に、変換や既定値を持つ schema が含まれるとき。
 */
export function toAgentJsonSchema(asked: z.ZodType): string {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(asked, {
    // 頼む形は、エージェントの答え(読む側の入力)の形である。入力側で書くと、plain な object が、余計な項目を許したままになる。
    io: "input",
    // 変換や既定値の検出は、zod が公開する `override` の呼び出しを使う。入れ子の欄、配列の要素、和の選択肢も、1つずつ渡される。
    override({ zodSchema, jsonSchema }) {
      const kind = SILENTLY_DROPPED.find(
        ([schemaClass]) => zodSchema instanceof schemaClass,
      );
      if (kind !== undefined) {
        throw new Error(
          `An asked schema must not contain ${kind[1]}; write it on the reader side.`,
        );
      }
      if (jsonSchema.type !== "integer") return;
      // 安全な整数の範囲と同じ値を、頼む形に明示した場合も、ここで落ちる。意味は同じなので、害はない。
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

// 入力側の JSON Schema で、黙って入力側だけに置き換わる schema の種類。`preprocess` と `transform` は `pipe` の一種である。
const SILENTLY_DROPPED = [
  [z.ZodPipe, "a pipe, a transform or a preprocess"],
  [z.ZodDefault, "a default"],
  [z.ZodPrefault, "a prefault"],
  [z.ZodCatch, "a catch"],
  [z.ZodLazy, "a lazy schema"],
] as const;
