// 12/23 속도 점검: the public demo's API runs on Render's free plan, which sleeps after 15 idle
// minutes and takes about a minute to wake. The login screen starts waking it while the user types,
// and any wait longer than SLOW_MS says why the screen is still loading.
export const SLOW_MS = 3000;
export const WAKE_TEXT = "서버 응답을 기다리고 있어요. 한동안 쓰지 않았다면 서버가 깨어나는 데 최대 1분쯤 걸려요.";

/** Pings the API's health check without waiting on it; true once the server answers. */
export function wakeServer(fetcher: typeof fetch = fetch): Promise<boolean> {
  return fetcher("/api/health", { cache: "no-store" }).then(
    (r) => r.ok,
    () => false,
  );
}
