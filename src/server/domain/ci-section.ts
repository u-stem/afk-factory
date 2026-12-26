import {
  type CiFinding,
  WORKFLOW_FILES_SOURCE,
} from "@/server/domain/ci-exposure";
import { codeSpan, codeSpanWithoutImages } from "@/server/domain/markdown-code";

// 画像への参照だけで、除くと空になるパスの代わりに書く、決まった文。
const HIDDEN_PATH = "表示できないパス";

// 読めなかった設定の、種類ごとの名前。Environment の名前は書かない。PR が公開でも、名前を漏らさないため。
const UNREADABLE_LABELS = {
  actions_permissions: "Actions が有効かどうか",
  secrets: "リポジトリの secrets",
  organization_secrets: "組織の secrets",
  environments: "Environment の一覧",
  workflow_permissions: "ワークフローの権限（`GITHUB_TOKEN` と PR の承認）",
  branch_protection_rules: "ブランチの保護のルール",
  branch_rulesets: "ブランチの ruleset",
  environment_branch_policies: "Environment の使えるブランチの絞り方",
  environment_secrets: "Environment の secrets",
  workflow_files: "ワークフローのファイル",
} as const satisfies Record<
  Extract<CiFinding, { readonly kind: "unreadable" }>["source"],
  string
>;

// 見つかったものの前置き。secrets の名前を書かない理由も添える。
const FOUND_INTRO =
  "エージェントが push したコードは CI で次のものに触れる可能性があります。secrets はこの PR が公開でも名前が漏れないよう、名前を書かず件数だけを書きます。";

const NOTHING_FOUND =
  "エージェントが push したコードが CI で触れる secrets や権限は見つかりませんでした。";

const UNREADABLE_INTRO =
  "次の設定は読めなかったため、エージェントが触れるものがほかにもあるかもしれません。";

const UNREADABLE_ONLY_INTRO =
  "次の設定は読めなかったため、エージェントが push したコードが CI で触れるものは分かっていません。";

const FAILED =
  "CI の設定を GitHub から読めなかったため、エージェントが push したコードが CI で触れるものは分かっていません。";

// 既定の方針が防ぐものと防がないもの、方針を変える場所。見つかったものによらず、いつも書く。
const POLICY_NOTICE = [
  "既定の `workflowChanges`（`hold`）はエージェントが人の承認なしにワークフローを変えることを防ぎます。既にあるワークフローがエージェントの push したコードを CI の secrets や権限とともに動かすことは防ぎません。",
  "この方針は設定のファイルの `workflowChanges` で変えられます。",
];

function bullets(lines: readonly string[]): string {
  return lines.map((line) => `- ${line}`).join("\n");
}

// 見つかった種類ごとの件数と有無を、箇条書きの行にする。名前は書かない。
function foundLines(findings: readonly CiFinding[]): string[] {
  const count = (kind: CiFinding["kind"]) =>
    findings.filter((finding) => finding.kind === kind).length;
  const environments = new Set<string>();
  for (const finding of findings) {
    if (finding.kind === "environment_secret") {
      environments.add(finding.environment);
    }
  }
  const lines: string[] = [];
  const repositorySecrets = count("repository_secret");
  if (repositorySecrets > 0) {
    lines.push(`リポジトリの secrets: ${repositorySecrets}件`);
  }
  const organizationSecrets = count("organization_secret");
  if (organizationSecrets > 0) {
    lines.push(`組織の secrets: ${organizationSecrets}件`);
  }
  const environmentSecrets = count("environment_secret");
  if (environmentSecrets > 0) {
    lines.push(
      `Environment の secrets: ${environmentSecrets}件（${environments.size}個の Environment）`,
    );
  }
  if (count("token_write") > 0) {
    lines.push("`GITHUB_TOKEN` の既定の権限が書き込みです");
  }
  if (count("can_approve_reviews") > 0) {
    lines.push("ワークフローが PR の承認をできます");
  }
  lines.push(...baseContextLines(findings));
  lines.push(...writePermissionLines(findings));
  return lines;
}

