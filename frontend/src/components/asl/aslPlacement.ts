type AnchorRect = { top: number; bottom: number; left: number; right: number };
type Placement = { left: number; top: number; width: number; maxHeight: number };

export type ASLMetrics = {
  width: number;
  height: number;
  frameWidth: number;
  frameHeight: number;
};

export type ASLPlacementInput = {
  viewportWidth: number;
  viewportHeight: number;
  offsetLeft?: number;
  offsetTop?: number;
  headerHeight?: number;
  footerHeight?: number;
  anchor?: AnchorRect;
  avoid?: AnchorRect[];
  /** Action controls that must stay visible even if secondary content is covered. */
  primaryAvoid?: AnchorRect[];
  panelHeight: number;
  metrics?: ASLMetrics;
};

const GAP = 12;
const MAX_WIDTH = 440;
const MIN_WIDTH = 200;
const clamp = (n: number, low: number, high: number) =>
  Math.max(low, Math.min(n, Math.max(low, high)));

function intersects(a: AnchorRect, b: AnchorRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function boundsOf(left: number, top: number, width: number, height: number): AnchorRect {
  return { left, top, right: left + width, bottom: top + height };
}

function heightForWidth(width: number, panelHeight: number, metrics?: ASLMetrics): number {
  if (!metrics || metrics.frameWidth <= 0 || metrics.width <= 0) return panelHeight;
  const frameWidth = Math.max(0, width - (metrics.width - metrics.frameWidth));
  const frameHeight = frameWidth * (metrics.frameHeight / metrics.frameWidth);
  return metrics.height - metrics.frameHeight + frameHeight;
}

/** Viewport coordinates; no value participates in the underlying page layout. */
export function getASLPlacement({
  viewportWidth, viewportHeight, offsetLeft = 0, offsetTop = 0,
  headerHeight = 0, footerHeight = 0, anchor, avoid = [], primaryAvoid, panelHeight, metrics,
}: ASLPlacementInput): Placement {
  const left = offsetLeft + GAP;
  const right = offsetLeft + viewportWidth - GAP;
  // Footer gets priority when space is constrained (e.g. landscape phones).
  const bottom = Math.max(offsetTop + GAP + 1, offsetTop + viewportHeight - footerHeight - GAP);
  const top = Math.min(offsetTop + headerHeight + GAP, bottom - 1);
  const maxHeight = bottom - top;
  const mobile = viewportWidth < 640;
  const naturalWidth = Math.max(1, Math.min(mobile ? viewportWidth - GAP * 2 : MAX_WIDTH, right - left));
  const obstacleTiers = [avoid];
  if (primaryAvoid) obstacleTiers.push(primaryAvoid);
  const obstaclesFor = (tier: AnchorRect[]) => (anchor ? [...tier, anchor] : tier);

  const attempt = (
    width: number,
    height: number,
    obstacles: AnchorRect[],
  ): Placement | null => {
    const clear = (x: number, y: number) => {
      if (x < left || x + width > right || y < top || y + height > bottom) return false;
      const rect = boundsOf(x, y, width, height);
      return !obstacles.some((obstacle) => intersects(rect, obstacle));
    };
    const horizontal = mobile ? left : right - width;
    const preferred: Array<{ left: number; top: number }> = [];
    if (anchor) {
      preferred.push({ left: horizontal, top: anchor.bottom + GAP });
      if (!mobile) preferred.push({ left: anchor.right - width, top: anchor.bottom + GAP });
      preferred.push({ left: horizontal, top: anchor.top - height - GAP });
      if (!mobile) preferred.push({ left: anchor.right - width, top: anchor.top - height - GAP });
      if (!mobile) {
        preferred.push({ left: anchor.right + GAP, top: anchor.top });
        preferred.push({ left: anchor.left - width - GAP, top: anchor.top });
      }
    }
    preferred.push(
      { left: left, top: top },
      { left: right - width, top: top },
      { left: left, top: bottom - height },
      { left: right - width, top: bottom - height },
    );
    const preferredClear = preferred.find((p) => clear(p.left, p.top));
    if (preferredClear) {
      return { width, maxHeight, left: preferredClear.left, top: preferredClear.top };
    }

    // Search the remaining free space around visible actions. Candidate edges
    // come from the viewport, anchor and obstacles, and are scored so the
    // player stays as close to its trigger as possible.
    const xs = new Set<number>();
    const ys = new Set<number>();
    const addX = (value: number) => {
      if (value >= left && value + width <= right) xs.add(Math.round(value));
    };
    const addY = (value: number) => {
      if (value >= top && value + height <= bottom) ys.add(Math.round(value));
    };
    addX(left);
    addX(right - width);
    addY(top);
    addY(bottom - height);
    if (anchor) {
      addX(anchor.left);
      addX(anchor.right - width);
      addX(anchor.left - width - GAP);
      addX(anchor.right + GAP);
      addY(anchor.top);
      addY(anchor.bottom + GAP);
      addY(anchor.bottom - height);
      addY(anchor.top - height - GAP);
    }
    for (const obstacle of obstacles) {
      addX(obstacle.left);
      addX(obstacle.right);
      addX(obstacle.right + GAP);
      addX(obstacle.left - width - GAP);
      addY(obstacle.top);
      addY(obstacle.bottom);
      addY(obstacle.bottom + GAP);
      addY(obstacle.top - height - GAP);
    }
    const anchorCenterX = anchor ? (anchor.left + anchor.right) / 2 : left;
    const anchorCenterY = anchor ? (anchor.top + anchor.bottom) / 2 : top;
    let best: { left: number; top: number; score: number } | null = null;
    for (const y of ys) {
      for (const x of xs) {
        if (!clear(x, y)) continue;
        const score =
          Math.abs(x + width / 2 - anchorCenterX) + Math.abs(y + height / 2 - anchorCenterY);
        if (!best || score < best.score) best = { left: x, top: y, score };
      }
    }
    if (best) return { width, maxHeight, left: best.left, top: best.top };
    return null;
  };

  // Prefer the natural size; when actions fill the viewport, shrink the
  // floating player so its 16:9 frame can sit in a clear gap between them.
  // First keep every control clear, then relax secondary content (fields,
  // links and other ASL triggers) while still protecting primary actions.
  const minWidth = Math.min(MIN_WIDTH, naturalWidth);
  for (const tier of obstacleTiers) {
    const obstacles = obstaclesFor(tier);
    let width = Math.round(naturalWidth);
    while (width >= minWidth) {
      const height = Math.min(
        Math.max(1, heightForWidth(width, panelHeight, metrics)),
        maxHeight,
      );
      const placed = attempt(width, height, obstacles);
      if (placed) return placed;
      if (width === minWidth) break;
      width = Math.max(minWidth, width - 8);
    }
  }

  // No fully clear gap exists: keep the player inside the viewport below the
  // header and above the interpreter bar as a last-resort fallback.
  const fallbackHeight = Math.min(
    Math.max(1, heightForWidth(naturalWidth, panelHeight, metrics)),
    maxHeight,
  );
  const horizontal = mobile ? left : right - naturalWidth;
  return {
    width: naturalWidth,
    maxHeight,
    left: horizontal,
    top: clamp(anchor ? anchor.bottom + GAP : top, top, bottom - fallbackHeight),
  };
}
