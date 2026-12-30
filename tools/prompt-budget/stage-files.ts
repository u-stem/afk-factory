import { join } from "node:path";

import { removeInstructionNotes } from "@/server/infrastructure/agent/instruction-notes";

const STAGE_DIR = join(
  import.meta.dir,
  "../../src/server/infrastructure/agent/factory-stage",
);

/** 測る、本体の Markdown。`factory-stage/` からの相対のパス。 */
export const STAGE_FILES = [
  "instructions.md",
  "instructions-github.md",
  "instructions-work.md",
  "methods/afk-design-data.md",
  "methods/afk-design-flow.md",
  "methods/afk-design-migration.md",
  "methods/afk-design-screen.md",
  "methods/afk-design-security.md",
  "methods/afk-design.md",
  "methods/afk-implement.md",
  "methods/afk-requirements.md",
  "methods/afk-review-acceptance.md",
  "methods/afk-review-design.md",
  "methods/afk-review-interface.md",
  "methods/afk-review-migration.md",
  "methods/afk-review-operation.md",
  "methods/afk-review-security.md",
  "methods/afk-review-ui.md",
  "pr-template.md",
  "skills/initial-setup/SKILL.md",
  "skills/initial-setup/docker.md",
] as const;

/**
 * 本体にある Markdown のすべてを、ディスクから探す。
 *
 * @returns `factory-stage/` からの相対のパス。
 */
export function findStageFiles(): string[] {
  return Array.from(
    new Bun.Glob("**/*.md").scanSync({ cwd: STAGE_DIR, dot: true }),
  ).toSorted();
}

/**
 * 本体の Markdown を、エージェントに渡る文として読む。理由のコメントは、サーバーと同じ関数で除く。
 *
 * @param path `factory-stage/` からの相対のパス。
 */
export async function readStageFile(path: string): Promise<string> {
  return removeInstructionNotes(
    await Bun.file(join(STAGE_DIR, path)).text(),
    path,
  );
}
