"use client";
// 12/24 E2E 점검: a crash on a screen showed only Next's bare "Application error" page, with no way back
// and no clue to report. This boundary keeps the header-less page usable: what broke, retry, home.
import Link from "next/link";
import { useEffect } from "react";
import { btn2, btnPrimary, card } from "@/components/ui";

export default function ScreenError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <div role="alert" className={`w-full max-w-[520px] space-y-4 ${card}`}>
        <h1 className="text-lg font-semibold">화면을 여는 중에 오류가 났어요</h1>
        <p className="text-sm text-muted-foreground">다시 시도해도 같으면 아래 내용을 그대로 알려 주세요.</p>
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted p-3 text-xs">
          {error.message || "알 수 없는 오류"}
          {error.digest ? `\n(digest ${error.digest})` : ""}
        </pre>
        <div className="flex gap-2">
          <button type="button" className={btnPrimary} onClick={reset}>
            다시 시도
          </button>
          <Link className={btn2} href="/">
            홈으로
          </Link>
        </div>
      </div>
    </main>
  );
}