// 既定のブランチの立場で動くワークフローを、パスごとにまとめる。パスときっかけは、リポジトリにある文なので、コードの範囲に入れる。
function baseContextLines(findings: readonly CiFinding[]): string[] {
  const triggers = new Map<string, string[]>();
  for (const finding of findings) {
    if (finding.kind === "base_context_workflow") {
      triggers.set(finding.path, [
        ...(triggers.get(finding.path) ?? []),
        finding.trigger,
      ]);
    }
  }
  return [...triggers].map(
    ([path, names]) =>
      `既定のブランチの立場（secrets と権限を持つ）で動くワークフロー ${codeSpanWithoutImages(path, HIDDEN_PATH)}: ${names.map(codeSpan).join(", ")}`,
  );
}

// 書き込みの権限を許したワークフローを、1つずつ行にする。パスと権限の名前は、リポジトリにある文なので、コードの範囲に入れる。
function writePermissionLines(findings: readonly CiFinding[]): string[] {
  return findings.flatMap((finding) =>
    finding.kind === "workflow_write_permissions"
      ? [
          `書き込みの権限で動くワークフロー ${codeSpanWithoutImages(finding.path, HIDDEN_PATH)}: ${finding.permissions.map(codeSpan).join(", ")}`,
        ]
      : [],
  );
}

// 読めなかった設定の名前。同じ名前は1つにする。ワークフローのファイルは、パスも書く。
function unreadableLines(findings: readonly CiFinding[]): string[] {
  const lines = new Set<string>();
  for (const finding of findings) {
    if (finding.kind !== "unreadable") continue;
    const label = UNREADABLE_LABELS[finding.source];
    lines.add(
      finding.source === WORKFLOW_FILES_SOURCE
        ? `${label} ${codeSpanWithoutImages(finding.path, HIDDEN_PATH)}`
        : label,
    );
  }
  return [...lines];
}

/**
 * 初期設定の PR の本文に足す、「CI」の節を作る。
 *
 * エージェントが push したコードが、CI で何に触れうるかを、種類ごとに書く。PR は公開のこともあるので、secrets と Environment の名前は書かず、件数だけを書く。
 * 書くのは、リポジトリの secrets、組織の secrets、Environment の secrets(Environment の数も)、`GITHUB_TOKEN` の書き込み権限、
 * ワークフローによる PR の承認、既定のブランチの立場で動くワークフローのパスときっかけ、
 * 書き込みの権限を許したワークフローのパスと権限の名前である。パス、きっかけ、権限の名前は、コードの範囲に入れる。
 * 何も見つからなければ、そのことを1文で書く。読めなかった設定があれば、その種類の名前を書く。
 * 最後に、既定の `workflowChanges` が防ぐものと防がないものと、方針を変える場所を、いつも同じ文で書く。
 *
 * @param findings `judgeCiExposure` が返した、見つかったもの。GitHub から設定を読めなかったときは null。
 * @returns 見出し(`#### CI`)から始まる節。
 */
export function ciSection(findings: readonly CiFinding[] | null): string {
  return ["#### CI", ...body(findings), ...POLICY_NOTICE].join("\n\n");
}

function body(findings: readonly CiFinding[] | null): string[] {
  if (findings === null) return [FAILED];
  const found = foundLines(findings);
  const unreadable = unreadableLines(findings);
  if (found.length === 0 && unreadable.length === 0) return [NOTHING_FOUND];
  return [
    ...(found.length === 0 ? [] : [FOUND_INTRO, bullets(found)]),
    ...(unreadable.length === 0
      ? []
      : [
          found.length === 0 ? UNREADABLE_ONLY_INTRO : UNREADABLE_INTRO,
          bullets(unreadable),
        ]),
  ];
}
