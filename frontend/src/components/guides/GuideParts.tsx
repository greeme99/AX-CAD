"use client";

import Link from "next/link";
import { useState } from "react";
import { btn2, link } from "@/components/ui";
import { DATASETS, downloadDataset } from "@/lib/guides/datasets";
import type { DatasetId, ScreenLink } from "@/lib/guides/types";

/** Menu path "프로젝트 › 도면 › 뷰어": steps with a route are links; steps that need an id are plain text. */
export function MenuPath({ path }: { path: ScreenLink[] }) {
  return (
    <ol aria-label="메뉴 경로" className="flex flex-wrap items-center gap-1 text-sm">
      {path.map((s, i) => (
        <li key={`${s.label}-${i}`} className="flex items-center gap-1">
          {i > 0 && <span aria-hidden="true" className="text-muted-foreground">›</span>}
          {s.to ? (
            <Link href={s.to} className={`${link} font-medium`}>
              {s.label}
            </Link>
          ) : (
            <span className="text-body">{s.label}</span>
          )}
        </li>
      ))}
    </ol>
  );
}

export function DatasetList({ ids }: { ids: DatasetId[] }) {
  const [busy, setBusy] = useState<DatasetId | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!ids.length) return null;
  async function get(id: DatasetId) {
    setBusy(id);
    setError(null);
    try {
      await downloadDataset(id);
    } catch {
      setError("샘플 파일을 내려받지 못했습니다. 다시 시도해 주세요.");
    } finally {
      setBusy(null);
    }
  }
  return (
    <ul className="space-y-2">
      {ids.map((id) => {
        const d = DATASETS[id];
        return (
          <li key={id} className="flex flex-wrap items-center gap-2 text-sm">
            <button type="button" onClick={() => void get(id)} disabled={busy === id} className={btn2}>
              {busy === id ? "준비 중..." : `${d.label} 내려받기`}
            </button>
            <span className="font-mono text-xs text-muted-foreground">{d.fileName}</span>
            <span className="w-full text-xs text-muted-foreground">{d.note}</span>
          </li>
        );
      })}
      {error && (
        <li role="alert" className="text-sm text-red-700">
          {error}
        </li>
      )}
    </ul>
  );
}

/** Label-value row used by both guides ("목적", "확인 기준" …). */
export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 text-sm sm:grid-cols-[7rem_1fr]">
      <dt className="font-medium text-muted-foreground">{label}</dt>
      <dd className="text-foreground">{children}</dd>
    </div>
  );
}
