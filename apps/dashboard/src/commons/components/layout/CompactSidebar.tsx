/**
 * The side menu folded to its icons, from a laptop's width up, on the pages that need the width the names took
 * (`side-menu-fold.ts`): Chats, for its list beside the conversation, and an automation's canvas. Each page keeps its icon
 * and a short name under it, and Expand gives the menu back — a choice kept in this browser for that place, so it opens
 * the way it was left. Every other page keeps the whole menu, and a phone keeps its tab bar.
 */

import { Link } from "@tanstack/react-router";
import { ChevronLeft, Ellipsis, LogOut, Moon, PanelLeftOpen, RotateCw, Sun, type LucideIcon } from "lucide-react";
import { Mascot } from "@/commons/components/brand/Mascot";
import { SidebarNav } from "@/commons/components/layout/nav";
import { DropdownMenu } from "@/commons/components/ui/DropdownMenu";
import { useShort } from "@/commons/hooks/use-wide";
import { HOME_APP_BACK, inHomeApp } from "@/commons/lib/home-app";
import { reloadPage } from "@/commons/lib/reload";
import type { Theme } from "@/commons/lib/theme";

/** The folded menu's buttons, the same tile as its links. */
const TILE = "flex w-16 flex-col items-center gap-1 rounded-[14px] py-2 text-[10px] font-medium text-base-content/70 transition-colors hover:bg-base-content/[0.05] hover:text-base-content outline-none focus-visible:ring-2 focus-visible:ring-secondary/60";

/** A line of More, the foot folded on a short window. */
const LINE = "min-h-10 gap-3 rounded-xl text-sm";

type FootButton = { name: string; label: string; icon: LucideIcon; act: () => void; reload?: true } | { name: string; label: string; icon: LucideIcon; href: string };

export function CompactSidebar({
  pathname,
  where,
  onExpand,
  theme,
  toggleTheme,
  signOut,
  reload = reloadPage,
}: {
  pathname: string;
  where: { admin: boolean; onBox: boolean };
  onExpand: () => void;
  theme: Theme;
  toggleTheme: () => void;
  /** Absent in a device's session, as in the whole menu (`Sidebar`). */
  signOut?: (() => void) | undefined;
  /** The dashboard loaded again, as in the whole menu. */
  reload?: () => void;
}) {
  const short = useShort();
  const foot: FootButton[] = [
    { name: theme === "dark" ? "Day" : "Night", label: theme === "dark" ? "Switch to the day look" : "Switch to the night look", icon: theme === "dark" ? Sun : Moon, act: toggleTheme },
    { name: "Reload", label: "Reload the dashboard", icon: RotateCw, act: reload, reload: true },
    ...(signOut ? [{ name: "Sign out", label: "Sign out", icon: LogOut, act: signOut }] : []),
    // Inside Nouride Home, as the whole menu has it: closes the dashboard.
    ...(inHomeApp() ? [{ name: "Exit", label: "Back to Nouride Home", icon: ChevronLeft, href: HOME_APP_BACK }] : []),
  ];
  return (
    <div className="flex h-full w-[5.5rem] flex-col items-center">
      <Link to="/" aria-label="Nouride home" className="mt-4 mb-1 grid size-11 shrink-0 place-items-center rounded-[14px] outline-none focus-visible:ring-2 focus-visible:ring-secondary/60">
        <Mascot pose="head" decorative className="w-9" />
      </Link>
      <SidebarNav pathname={pathname} where={where} compact />
      <div className="flex shrink-0 flex-col items-center gap-0.5 pb-3">
        <button type="button" className={TILE} onClick={onExpand} aria-label="Expand the menu">
          <PanelLeftOpen size={18} aria-hidden="true" />
          <span aria-hidden="true">Expand</span>
        </button>
        {/* On a short window the rest of the foot is one More, and the pages above keep the room. */}
        {short ? (
          <DropdownMenu
            trigger={
              <>
                <Ellipsis size={18} aria-hidden="true" />
                <span aria-hidden="true">More</span>
              </>
            }
            triggerClassName={TILE}
            ariaLabel="More"
            width={208}
            align="start"
            menuClassName="rounded-2xl border border-base-content/[0.08] bg-base-100 p-1.5 shadow-soft"
          >
            {(close) =>
              foot.map((one) => (
                <li key={one.name}>
                  {"href" in one ? (
                    <a href={one.href} className={LINE} role="menuitem" aria-label={one.label}>
                      <one.icon size={16} aria-hidden="true" />
                      {one.name}
                    </a>
                  ) : (
                    <button
                      type="button"
                      className={LINE}
                      role="menuitem"
                      aria-label={one.label}
                      data-reload={one.reload}
                      onClick={() => {
                        close();
                        one.act();
                      }}
                    >
                      <one.icon size={16} aria-hidden="true" />
                      {one.name}
                    </button>
                  )}
                </li>
              ))
            }
          </DropdownMenu>
        ) : (
          foot.map((one) =>
            "href" in one ? (
              <a key={one.name} href={one.href} className={TILE} aria-label={one.label}>
                <one.icon size={18} aria-hidden="true" />
                <span aria-hidden="true">{one.name}</span>
              </a>
            ) : (
              <button key={one.name} type="button" className={TILE} onClick={one.act} aria-label={one.label} data-reload={one.reload}>
                <one.icon size={18} aria-hidden="true" />
                <span aria-hidden="true">{one.name}</span>
              </button>
            ),
          )
        )}
      </div>
    </div>
  );
}
