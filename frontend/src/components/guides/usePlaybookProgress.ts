"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { applyCases, changedCases, mergeProgress, parseProgress, STORAGE_KEY, type Progress } from "@/lib/guides/playbookProgress";

/** Where progress is kept: with the signed-in account, or (server out of reach) in this browser. */
export type ProgressSync = "loading" | "account" | "local";
type Saved = { progress: Progress; updated_at: string | null };
const URL = "/me/playbook-progress";
const DELAY = 400; // a burst of ticks goes up as one request

function readLocal(): Progress {
  try {
    return parseProgress(localStorage.getItem(STORAGE_KEY));
  } catch {
    return {};
  }
}

function writeLocal(p: Progress) {
  try {
    if (Object.keys(p).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // private mode or full storage: progress still works for this visit
  }
}

/** The reader's progress (12/28): kept with their account so every PC and browser shows the same
 * ticks. Only changed cases are sent, so two open browsers don't undo each other. When the server
 * can't be reached the ticks stay in this browser and join the account on the next load. */
export function usePlaybookProgress(): [Progress, (f: (p: Progress) => Progress) => void, ProgressSync] {
  const [p, setP] = useState<Progress>({});
  const [sync, setSync] = useState<ProgressSync>("loading");
  const cur = useRef<Progress>({});
  const syncRef = useRef<ProgressSync>("loading");
  const pending = useRef<Progress>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = (next: Progress) => {
    cur.current = next;
    setP(next);
  };
  const mode = (s: ProgressSync) => {
    syncRef.current = s;
    setSync(s);
  };

  const load = useCallback(async () => {
    if (Object.keys(pending.current).length) return; // our own change is on its way; keep it
    try {
      const saved = await api<Saved>(URL);
      let next = parseProgress(JSON.stringify(saved.progress ?? {}));
      const local = readLocal();
      if (Object.keys(local).length) {
        // ticks this browser kept on its own (before 12/28, or while offline) join the account once
        const merged = mergeProgress(next, local);
        const diff = changedCases(next, merged);
        if (Object.keys(diff).length) next = parseProgress(JSON.stringify((await api<Saved>(URL, { method: "PATCH", json: { cases: diff } })).progress));
        writeLocal({});
      }
      show(next);
      mode("account");
    } catch {
      if (syncRef.current !== "account") {
        show(readLocal());
        mode("local");
      }
    }
  }, []);

  useEffect(() => {
    void load();
    // another PC may have ticked since: look again when the reader comes back to this tab
    const onVisible = () => {
      if (document.visibilityState === "visible" && syncRef.current === "account") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  const flush = useCallback(async () => {
    timer.current = null;
    const cases = pending.current;
    if (!Object.keys(cases).length) return;
    pending.current = {};
    try {
      await api<Saved>(URL, { method: "PATCH", json: { cases } });
    } catch {
      // not saved to the account: keep it in this browser so the next load brings it in
      writeLocal(applyCases(readLocal(), cases));
    }
  }, []);

  const update = useCallback(
    (f: (p: Progress) => Progress) => {
      const prev = cur.current;
      const next = f(prev);
      show(next);
      const diff = changedCases(prev, next);
      if (!Object.keys(diff).length) return;
      if (syncRef.current !== "account") {
        writeLocal(next);
        return;
      }
      pending.current = { ...pending.current, ...diff };
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), DELAY);
    },
    [flush],
  );

  return [p, update, sync];
}
