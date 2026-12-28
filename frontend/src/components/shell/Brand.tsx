// The AX-CAD mark: an ink square with stacked layers (app header and workbench headers).
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center rounded-lg bg-[var(--color-text-main)] text-[var(--color-bg-surface)]"
    >
      <svg xmlns="http://www.w3.org/2000/svg" width={size * 0.57} height={size * 0.57} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <polygon points="12 2 2 7 12 12 22 7 12 2" />
        <polyline points="2 17 12 22 22 17" />
        <polyline points="2 12 12 17 22 12" />
      </svg>
    </span>
  );
}

/** Brand for full-screen workbenches: not a link, so leaving still goes through the unsaved-edit guard. */
export function WorkbenchBrand() {
  return (
    <span className="flex shrink-0 items-center gap-2 font-semibold text-foreground">
      <BrandMark size={24} />
      AX-CAD
    </span>
  );
}
