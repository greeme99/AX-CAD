"use client";

import { useCallback, useEffect, useState } from "react";
import { parseProgress, STORAGE_KEY, type Progress } from "@/lib/guides/playbookProgress";

/** The reader's progress in this browser, saved on every change and kept in step across tabs. */
export function usePlaybookProgress(): [Progress, (f: (p: Progress) => Progress) => void] {
  const [p, setP] = useState<Progress>({});
  useEffect(() => {
    const load = () => setP(parseProgress(localStorage.getItem(STORAGE_KEY)));
    load();
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) load();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const update = useCallback((f: (p: Progress) => Progress) => {
    setP((cur) => {
      const next = f(cur);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // private mode or full storage: progress still works for this visit
      }
      return next;
    });
  }, []);
  return [p, update];
}
