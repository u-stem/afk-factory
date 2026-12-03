import type { ComponentProps } from "react";

import { ExternalLink } from "@/client/components/external-link";
import { githubUrl, splitFullName } from "@/client/lib/github-repository";

/**
 * GitHub のリポジトリのページを、新しいタブで開くリンク。所有者を淡く、名前を強く出す。
 *
 * プロダクトの設定のリポジトリの行と、作業項目の詳細のリポジトリの属性が使う。どちらでも同じ見た目と開き方にするため。
 * `data-*` などの属性は、そのまま `a` に渡す。
 */
export function RepositoryLink({
  fullName,
  ...rest
}: { fullName: string } & Omit<
  ComponentProps<typeof ExternalLink>,
  "href" | "children"
>) {
  const { owner, name } = splitFullName(fullName);
  return (
    <ExternalLink {...rest} href={githubUrl(fullName)}>
      <span className="truncate">
        <span className="text-muted-foreground">{owner}</span>
        <span className="font-medium">{name}</span>
      </span>
    </ExternalLink>
  );
}
