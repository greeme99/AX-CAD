"use client";

import Link from "next/link";
import { useState } from "react";
import type { Playbook } from "@/lib/guides/types";
import { navItems } from "@/lib/guides/playbookNav";

/** Playbook side menu (12/28): replaces the app menu on /playbooks. Pick Playbook-01~04, then a
 * chapter of the picked one; the chapter being read is marked and shows its cases. Under md it folds
 * into a "플레이북 목차" button above the page. */
export default function PlaybookNav({ playbooks, selected, active }: { playbooks: Playbook[]; selected: string; active: string | null }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const item = (on: boolean) =>
    `block rounded-lg px-3 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
      on ? "bg-[var(--color-primary-light)] font-medium text-[var(--color-primary-hover)]" : "text-body hover:bg-hover"
    }`;
  return (
    <div className="text-sm">
      <div className="flex items-center justify-between gap-2">
        <Link href="/" className="rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
          ← AX-CAD 메뉴
        </Link>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="playbook-nav-list"
          onClick={() => setOpen(!open)}
          className="rounded-md border border-line px-2.5 py-1 text-xs hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring md:hidden"
        >
          플레이북 목차
        </button>
      </div>
      <div id="playbook-nav-list" className={`${open ? "block" : "hidden"} mt-2 md:block`}>
        <p className="px-3 pb-1 text-xs font-semibold text-muted-foreground">플레이북</p>
        <ul className="space-y-1">
          {playbooks.map((pb) => {
            const on = pb.id === selected;
            return (
              <li key={pb.id}>
                <a href={`#${pb.id}`} onClick={close} aria-current={on ? "true" : undefined} className={item(on)}>
                  <span className="block font-mono text-xs">{pb.code}</span>
                  <span className="block leading-snug">{pb.title}</span>
                </a>
                {on && (
                  <ol aria-label={`${pb.code} 목차`} className="mt-1 mb-2 ml-3 space-y-0.5 border-l border-line pl-2">
                    {navItems(pb).map((it) => {
                      const cur = it.id === active;
                      return (
                        <li key={it.id}>
                          <a href={`#${it.id}`} onClick={close} aria-current={cur ? "location" : undefined} className={`${item(cur)} leading-snug`}>
                            {it.label}
                          </a>
                          {cur && it.scenarios.length > 0 && (
                            <div className="flex flex-wrap gap-1 px-3 py-1">
                              {it.scenarios.map((s) => (
                                <a
                                  key={s}
                                  href={`#${s}`}
                                  onClick={close}
                                  className="rounded border border-line px-1.5 py-0.5 font-mono text-xs text-body hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
                                >
                                  {s}
                                </a>
                              ))}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
