/** 12/22 점검 S9: drawing shortcuts (tool letters, Delete, Enter, Esc, Ctrl+A/Z) stay off while a
 * modal dialog is open or the key comes from inside a dialog or panel, so typing or pressing a key
 * there never edits the drawing behind it. Ctrl+S and F3/F7 are checked before this and keep working. */
type Closest = { closest?: (selector: string) => unknown };
type Doc = { querySelector: (selector: string) => unknown };

export const DIALOG_SELECTOR = 'dialog, [role="dialog"], [aria-modal="true"]';

export function shortcutsBlocked(target: EventTarget | null, doc: Doc | undefined = typeof document === "undefined" ? undefined : document): boolean {
  if (doc?.querySelector("dialog[open]")) return true;
  const el = target as Closest | null;
  return typeof el?.closest === "function" && !!el.closest(DIALOG_SELECTOR);
}
