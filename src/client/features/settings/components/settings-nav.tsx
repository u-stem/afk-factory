import { Link, type LinkOptions, useNavigate } from "@tanstack/react-router";
import { useId } from "react";

import {
  MENU_ROW,
  MENU_ROW_GOES,
  MenuGroup,
  MenuRowBody,
} from "@/client/components/menu-rows";
import { Page } from "@/client/components/page";
import { SIDE_NAV_LABEL, sideNavLink } from "@/client/components/side-nav";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import {
  SETTINGS_LABELS,
  SETTINGS_SECTIONS,
  SETTINGS_VIEWS,
  type SettingsView,
} from "@/client/features/settings/lib/settings-pages";
import { useMenuFrame } from "@/client/hooks/use-menu-frame";

const NAV_LABEL = "設定のページ";

/** ページごとの行き先。`path` は、そのページのパス(フォーカスを受ける印に使う)。 */
export type SettingsLinks = Readonly<
  Record<SettingsView, { readonly link: LinkOptions; readonly path: string }>
>;

/**
 * 設定の目次。まとまりごとに分けて、左の列に置く。
 *
 * 開いているページのリンクは、ほかのページから移ってきたときに、フォーカスを受ける。キーボードで、目次から離れないようにするため。
 */
export function SettingsNav({
  view,
  links,
  className,
}: {
  view: SettingsView;
  links: SettingsLinks;
  className?: string;
}) {
  const id = useId();
  return (
    <nav aria-label={NAV_LABEL} className={className}>
      {SETTINGS_SECTIONS.map(({ label, views }, index) => (
        <div key={views.join(" ")} className="not-first:mt-6">
          {label !== undefined && (
            <p id={`${id}-${index}`} className={SIDE_NAV_LABEL}>
              {label}
            </p>
          )}
          <ul
            aria-labelledby={label === undefined ? undefined : `${id}-${index}`}
            className="flex flex-col gap-0.5"
          >
            {views.map((each) => {
              const selected = each === view;
              return (
                <li key={each}>
                  <Link
                    {...links[each].link}
                    aria-current={selected ? "page" : undefined}
                    data-arrival-focus={
                      selected
                        ? SETTINGS_VIEWS.filter((other) => other !== each)
                            .map((other) => links[other].path)
                            .join(" ")
                        : undefined
                    }
                    className={sideNavLink(selected)}
                  >
                    {SETTINGS_LABELS[each]}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** 左の列が出ない幅の、設定の目次。本文の上に置く選択欄である。 */
export function SettingsNavSelect({
  view,
  links,
  className,
}: {
  view: SettingsView;
  links: SettingsLinks;
  className?: string;
}) {
  const navigate = useNavigate();
  return (
    <div className={className}>
      <Select
        value={view}
        onValueChange={(next) => {
          const picked = SETTINGS_VIEWS.find((each) => each === next);
          if (picked !== undefined) void navigate(links[picked].link);
        }}
      >
        <SelectTrigger aria-label={NAV_LABEL} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SETTINGS_SECTIONS.map(({ label, views }) => (
            <SelectGroup key={views.join(" ")}>
              {label !== undefined && <SelectLabel>{label}</SelectLabel>}
              {views.map((each) => (
                <SelectItem key={each} value={each}>
                  {SETTINGS_LABELS[each]}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * スマホの幅の、設定の目次だけの画面。押すと、そのページの画面へ移る。
 *
 * ページから戻ったときは、そのページの行がフォーカスを受ける。
 */
export function SettingsListPage({ links }: { links: SettingsLinks }) {
  return (
    <Page {...useMenuFrame()} title="設定">
      <nav aria-label={NAV_LABEL} className="grid gap-5 pt-6">
        {SETTINGS_SECTIONS.map(({ label, views }) => (
          <MenuGroup
            key={views.join(" ")}
            {...(label === undefined ? {} : { label })}
          >
            {views.map((each) => (
              <li key={each}>
                <Link
                  {...links[each].link}
                  data-arrival-focus={links[each].path}
                  className={MENU_ROW}
                >
                  <MenuRowBody end={MENU_ROW_GOES}>
                    {SETTINGS_LABELS[each]}
                  </MenuRowBody>
                </Link>
              </li>
            ))}
          </MenuGroup>
        ))}
      </nav>
    </Page>
  );
}
