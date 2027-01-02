/**
 * push の前の走査で、push するコミットの中に見つかった、秘密の値らしいもの1件。
 *
 * 値そのものは持たない。実行の記録と画面に、値を渡さないため。
 * `file` はファイルの差分の中、`message` はコミットのメッセージの中で見つかったもの。
 * `header` は、作者、コミットした人、ほかのヘッダーの中で見つかったもの。行は持たない。
 */
export type CommitLeakFinding =
  | {
      readonly kind: "file";
      /** 当たったルールの ID。 */
      readonly rule: string;
      /** リポジトリ直下からのパス。 */
      readonly file: string;
      /** 値が始まる行。1 から数える。ファイルの名前だけで当たるルールでは、値がないので null。 */
      readonly line: number | null;
      /** 値を含むコミットの SHA。 */
      readonly commit: string;
      /**
       * 値の SHA-256(16進数)。誤検出を通すときに、除外のファイルに書く。
       * ファイルの名前だけで当たるルールでは、値がないので null。
       */
      readonly fingerprint: string | null;
    }
  | {
      readonly kind: "message";
      /** 当たったルールの ID。 */
      readonly rule: string;
      /** 値が始まる、メッセージの中の行。1 から数える。 */
      readonly line: number;
      /** 値をメッセージに含むコミットの SHA。 */
      readonly commit: string;
    }
  | {
      readonly kind: "header";
      /** 当たったルールの ID。 */
      readonly rule: string;
      /** 値をヘッダーに含むコミットの SHA。 */
      readonly commit: string;
    };

/**
 * エージェントが書いた PR の題と本文に見つかった、秘密の値らしいもの1件。
 *
 * 値そのものは持たない。
 */
export type PrTextLeakFinding = {
  readonly kind: "pr_text";
  /** 当たったルールの ID。 */
  readonly rule: string;
  /** 題か本文か。 */
  readonly field: "title" | "body";
  /** 値が始まる、題か本文の中の行。1 から数える。 */
  readonly line: number;
};

type FileLeakFinding = Extract<CommitLeakFinding, { kind: "file" }>;

// 見つかった場所。同じ場所の同じ値を、1つの組にまとめるのにも使う。
function placeOf(finding: FileLeakFinding): string {
  return finding.line === null
    ? finding.file
    : `${finding.file}:${finding.line}`;
}

// 誤検出の通し方の1行。値で通すので、行がずれても、やり直してコミットの SHA が変わっても効く。
function allowLine(finding: FileLeakFinding): string {
  return finding.fingerprint === null
    ? "  this rule matches the file name, which cannot be allowed through .betterleaksignore"
    : `  to allow a false positive, add this line to .betterleaksignore on the default branch: ${finding.fingerprint}`;
}

// 詳細に出す、組の上限。
// フィクスチャのファイルには、偽の鍵が何百も入りうる。詳細は実行の記録に保存され、画面にも出るため、長さを抑える。
const MAX_GROUPS = 20;

const MESSAGE_NOTE =
  "findings in commit messages cannot be allowed through .betterleaksignore";
const MESSAGE_RETRY = "retrying has the agent write new commits";

const PR_TEXT_NOTE =
  "the pull request text cannot be allowed through .betterleaksignore";
const PR_TEXT_RETRY = "retrying has the agent write it again";

type Group = {
  readonly finding: CommitLeakFinding;
  readonly commits: Set<string>;
};

// ファイルは、ルールと場所と値が同じものを1つにまとめる。メッセージは、コミットと行ごとに、ヘッダーは、コミットとルールごとに分ける。
// NUL はパスに入らないので、ファイルの鍵とほかの鍵は重ならない。コミットの SHA は16進数なので、メッセージの鍵とヘッダーの鍵も重ならない。
function groupKey(finding: CommitLeakFinding): string {
  switch (finding.kind) {
    case "file":
      return `${finding.rule}:${placeOf(finding)}:${finding.fingerprint}`;
    case "message":
      return `\0${finding.commit}:${finding.rule}:${finding.line}`;
    case "header":
      return `\0header:${finding.commit}:${finding.rule}`;
  }
}

function groupEntry({ finding, commits }: Group): string {
  const shas = [...commits].join(", ");
  if (finding.kind === "message") {
    return `- ${finding.rule} in the message of commit ${shas}, line ${finding.line}`;
  }
  if (finding.kind === "header") {
    return `- ${finding.rule} in the author, committer or other headers of commit ${shas}`;
  }
  return [
    `- ${finding.rule} in ${placeOf(finding)} (${commits.size === 1 ? "commit" : "commits"} ${shas})`,
    allowLine(finding),
  ].join("\n");
}

