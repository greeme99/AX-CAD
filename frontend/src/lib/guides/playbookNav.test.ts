import { describe, expect, it } from "vitest";
import { activeSection, navItems, playbookIdForHash } from "./playbookNav";
import { playbooks } from "./playbooks";

describe("playbook side menu", () => {
  it("finds the playbook behind any anchor on the page", () => {
    expect(playbookIdForHash(playbooks, "")).toBeNull();
    expect(playbookIdForHash(playbooks, "#playbook-02")).toBe("playbook-02");
    for (const pb of playbooks) {
      for (const it of navItems(pb)) expect(playbookIdForHash(playbooks, `#${it.id}`), it.id).toBe(pb.id);
      for (const c of pb.chapters) for (const s of c.scenarios) expect(playbookIdForHash(playbooks, `#${s.id}`), s.id).toBe(pb.id);
    }
    expect(playbookIdForHash(playbooks, "#nowhere")).toBeNull();
    expect(playbookIdForHash(playbooks, "#%E0%A4%A")).toBeNull(); // broken escape: ignored, not thrown
  });

  it("lists each chapter by its numbered title, then the crosswalk and the sources", () => {
    const pb = playbooks.at(0)!;
    const items = navItems(pb);
    expect(items.at(0)).toEqual({ id: "playbook-01-setup", label: "1. 도입 준비: 기준정보와 프로젝트", scenarios: ["P-1", "P-2", "P-3"] });
    expect(items.at(1)?.label).toBe("2. 판금·가공 부품 견적");
    expect(items.at(-1)?.id).toBe("playbook-01-refs");
    for (const p of playbooks) expect(navItems(p).length).toBe(p.chapters.length + (p.crosswalk ? 2 : 1));
  });

  it("marks the last section scrolled past the top", () => {
    const ids = ["a", "b", "c"];
    expect(activeSection(ids, [300, 900, 1500])).toBe("a");
    expect(activeSection(ids, [-400, 80, 700])).toBe("b");
    expect(activeSection(ids, [-900, -300, 100])).toBe("c");
    expect(activeSection(ids, [null, -300, null])).toBe("b");
    expect(activeSection([], [])).toBeNull();
  });
});
