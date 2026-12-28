"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { can, clearTokens, errText, type User } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { Err, Loading } from "@/components/ui";
import { CopilotToggle } from "@/components/copilot/CopilotProvider";
import { ThemeToggle } from "@/components/ThemeToggle";
import CommandPalette from "./CommandPalette";
import { Icon, type IconName } from "./icons";

const Ctx = createContext<User | null>(null);
// Top-right guide menus, kept apart: field cases (playbooks) and per-screen help (manual)
export const GUIDE_LINKS: [string, string][] = [
  ["/playbooks", "플레이북"],
  ["/manual", "사용설명서"],
];
export const useMe = () => useContext(Ctx)!;

// Business-page shell (wireframe §0.1). Guards the route: api() redirects to /login on 401.
// ponytail: fixed 224px sidebar that stacks on top under md; collapsible 64px rail later
// `sidebar` replaces the app menu (the playbooks page shows its own table of contents there).
export default function AppShell({ title, children, sidebar }: { title: string; children: React.ReactNode; sidebar?: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const me = useApi<User>("/auth/me");
  const user = me.data;
  const reviewer = !!user && can(user, "REVIEWER");

  const logout = () => {
    clearTokens();
    router.replace("/login");
  };
  // grouped menu (홈 시안 12/28): 작업 / 견적·관리 / 관리자
  type NavLink = [href: string, label: string, icon: IconName];
  const admin = !!user && can(user, "ADMIN");
  const estimator = !!user && can(user, "ESTIMATOR");
  const groups: [string, NavLink[]][] = [
    ["작업", [["/", "홈", "home"], ["/cad", "캐드 메뉴", "cad"], ["/projects", "프로젝트", "projects"]]],
    [
      "견적·관리",
      [
        ...(estimator ? ([["/admin/master-data", "기준정보", "master"]] as NavLink[]) : []),
        ...(estimator ? ([["/admin/supplier", "공급자 정보", "supplier"]] as NavLink[]) : []), // 12/22 점검 S6
        ...(admin ? ([["/admin/blocks", "회사 블록", "blocks"]] as NavLink[]) : []), // 12/22 점검 S2 후속
      ],
    ],
    [
      "관리자",
      [
        ...(admin && !user?.local ? ([["/admin/users", "사용자", "users"]] as NavLink[]) : []),
        ...(reviewer ? ([["/admin/audit", "감사 로그", "audit"]] as NavLink[]) : []),
        ...(admin && user?.local ? ([["/admin/updates", "업데이트", "update"]] as NavLink[]) : []), // per-PC install (P5)
      ],
    ],
  ];
  const menu = groups.filter(([, l]) => l.length > 0);

  // Ctrl K / ⌘K opens the jump box from any page
  const [palette, setPalette] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const paletteItems = [
    ...menu.flatMap(([g, l]) => l.map(([href, label]) => ({ href, label, hint: `메뉴 · ${g}` }))),
    ...GUIDE_LINKS.map(([href, label]) => ({ href, label, hint: "안내" })),
  ];

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground transition-colors duration-200">
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b border-line bg-card/90 px-4 text-sm backdrop-blur">
        <Link href="/" className="flex items-center gap-2 font-bold tracking-tight text-foreground transition-opacity hover:opacity-85">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--color-text-main)] text-[var(--color-bg-surface)]">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="12 2 2 7 12 12 22 7 12 2" />
              <polyline points="2 17 12 22 22 17" />
              <polyline points="2 12 12 17 22 12" />
            </svg>
          </div>
          <span className="text-base font-semibold">AX-CAD</span>
        </Link>
        <button
          type="button"
          onClick={() => setPalette(true)}
          aria-keyshortcuts="Control+K"
          className="ml-2 hidden h-9 w-full max-w-sm cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] border border-line bg-[var(--color-bg-subtle)] px-3 text-left text-muted-foreground transition-colors hover:border-[var(--color-border-strong)] sm:flex"
        >
          <Icon name="search" size={16} />
          <span className="flex-1 truncate">메뉴·프로젝트로 이동</span>
          <kbd className="cad-kbd">Ctrl K</kbd>
        </button>
        <span className="flex-1" />
        <nav aria-label="안내" className="flex items-center gap-1">
          {GUIDE_LINKS.map(([href, label]) => (
            <Link
              key={href}
              href={href}
              aria-current={path.startsWith(href) ? "page" : undefined}
              className={`rounded-[var(--radius-btn)] px-2.5 py-1.5 text-xs whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-ring md:text-sm ${
                path.startsWith(href) ? "bg-[var(--color-primary-light)] font-medium text-[var(--color-primary-hover)]" : "text-body hover:bg-hover"
              }`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <ThemeToggle />
        <CopilotToggle />
        {user && !user.local && (
          <div className="flex items-center gap-2 border-l border-line pl-3">
            <span aria-hidden="true" className="hidden h-8 w-8 items-center justify-center rounded-full bg-[var(--color-primary-light)] text-xs font-semibold text-[var(--color-primary-hover)] sm:flex">
              {user.user_name.slice(0, 1)}
            </span>
            <span className="text-body text-xs md:text-sm">
              {user.user_name} <span className="text-muted-foreground hidden lg:inline">({user.roles.join(", ")})</span>
            </span>
            <button
              type="button"
              onClick={logout}
              className="cursor-pointer rounded-[var(--radius-btn)] border border-line px-2.5 py-1 text-xs hover:bg-hover transition-colors focus-visible:outline-2 focus-visible:outline-ring"
            >
              로그아웃
            </button>
          </div>
        )}
      </header>
      {palette && <CommandPalette items={paletteItems} onClose={() => setPalette(false)} />}
      <div className="flex flex-1 flex-col md:flex-row">
        {sidebar ? (
          <nav aria-label="플레이북 메뉴" className="shrink-0 border-b border-line bg-card p-2 md:sticky md:top-14 md:max-h-[calc(100vh-3.5rem)] md:w-72 md:self-start md:overflow-y-auto md:border-r md:border-b-0">
            {sidebar}
          </nav>
        ) : (
          <nav aria-label="주 메뉴" className="shrink-0 border-b border-line bg-card p-2 md:sticky md:top-14 md:max-h-[calc(100vh-3.5rem)] md:w-56 md:self-start md:overflow-y-auto md:border-r md:border-b-0 md:p-3">
            <div className="flex gap-1 overflow-x-auto md:flex-col md:gap-4">
              {menu.map(([g, l]) => (
                <div key={g} className="flex gap-1 md:flex-col">
                  <p className="hidden px-3 pb-1 text-[11px] font-semibold tracking-wider text-muted-foreground md:block">{g}</p>
                  <ul className="flex gap-1 md:flex-col">
                    {l.map(([href, label, icon]) => {
                      const on = href === "/" ? path === "/" : path.startsWith(href);
                      return (
                        <li key={href}>
                          <Link
                            href={href}
                            aria-current={on ? "page" : undefined}
                            className={`flex items-center gap-2.5 rounded-[var(--radius-btn)] px-3 py-2 text-sm whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring ${
                              on ? "bg-[var(--color-primary-light)] font-semibold text-[var(--color-primary-hover)]" : "text-body hover:bg-hover hover:text-foreground"
                            }`}
                          >
                            <Icon name={icon} />
                            {label}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </nav>
        )}
        <main className="min-w-0 flex-1 space-y-5 overflow-x-auto p-6 lg:p-8">
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-[-0.02em] text-foreground">{title}</h1>
          {me.error ? <Err text={errText(me.error)} /> : user ? <Ctx.Provider value={user}>{children}</Ctx.Provider> : <Loading />}
        </main>
      </div>
    </div>
  );
}
