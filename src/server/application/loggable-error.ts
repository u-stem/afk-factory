// 例外のうち、ログに書いてよい部分を取り出す。
// 保存先の例外の文は、問い合わせの値(タイトル、本文、行の値)を含むので、書かない。
// presentation からも使うので、外部の依存(drizzle)は読み込まず、保存先の例外は形で見分ける。

// 書いてよい code の形。SQLite(`SQLITE_FULL`)とシステム(`ENOSPC`)のものは、短い大文字の識別子である。
const CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,39}$/;

// 原因をたどる数の上限。自分を原因に持つ例外でも、終わるようにするため。
const MAX_ERRORS_NAMED = 3;

// スタックのうち、呼び出しの場所の行。
const FRAME_LINE = /^\s+at /;

function nameOf(error: Error): string {
  const { name, message } = error;
  // 名前が文字列でない例外は、呼び方を作れない。
  if (typeof name !== "string") throw new TypeError("name is not a string");
  if (
    !("code" in error) ||
    typeof error.code !== "string" ||
    !CODE_PATTERN.test(error.code)
  ) {
    return name;
  }
  // SQLite の制約の文は、表と列の名前だけで、値を含まない。どの制約かが分かるように残す。
  return name === "SQLiteError" && error.code.startsWith("SQLITE_CONSTRAINT")
    ? `${name} ${error.code}: ${message}`
    : `${name} ${error.code}`;
}

/**
 * ログに書いてよい、例外の呼び方を作る。例外の文は、SQLite の制約のもの(表と列の名前)だけを含む。
 *
 * drizzle は、保存先の例外を別の例外に包む。包まれた code(`SQLITE_FULL` など)が分かるように、原因も並べる。
 *
 * @param error 投げられた値。
 * @returns 例外の名前と、短い大文字の code があれば code。原因が例外なら、続けて並べる。例外でないか、読めなければ `unknown`。投げない。
 */
export function errorLabel(error: unknown): string {
  try {
    const names: string[] = [];
    let current = error;
    while (current instanceof Error && names.length < MAX_ERRORS_NAMED) {
      names.push(nameOf(current));
      current = current.cause;
    }
    return names.length === 0 ? "unknown" : names.join(", caused by ");
  } catch {
    // ログの道具が投げると、呼んだ側の失敗の扱いが止まる。
    return "unknown";
  }
}

// スタックから、呼び出しの場所の行だけを取り出す。
// スタックの先頭には例外の文があり、文の中の値は、場所の行に見える行を持てる。そのため、文をまるごと飛ばしてから選ぶ。
// 文が見つからなければ、どこまでが文か分からないので、何も返さない。
function framesOf(error: unknown): readonly string[] {
  try {
    if (!(error instanceof Error)) return [];
    const { stack, message } = error;
    const at = stack?.indexOf(message) ?? -1;
    if (stack === undefined || at < 0) return [];
    return stack
      .slice(at + message.length)
      .split("\n")
      .filter((line) => FRAME_LINE.test(line));
  } catch {
    return [];
  }
}

/**
 * 例外を投げた場所を読む。
 *
 * @param error 投げられた値。
 * @returns スタックの先頭の場所の行(`at ...`)。例外でないか、スタックを読めなければ undefined。投げない。
 */
export function topFrameOf(error: unknown): string | undefined {
  return framesOf(error)[0]?.trim();
}

// drizzle の `DrizzleQueryError` は、名前を持たず、`query` と `params` を持つ。
function isStorageError(value: object): boolean {
  return (
    ("name" in value &&
      (value.name === "SQLiteError" || value.name === "DrizzleError")) ||
    ("query" in value && "params" in value)
  );
}

function membersOf(value: object): readonly unknown[] {
  return "errors" in value && Array.isArray(value.errors) ? value.errors : [];
}

// `console.error` は原因と `AggregateError` の中身もすべて書くので、どこかに保存先の例外があるかを、終わりまで見る。
function holdsStorageError(error: unknown): boolean {
  const seen = new Set<object>();
  const pending = [error];
  while (pending.length > 0) {
    const current = pending.pop();
    if (typeof current !== "object" || current === null) continue;
    if (seen.has(current)) continue;
    seen.add(current);
    if (isStorageError(current)) return true;
    if ("cause" in current) pending.push(current.cause);
    pending.push(...membersOf(current));
  }
  return false;
}

/**
 * `console.error` に渡してよい値にする。
 *
 * 保存先の例外(と、それを原因か中身に持つ例外)は、呼び方(`errorLabel`)と、呼び出しの場所だけの文字列にする。
 *
 * @param error 投げられた値。
 * @returns 保存先の例外でなければ、渡した値そのもの。調べられない値は `unknown`。投げない。
 */
export function loggableError(error: unknown): unknown {
  try {
    if (!holdsStorageError(error)) return error;
    const members =
      typeof error === "object" && error !== null ? membersOf(error) : [];
    return [
      errorLabel(error),
      ...members.map((member) => `  ${errorLabel(member)}`),
      ...framesOf(error),
    ].join("\n");
  } catch {
    return "unknown";
  }
}
