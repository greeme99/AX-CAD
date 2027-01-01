"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import AppShell from "@/components/shell/AppShell";
import PlaybookNav from "@/components/guides/PlaybookNav";
import { DatasetList, Fact, MenuPath } from "@/components/guides/GuideParts";
import { CaseChecklist, ChapterFlow, ProgressBar, ProgressBoard, StatusBadge } from "@/components/guides/PlaybookProgress";
import { usePlaybookProgress, type ProgressSync } from "@/components/guides/usePlaybookProgress";
import { card, link } from "@/components/ui";
import { activeSection, navItems, playbookIdForHash } from "@/lib/guides/playbookNav";
import { caseStatus, chapterTally, ticked, tally, type Progress } from "@/lib/guides/playbookProgress";
import { playbooks } from "@/lib/guides/playbooks";
import type { Playbook } from "@/lib/guides/types";

/** Field playbooks: one card per question asked at work, linked to the screens and sample data.
 * One page with anchors (#playbook-01, #C-1) so the static export needs no dynamic route. The side
 * menu picks one playbook at a time (12/28); an anchor into another playbook opens that one. Each
 * case is a checklist the reader ticks; the ticks feed a board per playbook and a flow per chapter. */
export default function PlaybooksPage() {
  const [selected, setSelected] = useState(playbooks[0].id);
  const [active, setActive] = useState<string | null>(null);
  const [progress, update, sync] = usePlaybookProgress();
  return (
    <AppShell guide title="플레이북" sidebar={<PlaybookNav playbooks={playbooks} selected={selected} active={active} progress={progress} />}>
      <p className="text-sm text-body">
        현장에서 실제로 묻는 질문을 화면 순서와 테스트 데이터로 풉니다. 왼쪽 메뉴에서 플레이북과 장을 고르세요. 화면 하나하나의 사용법은{" "}
        <Link href="/manual" className={link}>
          사용설명서
        </Link>
        에 있습니다.
      </p>
      <PlaybookBody selected={selected} onSelect={setSelected} onActive={setActive} progress={progress} update={update} sync={sync} />
    </AppShell>
  );
}

/** Mounted only once the shell has the user, so the anchors it scrolls to are on the page. */
type Update = (f: (p: Progress) => Progress) => void;

function PlaybookBody({
  selected,
  onSelect,
  onActive,
  progress,
  update,
  sync,
}: {
  selected: string;
  onSelect: (id: string) => void;
  onActive: (id: string | null) => void;
  progress: Progress;
  update: Update;
  sync: ProgressSync;
}) {
  const pb = playbooks.find((p) => p.id === selected) ?? playbooks[0];
  const [target, setTarget] = useState<{ id: string; n: number } | null>(null);

  // the hash picks the playbook; the anchor is scrolled to once that playbook is drawn
  useEffect(() => {
    let n = 0;
    const fromHash = () => {
      const h = window.location.hash.slice(1);
      const id = playbookIdForHash(playbooks, h);
      if (!id) return;
      onSelect(id);
      setTarget({ id: decodeURIComponent(h), n: ++n });
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [onSelect]);
  useEffect(() => {
    if (target && pb.id === playbookIdForHash(playbooks, target.id)) document.getElementById(target.id)?.scrollIntoView();
  }, [target, pb.id]);

  // the chapter being read, for the side menu
  useEffect(() => {
    const ids = navItems(pb).map((i) => i.id);
    let raf = 0;
    const spy = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() =>
        onActive(activeSection(ids, ids.map((id) => document.getElementById(id)?.getBoundingClientRect().top ?? null))),
      );
    };
    spy();
    window.addEventListener("scroll", spy, { passive: true, capture: true });
    window.addEventListener("resize", spy);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", spy, { capture: true });
      window.removeEventListener("resize", spy);
    };
  }, [pb, onActive]);

  return <PlaybookArticle pb={pb} p={progress} update={update} sync={sync} />;
}