// 先頭の上限までと、残りの件数。
function capped(entries: readonly string[]): string[] {
  const rest = entries.length - MAX_GROUPS;
  return [
    ...entries.slice(0, MAX_GROUPS),
    ...(rest > 0 ? [`- and ${rest} more`] : []),
  ];
}

/**
 * push するコミットに見つかったものから、実行の失敗の詳細を作る。
 *
 * ファイルは、ルールと場所と値が同じものを1つにまとめ、通すときの行を添える。
 * メッセージは、コミットと行を書く。ヘッダーは、コミットだけを書き、同じコミットの同じルールを1つにまとめる。
 * メッセージかヘッダーがあれば、通せないことを最後に1度だけ書く。
 * 出すのは、最初に見つけた順の先頭20組までで、残りは件数だけを書く。
 *
 * @param findings 見つかったもの。1件以上。
 * @param shortShaLength 詳細に出す、コミットの SHA の長さ。
 * @returns 組ごとに、ルール、場所、コミットを書いた文。
 */
export function leakFoundDetail(
  findings: readonly CommitLeakFinding[],
  shortShaLength: number,
): string {
  const groups = new Map<string, Group>();
  for (const finding of findings) {
    const key = groupKey(finding);
    const group = groups.get(key) ?? { finding, commits: new Set<string>() };
    group.commits.add(finding.commit.slice(0, shortShaLength));
    groups.set(key, group);
  }
  return [
    "secrets were found in the commits to push; nothing was pushed",
    ...capped([...groups.values()].map(groupEntry)),
    ...(findings.some((finding) => finding.kind !== "file")
      ? [`${MESSAGE_NOTE}; ${MESSAGE_RETRY}`]
      : []),
  ].join("\n");
}

/**
 * PR の題と本文に見つかったものから、実行の失敗の詳細を作る。
 *
 * 同じ文になるものは1つにまとめる。出すのは先頭20組までで、残りは件数だけを書く。
 * 通せないことを最後に書く。
 *
 * @param findings 見つかったもの。1件以上。
 * @returns 組ごとに、ルールと場所を書いた文。
 */
export function prTextLeakDetail(
  findings: readonly PrTextLeakFinding[],
): string {
  const entries = new Set(
    findings.map((finding) =>
      finding.field === "title"
        ? `- ${finding.rule} in the title`
        : `- ${finding.rule} in the body, line ${finding.line}`,
    ),
  );
  return [
    "secrets were found in the pull request text; nothing was pushed",
    ...capped([...entries]),
    `${PR_TEXT_NOTE}; ${PR_TEXT_RETRY}`,
  ].join("\n");
}

/**
 * ファクトリーが節に入れるエージェントの文の、記号を整える前の文に見つかったものから、実行の失敗の詳細を作る。
 *
 * 行は書かない。走査した文の行は、PR の本文の行ではないため。
 *
 * @param findings 見つかったもの。1件以上。
 * @returns ルールごとに1行の文。
 */
export function prSourceLeakDetail(
  findings: readonly PrTextLeakFinding[],
): string {
  const entries = new Set(
    findings.map(
      (finding) =>
        `- ${finding.rule} in an answer of the agent that the factory puts in a section of the body`,
    ),
  );
  return [
    "secrets were found in the pull request text; nothing was pushed",
    ...capped([...entries]),
    `${PR_TEXT_NOTE}; ${PR_TEXT_RETRY}`,
  ].join("\n");
}

/**
 * push するきれいなマージのコミットのオブジェクトに見つかったものから、実行の失敗の詳細を作る。
 *
 * コミットのオブジェクトは、作者の名前とメールアドレスを含む。値は利用者の git の設定から読むが、エージェントも書ける。
 * 値そのものは書かない。通すこと(`.betterleaksignore`)はできず、やり直しても同じ設定を読むので、設定を直すよう添える。
 *
 * @param findings 見つかったもの。1件以上。
 * @returns ルールと、オブジェクトの中の行を書いた文。
 */
export function mergeCommitLeakDetail(
  findings: readonly PrTextLeakFinding[],
): string {
  const entries = new Set(
    findings.map((finding) => `- ${finding.rule} in line ${finding.line}`),
  );
  return [
    "secrets were found in the merge commit to push; nothing was pushed",
    ...capped([...entries]),
    "the merge commit takes its author from the global git config of the user; check user.name and user.email",
  ].join("\n");
}
