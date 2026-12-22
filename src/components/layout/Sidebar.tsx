"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faGauge,
  faServer,
  faLayerGroup,
  faCubes,
  faRocket,
  faNetworkWired,
  faBoxArchive,
  faClipboardList,
  faGear,
  faChevronLeft,
  faChevronRight,
  faKey,
  faFileCode,
  faShieldHalved,
  faBell,
  faDatabase,
  faCloudArrowUp,
  faRobot,
  faBolt,
  faWarehouse,
  faDesktop,
  faDownload,
} from "@fortawesome/free-solid-svg-icons";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { useAuth } from "@/store/hooks";
import { Logo } from "@/components/ui/logo";
import { APP_VERSION } from "@/lib/version";

interface NavItem {
  path: string;
  label: string;
  icon: IconDefinition;
  badge?: number;
}

interface NavGroup {
  group: string;
  items: NavItem[];
}

const SIDEBAR_GROUPS: NavGroup[] = [
  {
    group: "Overview",
    items: [
      { path: "/", label: "Dashboard", icon: faGauge },
      { path: "/deployments", label: "Deployments", icon: faRocket },
      { path: "/audit-log", label: "Audit Log", icon: faClipboardList },
      { path: "/updates", label: "Updates", icon: faDownload },
    ],
  },
  {
    group: "Infrastructure",
    items: [
      { path: "/servers", label: "Servers", icon: faWarehouse },
      { path: "/workers", label: "Workers", icon: faServer },
      { path: "/vms", label: "VMs", icon: faDesktop },
      { path: "/stacks", label: "Stacks", icon: faLayerGroup },
      { path: "/containers", label: "Containers", icon: faCubes },
      { path: "/databases", label: "Databases", icon: faDatabase },
      { path: "/networks", label: "Networks", icon: faNetworkWired },
      { path: "/registries", label: "Registries", icon: faBoxArchive },
    ],
  },
  {
    group: "Workspace",
    items: [
      { path: "/env-vars", label: "Env Variables", icon: faKey },
      { path: "/templates", label: "Templates", icon: faFileCode },
      { path: "/automations", label: "Automations", icon: faBolt },
      { path: "/backup-destinations", label: "Backups", icon: faCloudArrowUp },
      { path: "/authentication", label: "Authentication", icon: faShieldHalved },
      { path: "/notifications", label: "Notifications", icon: faBell },
      { path: "/ai", label: "AI Management", icon: faRobot },
      { path: "/settings", label: "Settings", icon: faGear },
    ],
  },
];

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  mobileOpen?: boolean;
}

export function Sidebar({ collapsed, onToggle, mobileOpen }: SidebarProps) {
  const pathname = usePathname();
  const { user } = useAuth();

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "b") {
        e.preventDefault();
        onToggle();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onToggle]);

  // On a short window the lower half of the nav (Backups → Settings) sits
  // below the user footer; opening one of those pages left its highlighted
  // item scrolled out of sight.
  useEffect(() => {
    document
      .querySelector(".sidebar .nav-item.active")
      ?.scrollIntoView({ block: "nearest" });
  }, [pathname]);

  const isActive = (path: string) => {
    if (path === "/") return pathname === "/";
    return pathname.startsWith(path);
  };

  const initials = user?.name
    ? user.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : (user?.email?.[0]?.toUpperCase() ?? "?");

  return (
    <aside className={cn("sidebar", mobileOpen && "mobile-open")}>
      {/* Brand */}
      <div className="sidebar-brand">
        <div className="brand-mark">
          <Logo size="sm" />
        </div>
        {!collapsed && (
          <>
            <div className="flex-1 min-w-0">
              <div className="text-[15px] font-medium tracking-tight whitespace-nowrap overflow-hidden text-ellipsis">
                Lattice
              </div>
              <div className="mono text-[10px] text-secondary -mt-0.5 whitespace-nowrap overflow-hidden text-ellipsis">
                Admin
              </div>
            </div>
            <button
              className="icon-btn"
              onClick={onToggle}
              title="Collapse (⌘B)"
              style={{ width: 24, height: 24 }}
            >
              <FontAwesomeIcon icon={faChevronLeft} className="h-2.5 w-2.5" />
            </button>
          </>
        )}
      </div>

      {/* Expand button when collapsed */}
      {collapsed && (
        <div className="px-2.5 pt-3 pb-2">
          <button
            className="icon-btn w-full"
            onClick={onToggle}
            title="Expand (⌘B)"
            style={{ height: 28 }}
          >
            <FontAwesomeIcon icon={faChevronRight} className="h-2.5 w-2.5" />
          </button>
        </div>
      )}

      {/* Nav */}
      {/* The fade marks that the list scrolls: on short windows the last visible
          item used to be cut in half by the footer with no hint there was more. */}
      <div className="flex-1 overflow-y-auto py-1 sidebar-nav-scroll">
        {SIDEBAR_GROUPS.map((group) => (
          <div key={group.group} className="sidebar-section">
            {!collapsed && (
              <div className="sidebar-section-label">{group.group}</div>
            )}
            {group.items.map((item) => {
              const active = isActive(item.path);
              return (
                <Link
                  key={item.path}
                  href={item.path}
                  className={cn("nav-item", active && "active")}
                  title={collapsed ? item.label : undefined}
                  style={
                    collapsed
                      ? { padding: "8px 10px", justifyContent: "center" }
                      : undefined
                  }
                >
                  <FontAwesomeIcon
                    icon={item.icon}
                    className="h-3.5 w-3.5 shrink-0"
                    fixedWidth
                  />
                  {!collapsed && (
                    <>
                      <span className="flex-1">{item.label}</span>
                      {item.badge !== undefined && (
                        <span
                          className="nav-badge"
                          style={{
                            background: "var(--pending-bg)",
                            color: "var(--pending)",
                          }}
                        >
                          {item.badge}
                        </span>
                      )}
                    </>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </div>

      {/* Footer */}
      {!collapsed && (
        <div className="sidebar-footer">
          <Link
            href="/profile"
            className="flex items-center gap-2.5 rounded-md -mx-1 px-1 py-1 hover:bg-surface-elevated transition-colors"
          >
            <Avatar
              src={user?.profile_image_url}
              name={user?.name}
              email={user?.email}
              size={28}
            />
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-medium truncate">
                {user?.name || user?.email || "User"}
              </div>
              <div className="mono text-[10px] text-secondary">
                {user?.role || "viewer"}
              </div>
            </div>
          </Link>
          <div className="mt-2 pt-2 border-t border-border-subtle">
            <p className="mono text-[10px] text-muted">{APP_VERSION}</p>
          </div>
        </div>
      )}
    </aside>
  );
}
