// 12/23 속도 점검: the public demo's API runs on Render's free plan, which sleeps after 15 idle
// minutes and takes about a minute to wake. The login screen starts waking it while the user types,
// and any wait longer than SLOW_MS says why the screen is still loading.
export const SLOW_MS = 3000;
export const WAKE_TEXT = "서버 응답을 기다리고 있어요. 한동안 쓰지 않았다면 서버가 깨어나는 데 최대 2분쯤 걸려요.";

/** Pings the API's health check without waiting on it; true once the server answers. */
export function wakeServer(fetcher: typeof fetch = fetch): Promise<boolean> {
  return fetcher("/api/health", { cache: "no-store" }).then(
    (r) => r.ok,
    () => false,
  );
}

/** 12/24: the web host's proxy gives up (502/504) before a sleeping server finishes waking, and the
 * server itself can answer 503 while it starts. These mean "not up yet", not a broken request. */
export const WAKE_STATUS = new Set([502, 503, 504]);
export const WAKE = { tries: 30, gapMs: 5000 }; // about 2.5 minutes in all; tests shorten the gap
// 12/24: a 502 on a POST can also mean the server restarted mid-request (out of memory on the
// free plan), so the text names both causes instead of blaming a cold start
export const WAKE_FAIL_TEXT =
  "서버가 요청을 끝내지 못했어요. 서버가 깨어나는 중이었거나, 작업이 커서 서버가 다시 시작됐을 수 있어요. 1~2분 뒤에 다시 해 보고, 같은 오류가 나면 요소 크기를 키우는 등 작업을 줄여 주세요.";

/** Waits until the API answers its health check, or gives up after WAKE.tries; false if stopped. */
export async function waitAwake(signal?: AbortSignal | null, fetcher: typeof fetch = fetch): Promise<boolean> {
  for (let i = 0; i < WAKE.tries; i++) {
    if (signal?.aborted) return false;
    if (await wakeServer(fetcher)) return true;
    await new Promise((r) => setTimeout(r, WAKE.gapMs));
  }
  return false;
}
