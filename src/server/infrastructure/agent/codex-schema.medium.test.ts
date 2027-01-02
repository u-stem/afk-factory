import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { strictJsonSchema } from "@/server/infrastructure/agent/codex-schema";

const INFRASTRUCTURE = join(import.meta.dir, "..");

// 厳格な形で使える語。ほかの語を1つでも渡すと、API が起動ごと断る。
// https://developers.openai.com/api/docs/guides/structured-outputs の「Supported schemas」から写した(2027-01-02)。
const SUPPORTED = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "enum",
  "const",
  "anyOf",
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "multipleOf",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minItems",
  "maxItems",
]);

// 厳格な形で受けられない所を、場所の名前で返す。`properties` の中は、項目の名前なので、語とみなさない。
function looseParts(schema: unknown, path: string): string[] {
  if (Array.isArray(schema)) {
    return schema.flatMap((part, index) =>
      looseParts(part, `${path}[${index}]`),
    );
  }
  if (typeof schema !== "object" || schema === null) return [];
  const words = new Map<string, unknown>(Object.entries(schema));
  const fields = Object.entries(words.get("properties") ?? {});
  const closed =
    words.get("type") !== "object" ||
    (words.get("additionalProperties") === false &&
      JSON.stringify(words.get("required")) ===
        JSON.stringify(fields.map(([name]) => name)));
  return [
    ...(closed ? [] : [path]),
    ...Array.from(words).flatMap(([word, part]) => {
      const at = `${path}.${word}`;
      if (!SUPPORTED.has(word)) return [at];
      if (word === "properties") {
        return fields.flatMap(([name, field]) =>
          looseParts(field, `${at}.${name}`),
        );
      }
      return word === "items" || word === "anyOf" ? looseParts(part, at) : [];
    }),
  ];
}

// 書き出した値の中から、JSON Schema の文字列を、場所の名前と組で返す。
function schemasIn(value: unknown, path: string): [string, string][] {
  if (typeof value === "string") {
    return value.startsWith('{"') ? [[path, value]] : [];
  }
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([name, part]) =>
    schemasIn(part, `${path}.${name}`),
  );
}

// 渡す形のうち、厳格な形で受けられない所。いちばん外側は、object で、和ではないことも要る。
function problemsOf([path, jsonSchema]: [string, string]): string[] {
  const schema: unknown = JSON.parse(strictJsonSchema(jsonSchema));
  const root = new Map<string, unknown>(Object.entries(schema ?? {}));
  const closed = root.get("type") === "object" && !root.has("anyOf");
  return [
    ...(closed ? [] : [`${path} is no object at the root`]),
    ...looseParts(schema, path),
  ];
}

// 頼む形を作る1つのファイル。`calls` は、形を作る呼び出しの数、`forms` は、書き出した形。
type FormFile = {
  readonly file: string;
  readonly calls: number;
  readonly forms: readonly [string, string][];
};

// 形を足した人が、ここに書き足さなくても、確かめる対象に入る。
async function formFiles(): Promise<readonly FormFile[]> {
  const files: FormFile[] = [];
  for await (const file of new Bun.Glob("**/*.ts").scan(INFRASTRUCTURE)) {
    if (file.includes(".test.")) continue;
    const path = join(INFRASTRUCTURE, file);
    const source = await Bun.file(path).text();
    const calls = Array.from(
      source.matchAll(/(?<!function )toAgentJsonSchema\(/gu),
    ).length;
    if (calls === 0) continue;
    files.push({ file, calls, forms: schemasIn(await import(path), file) });
  }
  return files;
}

describe("the forms that an agent is asked for", () => {
  test("all keep to the strict form", async () => {
    const forms = (await formFiles()).flatMap((file) => file.forms);
    expect(forms.flatMap(problemsOf)).toEqual([]);
  });

  // 書き出していない形は、上のテストから見えない。
  test("are all exported by the file that makes them", async () => {
    const files = await formFiles();
    expect(files.map(({ file, forms }) => [file, forms.length])).toEqual(
      files.map(({ file, calls }) => [file, calls]),
    );
  });

  // 探す名前が変わると、上の2つは、空の一覧を比べて通ってしまう。
  test("are found at all", async () => {
    expect(await formFiles()).not.toEqual([]);
  });
});
