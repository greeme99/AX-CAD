"use client";

import Link from "next/link";
import AppShell from "@/components/shell/AppShell";
import { Fact, MenuPath } from "@/components/guides/GuideParts";
import { card, link } from "@/components/ui";
import { manualTopics } from "@/lib/guides/manual";

/** Online user manual: per screen how to use it, its terms and what to know. Field cases are in /playbooks. */
export default function ManualPage() {
  return (
    <AppShell guide title="사용설명서">
      <p className="text-sm text-body">
        화면마다 사용법, 용어, 알아 둘 지식을 정리했습니다. 업무 상황별 사례는{" "}
        <Link href="/playbooks" className={link}>
          플레이북
        </Link>
        에 있습니다.
      </p>
      <nav aria-label="사용설명서 목차" className={card}>
        <h2 className="mb-2 font-semibold text-foreground">목차</h2>
        <ol className="grid list-decimal gap-1 pl-5 text-sm sm:grid-cols-2">
          {manualTopics.map((t) => (
            <li key={t.id}>
              <a href={`#${t.id}`} className={link}>
                {t.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      {manualTopics.map((t) => (
        <section key={t.id} id={t.id} aria-labelledby={`${t.id}-title`} className={`${card} scroll-mt-4 space-y-3`}>
          <h2 id={`${t.id}-title`} className="text-lg font-semibold text-foreground">
            {t.title}
          </h2>
          <dl className="space-y-2">
            <Fact label="목적">{t.purpose}</Fact>
            <Fact label="메뉴 경로">
              <MenuPath path={t.path} />
            </Fact>
          </dl>
          <div>
            <h3 className="mb-1 text-sm font-semibold text-foreground">사용법</h3>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-body">
              {t.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
          <div>
            <h3 className="mb-1 text-sm font-semibold text-foreground">용어</h3>
            <dl className="space-y-1">
              {t.terms.map((x) => (
                <Fact key={x.term} label={x.term}>
                  {x.meaning}
                </Fact>
              ))}
            </dl>
          </div>
          <div>
            <h3 className="mb-1 text-sm font-semibold text-foreground">알아 둘 지식</h3>
            <ul className="list-disc space-y-1 pl-5 text-sm text-body">
              {t.knowledge.map((k) => (
                <li key={k}>{k}</li>
              ))}
            </ul>
          </div>
        </section>
      ))}
    </AppShell>
  );
}