function PlaybookArticle({ pb, p, update, sync }: { pb: Playbook; p: Progress; update: Update; sync: ProgressSync }) {
  return (
      <article id={pb.id} aria-labelledby={`${pb.id}-title`} className="scroll-mt-4 space-y-4">
        <header className={`${card} space-y-2`}>
          <p className="font-mono text-xs text-muted-foreground">{pb.code}</p>
          <h2 id={`${pb.id}-title`} className="text-xl font-bold text-foreground">
            {pb.title}
          </h2>
          <p className="text-sm text-body">{pb.summary}</p>
          <dl>
            <Fact label="대상">{pb.audience}</Fact>
          </dl>
          <ProgressBoard pb={pb} p={p} update={update} sync={sync} />
          {pb.crosswalk && (
            <p className="text-sm">
              <a href={`#${pb.id}-crosswalk`} className={link}>
                다른 CAD 기능과 AX-CAD 화면 대응표
              </a>
            </p>
          )}
        </header>
        {pb.chapters.map((c) => {
          const ct = chapterTally(p, c);
          return (
            <section key={c.id} id={`${pb.id}-${c.id}`} aria-labelledby={`${pb.id}-${c.id}-title`} className="scroll-mt-4 space-y-3">
              <div className="space-y-2">
                <h3 id={`${pb.id}-${c.id}-title`} className="text-lg font-semibold text-foreground">
                  {c.title}
                </h3>
                <p className="text-sm text-body">{c.intro}</p>
                <div className="flex items-center gap-3">
                  <span className="shrink-0 text-xs text-muted-foreground">
                    사례 {ct.done}/{ct.total} 완료
                  </span>
                  <div className="flex-1">
                    <ProgressBar t={ct} label={`${c.title} 진도`} />
                  </div>
                </div>
                <ChapterFlow c={c} p={p} />
              </div>
              {c.scenarios.map((s) => {
                const st = caseStatus(p, s);
                const t = tally(p, [s]);
                return (
                  <section
                    key={s.id}
                    id={s.id}
                    aria-labelledby={`${s.id}-q`}
                    data-status={st}
                    className={`${card} scroll-mt-4 space-y-3 border-l-4 ${st === "done" ? "border-l-[var(--color-success-text)]" : st === "doing" ? "border-l-[var(--color-warning-text)]" : "border-l-line"}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h4 id={`${s.id}-q`} className="font-semibold text-foreground">
                        <span className="mr-2 font-mono text-[var(--color-primary)]">{s.id}</span>
                        {s.question}
                      </h4>
                      <StatusBadge status={st}>
                        {st === "todo" ? "시작 전" : st === "done" ? "완료" : `진행 중 ${ticked(p, s).length}/${s.steps.length + 1}`}
                      </StatusBadge>
                    </div>
                    <ProgressBar t={t} label={`${s.id} 진도`} />
                    <div className="space-y-2 rounded-lg bg-[var(--color-bg-subtle)] p-3">
                      <p className="text-xs font-semibold text-muted-foreground">준비</p>
                      <dl className="space-y-2">
                        <Fact label="화면">
                          <MenuPath path={s.path} />
                        </Fact>
                        {(s.datasets.length > 0 || s.data) && (
                          <Fact label="테스트 데이터">
                            {s.data && <p className="mb-1">{s.data}</p>}
                            <DatasetList ids={s.datasets} />
                          </Fact>
                        )}
                        {s.setup && <Fact label="시작 상태">{s.setup}</Fact>}
                      </dl>
                    </div>
                    <CaseChecklist s={s} p={p} update={update} />
                    <details className="group rounded-lg border border-line">
                      <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                        더 알아보기: 의미 · 의사결정 · 현장 착안점
                      </summary>
                      <dl className="space-y-2 px-3 pb-3">
                        <Fact label="의미">{s.meaning}</Fact>
                        <Fact label="의사결정">{s.decision}</Fact>
                        <Fact label="현장 착안점">
                          <ul className="list-disc space-y-1 pl-5">
                            {s.tips.map((x) => (
                              <li key={x}>{x}</li>
                            ))}
                          </ul>
                        </Fact>
                      </dl>
                    </details>
                  </section>
                );
              })}
            </section>
          );
        })}
        {pb.crosswalk && (
          <section aria-labelledby={`${pb.id}-crosswalk-title`} id={`${pb.id}-crosswalk`} className={`${card} scroll-mt-4 space-y-2`}>
            <h3 id={`${pb.id}-crosswalk-title`} className="font-semibold text-foreground">
              다른 CAD 기능과 AX-CAD 화면 대응표
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem] text-left text-sm">
                <caption className="sr-only">업무별 오토캐드·퓨전·NX·솔리드웍스 기능과 AX-CAD 화면</caption>
                <thead className="text-muted-foreground">
                  <tr>
                    {["업무", "오토캐드", "퓨전", "NX", "솔리드웍스", "AX-CAD 화면", "AX-CAD에서 하는 일"].map((h) => (
                      <th key={h} scope="col" className="border-b border-line px-2 py-1.5 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pb.crosswalk.map((r) => (
                    <tr key={r.task} className="border-b border-line align-top">
                      <th scope="row" className="px-2 py-1.5 font-medium text-foreground">
                        {r.task}
                      </th>
                      <td className="px-2 py-1.5 text-body">{r.autocad}</td>
                      <td className="px-2 py-1.5 text-body">{r.fusion}</td>
                      <td className="px-2 py-1.5 text-body">{r.nx}</td>
                      <td className="px-2 py-1.5 text-body">{r.solidworks}</td>
                      <td className="px-2 py-1.5">
                        <MenuPath path={[r.screen]} />
                      </td>
                      <td className="px-2 py-1.5 text-body">{r.use}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
        <section id={`${pb.id}-refs`} aria-labelledby={`${pb.id}-sources`} className={`${card} scroll-mt-4 space-y-2`}>
          <h3 id={`${pb.id}-sources`} className="font-semibold text-foreground">
            참고 자료
          </h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-body">
            {pb.sources.map((x) => (
              <li key={x.title}>
                {x.url ? (
                  <a href={x.url} target="_blank" rel="noopener noreferrer" className={link}>
                    {x.title}
                  </a>
                ) : (
                  <span className="font-mono text-xs">{x.title}</span>
                )}
                : {x.note}
              </li>
            ))}
          </ul>
        </section>
      </article>
  );
}
