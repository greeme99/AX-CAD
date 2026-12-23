import { describe, expect, it } from "vitest";
import { DIALOG_SELECTOR, shortcutsBlocked } from "./shortcuts";

const doc = (open: boolean) => ({ querySelector: (s: string) => (open && s === "dialog[open]" ? {} : null) });
const el = (inDialog: boolean) => ({ closest: (s: string) => (inDialog && s === DIALOG_SELECTOR ? {} : null) });

describe("shortcutsBlocked", () => {
  it("lets shortcuts through on the drawing", () => {
    expect(shortcutsBlocked(el(false) as unknown as EventTarget, doc(false))).toBe(false);
    expect(shortcutsBlocked(null, doc(false))).toBe(false);
  });
  it("blocks while a modal dialog is open, wherever the key comes from", () => {
    expect(shortcutsBlocked(el(false) as unknown as EventTarget, doc(true))).toBe(true);
    expect(shortcutsBlocked(null, doc(true))).toBe(true);
  });
  it("blocks keys from inside a dialog or side panel", () => {
    expect(shortcutsBlocked(el(true) as unknown as EventTarget, doc(false))).toBe(true);
  });
  it("works without a document (server render)", () => {
    expect(shortcutsBlocked(null, undefined)).toBe(false);
  });
});
