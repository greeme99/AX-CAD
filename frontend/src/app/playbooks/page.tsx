"use client";

import Link from "next/link";
import AppShell from "@/components/shell/AppShell";
import { DatasetList, Fact, MenuPath } from "@/components/guides/GuideParts";
import { card, link } from "@/components/ui";
import { playbooks } from "@/lib/guides/playbooks";

/** Field playbooks: one card per question asked at work, linked to the screens and sample data.
 * One page with anchors (#playbook-01, #C-1) so the static export needs no dynamic route. */
export default function PlaybooksPage() {
  return (
    <AppShell title="플레이북">
      <p className="text-sm text-body">
        현장에서 실제로 묻는 질문을 화면 순서와 테스트 데이터로 풉니다. 화면 하나하나의 사용법은{" "}
        <Link href="/manual" className={link}>
          사용설명서
        </Link>
        에 있습니다.
      </p>
      <nav aria-label="플레이북 목록" className={card}>
        <ul className="space-y-1 text-sm">
          {playbooks.map((pb) => (
            <li key={pb.id}>
              <a href={`#${pb.id}`} className={`${link} font-medium`}>
                {pb.code}. {pb.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {playbooks.map((pb) => (
        <article key={pb.id} id={pb.id} aria-labelledby={`${pb.id}-title`} className="scroll-mt-4 space-y-4">
          <header className={`${card} space-y-2`}>
            <p className="font-mono text-xs text-muted-foreground">{pb.code}</p>
            <h2 id={`${pb.id}-title`} className="text-xl font-bold text-foreground">
              {pb.title}
            </h2>
            <p className="text-sm text-body">{pb.summary}</p>
            <dl>
              <Fact label="대상">{pb.audience}</Fact>
            </dl>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              {pb.chapters.map((c) => (
                <li key={c.id}>
                  <a href={`#${pb.id}-${c.id}`} className={link}>
                    {c.title.replace(/^\d+\.\s*/, "")}
                  </a>{" "}
                  <span className="text-muted-foreground">({c.scenarios.map((s) => s.id).join(", ")})</span>
                </li>
              ))}
            </ol>
            {pb.crosswalk && (
              <p className="text-sm">
                <a href={`#${pb.id}-crosswalk`} className={link}>
                  다른 CAD 기능과 AX-CAD 화면 대응표
                </a>
              </p>
            )}
          </header>
          {pb.chapters.map((c) => (
            <section key={c.id} id={`${pb.id}-${c.id}`} aria-labelledby={`${pb.id}-${c.id}-title`} className="scroll-mt-4 space-y-3">
              <h3 id={`${pb.id}-${c.id}-title`} className="text-lg font-semibold text-foreground">
                {c.title}
              </h3>
              <p className="text-sm text-body">{c.intro}</p>
              {c.scenarios.map((s) => (
                <section key={s.id} id={s.id} aria-labelledby={`${s.id}-q`} className={`${card} scroll-mt-4 space-y-3`}>
                  <h4 id={`${s.id}-q`} className="font-semibold text-foreground">
                    <span className="mr-2 font-mono text-[var(--color-primary)]">{s.id}</span>
                    {s.question}
                  </h4>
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
                    {s.setup && <Fact label="준비">{s.setup}</Fact>}
                  </dl>
                  <ol className="list-decimal space-y-1 pl-5 text-sm text-body">
                    {s.steps.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ol>
                  <dl className="space-y-2">
                    <Fact label="확인 기준">{s.check}</Fact>
                    <Fact label="의미">{s.meaning}</Fact>
                    <Fact label="의사결정">{s.decision}</Fact>
                    <Fact label="현장 착안점">
                      <ul className="list-disc space-y-1 pl-5">
                        {s.tips.map((t) => (
                          <li key={t}>{t}</li>
                        ))}
                      </ul>
                    </Fact>
                  </dl>
                </section>
              ))}
            </section>
          ))}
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
          <section aria-labelledby={`${pb.id}-sources`} className={`${card} space-y-2`}>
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
      ))}
    </AppShell>
  );
}
