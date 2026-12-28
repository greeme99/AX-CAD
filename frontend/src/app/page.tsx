"use client";

import Link from "next/link";
import QuickCad from "@/components/cad/QuickCad";
import { usePlaybookProgress } from "@/components/guides/usePlaybookProgress";
import AppShell, { useMe } from "@/components/shell/AppShell";
import { btnPrimary, card, Err, Loading } from "@/components/ui";
import { errText, type List, type Project } from "@/lib/api";
import { nextCase, percent, playbookTally, resumePlaybook } from "@/lib/guides/playbookProgress";
import { playbooks } from "@/lib/guides/playbooks";
import { useApi } from "@/lib/useApi";

// 이어서 하기: the playbook under way, its progress and the next case to open
function ContinueCard() {
  const [p, , sync] = usePlaybookProgress();
  const pb = resumePlaybook(p, playbooks);
  const t = pb && playbookTally(p, pb);
  const pct = t ? percent(t) : 100;
  const next = pb && nextCase(p, pb);
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <div className="flex flex-col gap-4 rounded-[var(--radius-card)] bg-[#12161e] p-5 text-[#e6eaf2] md:col-span-2 xl:col-span-1">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] tracking-wider text-[#98a2b6]">이어서 하기{pb ? ` · ${pb.code}` : ""}</p>
          <h3 className="mt-1 text-base font-semibold text-white">{pb ? pb.title : "플레이북을 모두 마쳤습니다"}</h3>
        </div>
        <svg width="64" height="64" viewBox="0 0 64 64" role="img" aria-label={`진도 ${sync === "loading" ? "불러오는 중" : `${pct}%`}`} className="shrink-0">
          <circle cx="32" cy="32" r={r} fill="none" stroke="#2a3140" strokeWidth="6" />
          <circle
            cx="32"
            cy="32"
            r={r}
            fill="none"
            stroke="#6e8bff"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - pct / 100)}
            transform="rotate(-90 32 32)"
            className="transition-[stroke-dashoffset] duration-300"
          />
          <text x="32" y="37" textAnchor="middle" className="fill-white font-mono text-[13px] font-semibold">
            {sync === "loading" ? "…" : `${pct}%`}
          </text>
        </svg>
      </div>
      {t && (
        <p className="text-sm text-[#c6cedd]">
          사례 {t.total}개 중 <span className="font-semibold text-white tabular-nums">{t.done}</span>개 완료
        </p>
      )}
      {next && (
        <p className="rounded-[var(--radius-btn)] bg-white/5 px-3 py-2.5 text-sm text-[#d6dbe5]">
          <span className="mr-1.5 font-mono text-xs font-semibold text-[#8aa2ff]">{next.id}</span>
          {next.question}
        </p>
      )}
      <Link
        href={next ? `/playbooks#${encodeURIComponent(next.id)}` : "/playbooks"}
        className="mt-auto inline-flex items-center justify-center rounded-[var(--radius-btn)] bg-white px-3.5 py-2 text-sm font-semibold text-[#0e1525] transition-colors hover:bg-[#e6eaf2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8aa2ff]"
      >
        {next ? `${next.id} 이어서 하기` : "플레이북 보기"}
      </Link>
    </div>
  );
}

function Home() {
  const me = useMe();
  const { data, error } = useApi<List<Project>>("/projects");
  // ponytail: newest-created stands in for "recent"; needs last-opened tracking server side
  const recent = data?.items.toSorted((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6);
  return (
    <div className="space-y-10">
      {!me.local && <p className="-mt-3 text-sm text-body">{me.user_name}님, 오늘 작업을 이어 가세요.</p>}
      <QuickCad hideTitle extra={<ContinueCard />} />
      <section className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <h2 className="text-lg font-semibold text-foreground">내 프로젝트</h2>
          <Link href="/projects" className="text-sm font-medium text-[var(--color-primary)] hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            전체 보기
          </Link>
        </div>
        <Err text={error && errText(error)} />
        {!data ? (
          !error && <Loading />
        ) : recent!.length === 0 ? (
          <div className={`${card} flex flex-col items-start gap-3`}>
            <p className="text-sm text-body">참여 중인 프로젝트가 없습니다. 프로젝트를 만들면 도면과 견적을 함께 관리할 수 있습니다.</p>
            <Link href="/projects" className={btnPrimary}>
              프로젝트 만들기
            </Link>
          </div>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {recent!.map((p) => (
              <li key={p.project_id}>
                <Link
                  href={`/projects/${p.project_id}`}
                  className="card-hover-interactive block overflow-hidden rounded-[var(--radius-card)] border border-line bg-card focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <div className="space-y-1 p-5">
                    <span className="block text-base font-semibold text-foreground">{p.project_name}</span>
                    <span className="block text-sm text-body">고객사: {p.customer_name ?? "-"}</span>
                  </div>
                  {/* title block strip, as in the corner of a drawing sheet */}
                  <dl className="grid grid-cols-[1.4fr_1fr_1fr] border-t border-line bg-[var(--color-bg-subtle)] font-mono text-xs">
                    <div className="border-r border-line px-3 py-2">
                      <dt className="text-[10px] tracking-wider text-muted-foreground">코드</dt>
                      <dd className="truncate text-foreground">{p.project_code}</dd>
                    </div>
                    <div className="border-r border-line px-3 py-2">
                      <dt className="text-[10px] tracking-wider text-muted-foreground">도면</dt>
                      <dd className="text-foreground tabular-nums">{p.document_count}개</dd>
                    </div>
                    <div className="px-3 py-2">
                      <dt className="text-[10px] tracking-wider text-muted-foreground">등록</dt>
                      <dd className="text-foreground tabular-nums">{p.created_at.slice(0, 10)}</dd>
                    </div>
                  </dl>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function HomePage() {
  return (
    <AppShell title="홈">
      <Home />
    </AppShell>
  );
}
