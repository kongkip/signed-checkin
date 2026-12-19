type AnchorRect = { top: number; bottom: number; left: number; right: number };

export type ASLPlacementInput = {
  viewportWidth: number;
  viewportHeight: number;
  offsetLeft?: number;
  offsetTop?: number;
  headerHeight?: number;
  footerHeight?: number;
  anchor?: AnchorRect;
  panelHeight: number;
};

const GAP = 12;
const MAX_WIDTH = 440;
const clamp = (n: number, low: number, high: number) =>
  Math.max(low, Math.min(n, Math.max(low, high)));

/** Viewport coordinates; no value participates in the underlying page layout. */
export function getASLPlacement({
  viewportWidth, viewportHeight, offsetLeft = 0, offsetTop = 0,
  headerHeight = 0, footerHeight = 0, anchor, panelHeight,
}: ASLPlacementInput) {
  const left = offsetLeft + GAP;
  const right = offsetLeft + viewportWidth - GAP;
  // Footer gets priority when space is constrained (e.g. landscape phones).
  const bottom = Math.max(offsetTop + GAP + 1, offsetTop + viewportHeight - footerHeight - GAP);
  const top = Math.min(offsetTop + headerHeight + GAP, bottom - 1);
  const maxHeight = bottom - top;
  const mobile = viewportWidth < 640;
  const width = Math.max(1, Math.min(mobile ? viewportWidth - GAP * 2 : MAX_WIDTH, right - left));
  const height = Math.min(Math.max(1, panelHeight), maxHeight);
  if (mobile || !anchor) {
    return { width, maxHeight, left: mobile ? left : right - width, top: bottom - height };
  }
  const candidates = [
    { left: anchor.left, top: anchor.bottom + GAP },
    { left: anchor.right - width, top: anchor.bottom + GAP },
    { left: anchor.left, top: anchor.top - height - GAP },
    { left: anchor.right - width, top: anchor.top - height - GAP },
    { left: anchor.right + GAP, top: anchor.top },
    { left: anchor.left - width - GAP, top: anchor.top },
  ];
  const fit = candidates.find(p =>
    p.left >= left && p.left + width <= right && p.top >= top && p.top + height <= bottom);
  const p = fit ?? candidates[0];
  return { width, maxHeight, left: clamp(p.left, left, right - width),
    top: clamp(p.top, top, bottom - height) };
}
