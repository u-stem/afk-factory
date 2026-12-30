import { Link } from "@tanstack/react-router";
import {
  BotIcon,
  BotOffIcon,
  CoffeeIcon,
  PlusIcon,
  RotateCwIcon,
  SearchIcon,
} from "lucide-react";

import {
  MENU_ROW,
  MENU_ROW_GOES,
  MenuGroup,
  MenuRowBody,
} from "@/client/components/menu-rows";
import { NAV_SCREENS, type NavScreen } from "@/client/components/nav-screens";
import { Page } from "@/client/components/page";
import { ProductMark } from "@/client/components/product-mark";
import { SwapIcon } from "@/client/components/swap-icon";
import { Button } from "@/client/components/ui/button";
import { SwitchIndicator } from "@/client/components/ui/switch";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { ROUND_ON_PHONE } from "@/client/lib/floating-surface";
import { MENU_SCREEN } from "@/client/lib/menu-screen";
import type { SwitchState } from "@/client/lib/switch-state";
import { APP_NAME } from "@/shared/app-name";

/** 「メニュー」の画面に並べるプロダクト。`failed` は、一度も読めていないこと。 */
type MenuProducts =
  | {
      readonly status: "loaded";
      readonly items: readonly { readonly id: string; readonly name: string }[];
    }
  | { readonly status: "failed" };

function SearchButton() {
  const { setOpen } = useCommandPalette();
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label="検索と操作"
      onClick={() => setOpen(true)}
      className={ROUND_ON_PHONE}
    >
      <SearchIcon className="size-5" />
    </Button>
  );
}

function ScreenRow({
  screen,
}: {
  screen: "stats" | "scheduledChecks" | "docs" | "settings";
}) {
  const {
    to,
    icon: Icon,
    label,
    readsAhead = false,
  }: NavScreen = NAV_SCREENS[screen];
  return (
    <li>
      {/* 先の画面から戻ったときは、この行がフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。 */}
      <Link
        to={to}
        preload={readsAhead ? "intent" : false}
        data-arrival-focus={to}
        className={MENU_ROW}
      >
        <MenuRowBody mark={<Icon aria-hidden="true" />} end={MENU_ROW_GOES}>
          {label}
        </MenuRowBody>
      </Link>
    </li>
  );
}

function AutoRunRow({ autoRun }: { autoRun: SwitchState }) {
  const { checked, setChecked } = autoRun;
  return (
    <li>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => void setChecked(!checked)}
        className={MENU_ROW}
      >
        <MenuRowBody
          mark={
            <SwapIcon
              swapKey={checked ? "on" : "off"}
              icon={checked ? BotIcon : BotOffIcon}
              className="size-5"
            />
          }
          end={<SwitchIndicator checked={checked} size="lg" />}
        >
          自動進行
        </MenuRowBody>
      </button>
    </li>
  );
}

// 1つもなく、足すこともできない画面(デバイス)では、見出しごと出さない。
function ProductsGroup({
  products,
  onAdd,
  onRetry,
}: {
  products: MenuProducts;
  onAdd: (() => void) | undefined;
  onRetry: () => void;
}) {
  const items = products.status === "loaded" ? products.items : [];
  if (products.status === "loaded" && items.length === 0 && !onAdd) return null;
  return (
    <MenuGroup label="プロダクト">
      {items.map(({ id, name }) => (
        <li key={id}>
          {/* 戻したプロダクトへフォーカスを移す目印(use-delete-product.ts)。 */}
          <Link
            to="/products/$id"
            params={{ id }}
            data-product-link={id}
            data-arrival-focus={`/products/${id}`}
            className={MENU_ROW}
          >
            <MenuRowBody
              mark={<ProductMark name={name} place="palette" />}
              end={MENU_ROW_GOES}
            >
              {name}
            </MenuRowBody>
          </Link>
        </li>
      ))}
      {products.status === "failed" && (
        <li>
          <button type="button" onClick={onRetry} className={MENU_ROW}>
            <MenuRowBody
              mark={<RotateCwIcon aria-hidden="true" />}
              end={
                <span className="text-sm text-muted-foreground">
                  読み込めませんでした
                </span>
              }
            >
              再読み込み
            </MenuRowBody>
          </button>
        </li>
      )}
      {onAdd !== undefined && (
        <li>
          <button type="button" onClick={onAdd} className={MENU_ROW}>
            <MenuRowBody mark={<PlusIcon aria-hidden="true" />}>
              プロダクトを追加
            </MenuRowBody>
          </button>
        </li>
      )}
    </MenuGroup>
  );
}

/**
 * スマホの下の帯の「メニュー」が開く画面。下の帯にない行き先と、いつでも使う操作を並べる。
 *
 * 決まりは docs/ui/sidebar.md の「メニュー」にある。
 *
 * @param autoRun 「自動進行」の入切。ファクトリーの状態を読めていなければ undefined で、行を出さない。
 * @param onStartAway 離席を始める関数。
 * @param onAddProduct プロダクトを追加するダイアログを開く関数。追加できない画面(登録したデバイス)では undefined で、行を出さない。
 * @param onRetryProducts プロダクトの一覧を一度も読めなかったときに、読み直す関数。
 * @param serverVersion 動いているサーバーの版の文字(`serverVersionText`)。出すものがなければ null。
 */
export function MenuPage({
  products,
  autoRun,
  onStartAway,
  onAddProduct,
  onRetryProducts,
  serverVersion,
}: {
  products: MenuProducts;
  autoRun: SwitchState | undefined;
  onStartAway: () => void;
  onAddProduct: (() => void) | undefined;
  onRetryProducts: () => void;
  serverVersion: string | null;
}) {
  return (
    <Page title={MENU_SCREEN.title} toolbar={<SearchButton />}>
      <div className="grid max-w-xl gap-5 pt-6">
        <MenuGroup>
          {autoRun !== undefined && <AutoRunRow autoRun={autoRun} />}
          <li>
            <button type="button" onClick={onStartAway} className={MENU_ROW}>
              <MenuRowBody mark={<CoffeeIcon aria-hidden="true" />}>
                離席する
              </MenuRowBody>
            </button>
          </li>
        </MenuGroup>
        <MenuGroup>
          <ScreenRow screen="stats" />
          <ScreenRow screen="scheduledChecks" />
        </MenuGroup>
        <ProductsGroup
          products={products}
          onAdd={onAddProduct}
          onRetry={onRetryProducts}
        />
        <MenuGroup>
          <ScreenRow screen="settings" />
          <ScreenRow screen="docs" />
        </MenuGroup>
        {serverVersion !== null && (
          <p className="text-center text-note text-muted-foreground tabular-nums">
            {APP_NAME} {serverVersion}
          </p>
        )}
      </div>
    </Page>
  );
}
