// gh の答えの JSON から、形(キーと型)だけを取り出して、本物と偽物を比べる。値は持ち出さない。

const TYPE_NAMES = [
  "string",
  "number",
  "boolean",
  "null",
  "object",
  "array",
] as const;

type TypeName = (typeof TYPE_NAMES)[number];

/** パスごとの、現れた型。 */
export type Shape = ReadonlyMap<string, ReadonlySet<TypeName>>;

/** GraphQL の別名(`c0`、`p1`、`f3`)。番号を問わず同じキーにする。 */
export const ALIAS = /^[cpf]\d+$/;

function typeOf(value: unknown): TypeName {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  switch (typeof value) {
    case "string":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    default:
      return "object";
  }
}

function walk(
  value: unknown,
  path: string,
  into: Map<string, Set<TypeName>>,
): void {
  const types = into.get(path) ?? new Set<TypeName>();
  types.add(typeOf(value));
  into.set(path, types);
  if (Array.isArray(value)) {
    for (const item of value) walk(item, `${path}[]`, into);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  const entries = Object.entries(value);
  // `__typename` のある答えは、種類ごとに分ける。別の種類のキーを、欠けたキーと取り違えないためである。
  const typename = entries.find(([key]) => key === "__typename")?.[1];
  const prefix =
    typeof typename === "string" ? `${path}<${typename}>` : `${path}`;
  if (prefix !== path) {
    const kind = into.get(prefix) ?? new Set<TypeName>();
    kind.add("object");
    into.set(prefix, kind);
  }
  for (const [key, child] of entries) {
    walk(child, `${prefix}.${ALIAS.test(key) ? "<alias>" : key}`, into);
  }
}

/**
 * JSON の値の形を集める。
 *
 * @param values 同じ読み出しの答え。すべての答えの形を合わせる。
 */
export function shapeOf(values: readonly unknown[]): Shape {
  const into = new Map<string, Set<TypeName>>();
  for (const value of values) walk(value, "$", into);
  return into;
}

// パスの、1つ上のパスと、そこに要る型。最上位は undefined。
function parentOf(path: string): [string, TypeName] | undefined {
  if (path.endsWith("[]")) return [path.slice(0, -2), "array"];
  if (path.endsWith(">"))
    return [path.slice(0, path.lastIndexOf("<")), "object"];
  const dot = path.lastIndexOf(".");
  return dot === -1 ? undefined : [path.slice(0, dot), "object"];
}

/** 本物と偽物の形の違い。どれも、`$` から始まるパスの文である。 */
export type ShapeDiff = {
  /** null を除く型が、重ならないパス。偽の答えの誤りである。 */
  readonly types: readonly string[];
  /** 偽物だけにあるキー。 */
  readonly onlyFake: readonly string[];
  /** 本物にあって、偽物にないキー。 */
  readonly onlyReal: readonly string[];
  /** 片方だけで null になるパス。データのゆれでも起きる。 */
  readonly nullability: readonly string[];
  /** 片方の配列が空か、種類が現れず、比べられなかったパス。 */
  readonly unseen: readonly string[];
};

function concrete(types: ReadonlySet<TypeName>): TypeName[] {
  return [...types].filter((type) => type !== "null").toSorted();
}

/**
 * 本物と偽物の形を比べる。親が両方で同じ入れ物のときだけ、子のキーを比べる。
 *
 * @param real 本物の答えの形。
 * @param fake 偽の答えの形。
 */
export function diffShapes(real: Shape, fake: Shape): ShapeDiff {
  const types: string[] = [];
  const onlyFake: string[] = [];
  const onlyReal: string[] = [];
  const nullability: string[] = [];
  const unseen: string[] = [];
  const paths = [...new Set([...real.keys(), ...fake.keys()])].toSorted();
  for (const path of paths) {
    const parent = parentOf(path);
    if (
      parent !== undefined &&
      !(
        real.get(parent[0])?.has(parent[1]) &&
        fake.get(parent[0])?.has(parent[1])
      )
    ) {
      continue;
    }
    const realTypes = real.get(path);
    const fakeTypes = fake.get(path);
    if (realTypes === undefined || fakeTypes === undefined) {
      // 配列の要素と、種類の分かれは、データになければ現れない。
      if (path.endsWith("[]") || path.endsWith(">")) unseen.push(path);
      else (realTypes === undefined ? onlyFake : onlyReal).push(path);
      continue;
    }
    const [a, b] = [concrete(realTypes), concrete(fakeTypes)];
    if (a.length > 0 && b.length > 0 && !a.some((type) => b.includes(type))) {
      types.push(`${path} real=${a.join("|")} fake=${b.join("|")}`);
    } else if (realTypes.has("null") !== fakeTypes.has("null")) {
      nullability.push(
        `${path} real=${[...realTypes].toSorted().join("|")} fake=${[...fakeTypes].toSorted().join("|")}`,
      );
    }
  }
  return { types, onlyFake, onlyReal, nullability, unseen };
}
