"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Modal } from "@/components/ui";
import { type List, type Project } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { Icon } from "./icons";

export type PaletteItem = { href: string; label: string; hint: string };

// Ctrl K / ⌘K: jump to a menu, a guide or a project by typing part of its name.
// ponytail: names only (no drawing search); a server-side search endpoint would add drawings
export default function CommandPalette({ items, onClose }: { items: PaletteItem[]; onClose: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const projects = useApi<List<Project>>("/projects");
  const all = useMemo(
    () => [
      ...items,
      ...(projects.data?.items ?? []).map((p) => ({ href: `/projects/${p.project_id}`, label: p.project_name, hint: `프로젝트 · ${p.project_code}` })),
    ],
    [items, projects.data],
  );
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = all.filter((i) => words.every((w) => `${i.label} ${i.hint}`.toLowerCase().includes(w))).slice(0, 12);
  useEffect(() => setAt(0), [q]);

  const go = (i: PaletteItem | undefined) => {
    if (!i) return;
    onClose();
    router.push(i.href);
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") setAt((a) => Math.min(a + 1, hits.length - 1));
    else if (e.key === "ArrowUp") setAt((a) => Math.max(a - 1, 0));
    else if (e.key === "Enter") go(hits[at]);
    else return;
    e.preventDefault();
  };

  return (
    <Modal title="이동" onClose={onClose}>
      <div className="flex items-center gap-2 rounded-[var(--radius-input)] border border-[var(--color-border-strong)] px-3 focus-within:border-[var(--color-primary)] focus-within:shadow-[0_0_0_3px_var(--color-primary-light)]">
        <Icon name="search" size={16} className="text-muted-foreground" />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={keys}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={hits[at] ? `palette-${at}` : undefined}
          aria-label="메뉴·프로젝트 이름"
          placeholder="메뉴, 안내, 프로젝트 이름"
          className="h-11 flex-1 bg-transparent text-sm text-foreground outline-none"
        />
      </div>
      <ul id="palette-list" role="listbox" aria-label="이동할 곳" className="mt-3 max-h-80 overflow-y-auto">
        {hits.map((i, n) => (
          <li
            key={i.href}
            id={`palette-${n}`}
            role="option"
            aria-selected={n === at}
            onMouseEnter={() => setAt(n)}
            onClick={() => go(i)}
            className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm ${n === at ? "bg-[var(--color-primary-light)] text-foreground" : "text-body"}`}
          >
            <span className="truncate font-medium">{i.label}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{i.hint}</span>
          </li>
        ))}
        {hits.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">맞는 메뉴나 프로젝트가 없습니다.</li>}
      </ul>
    </Modal>
  );
}
