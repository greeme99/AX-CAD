// Playbook side menu (12/28): which playbook a page anchor belongs to, the chapter list of one
// playbook, and which chapter the reader is in. Pure, so the page and its tests share it.
import type { Playbook } from "./types";

export type PlaybookNavItem = { id: string; label: string; scenarios: string[] };

/** The playbook a hash points into: the playbook itself, one of its sections, or one of its cases. */
export function playbookIdForHash(playbooks: Playbook[], hash: string): string | null {
  let h = hash.replace(/^#/, "");
  try {
    h = decodeURIComponent(h);
  } catch {
    return null;
  }
  if (!h) return null;
  for (const pb of playbooks) {
    if (h === pb.id || h.startsWith(`${pb.id}-`)) return pb.id;
    if (pb.chapters.some((c) => c.scenarios.some((s) => s.id === h))) return pb.id;
  }
  return null;
}

/** One playbook's side-menu entries, in page order: its chapters, then the CAD crosswalk and the sources. */
export function navItems(pb: Playbook): PlaybookNavItem[] {
  const items: PlaybookNavItem[] = pb.chapters.map((c) => ({
    id: `${pb.id}-${c.id}`,
    label: c.title,
    scenarios: c.scenarios.map((s) => s.id),
  }));
  if (pb.crosswalk) items.push({ id: `${pb.id}-crosswalk`, label: "다른 CAD 기능 대응표", scenarios: [] });
  items.push({ id: `${pb.id}-refs`, label: "참고 자료", scenarios: [] });
  return items;
}

/** The section being read: the last one whose top has scrolled to within `offset` px of the window top.
 * `tops` follows `ids`; null = not on the page. Before the first section, the first one counts. */
export function activeSection(ids: string[], tops: (number | null)[], offset = 120): string | null {
  let cur: string | null = ids.at(0) ?? null;
  ids.forEach((id, i) => {
    const t = tops.at(i);
    if (t !== null && t !== undefined && t <= offset) cur = id;
  });
  return cur;
}
