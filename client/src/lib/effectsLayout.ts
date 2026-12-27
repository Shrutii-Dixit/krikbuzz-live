// Used before the header has been measured (for example during first render).
const FALLBACK_HEADER_HEIGHT = 176;
const GAP_BELOW_HEADER = 12;

// Overlay effects start just below the sticky score header so the score stays visible.
export function effectOverlayTop(headerHeight: number): number {
  const height =
    Number.isFinite(headerHeight) && headerHeight > 0
      ? Math.ceil(headerHeight)
      : FALLBACK_HEADER_HEIGHT;
  return height + GAP_BELOW_HEADER;
}
