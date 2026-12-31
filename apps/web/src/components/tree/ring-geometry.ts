/** Hình học vòng tròn dùng chung cho "Vòng đời" và "Quanh tôi". Góc tính bằng radian, 0 ở đỉnh, theo chiều kim đồng hồ. */

export const FULL_TURN = Math.PI * 2;
const EPSILON = 1e-4;

export interface Sector {
  start: number;
  end: number;
  inner: number;
  outer: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface PlacedLabel {
  lines: string[];
  x: number;
  y: number;
  withIcon: boolean;
}

export function polar(radius: number, angle: number): Point {
  return { x: radius * Math.sin(angle), y: -radius * Math.cos(angle) };
}

export function isFullTurn(start: number, end: number): boolean {
  return end - start >= FULL_TURN - EPSILON;
}

const fmt = (n: number) => Number(n.toFixed(2));

function circlePath(radius: number, clockwise: boolean): string {
  const sweep = clockwise ? 1 : 0;
  return `M 0 ${fmt(-radius)} A ${fmt(radius)} ${fmt(radius)} 0 1 ${sweep} 0 ${fmt(radius)} A ${fmt(radius)} ${fmt(radius)} 0 1 ${sweep} 0 ${fmt(-radius)} Z`;
}

/** Ô hình quạt. Ô tròn đủ 360 độ vẽ bằng hai nửa cung để không biến mất. */
export function sectorPath({ start, end, inner, outer }: Sector): string {
  if (isFullTurn(start, end)) {
    return inner > 0
      ? `${circlePath(outer, true)} ${circlePath(inner, false)}`
      : circlePath(outer, true);
  }
  const large = end - start > Math.PI ? 1 : 0;
  const a = polar(outer, start);
  const b = polar(outer, end);
  if (inner <= 0) {
    return `M 0 0 L ${fmt(a.x)} ${fmt(a.y)} A ${fmt(outer)} ${fmt(outer)} 0 ${large} 1 ${fmt(b.x)} ${fmt(b.y)} Z`;
  }
  const c = polar(inner, end);
  const d = polar(inner, start);
  return [
    `M ${fmt(a.x)} ${fmt(a.y)}`,
    `A ${fmt(outer)} ${fmt(outer)} 0 ${large} 1 ${fmt(b.x)} ${fmt(b.y)}`,
    `L ${fmt(c.x)} ${fmt(c.y)}`,
    `A ${fmt(inner)} ${fmt(inner)} 0 ${large} 0 ${fmt(d.x)} ${fmt(d.y)}`,
    'Z',
  ].join(' ');
}

/** Cung mảnh (viền vợ chồng), vẽ bằng nét. */
export function arcPath(radius: number, start: number, end: number): string {
  if (isFullTurn(start, end)) return circlePath(radius, true);
  const a = polar(radius, start);
  const b = polar(radius, end);
  const large = end - start > Math.PI ? 1 : 0;
  return `M ${fmt(a.x)} ${fmt(a.y)} A ${fmt(radius)} ${fmt(radius)} 0 ${large} 1 ${fmt(b.x)} ${fmt(b.y)}`;
}

/** Thu hẹp hai cạnh bên để chừa khe giữa các ô; ô tròn đủ vòng thì giữ nguyên. */
export function withSideGap(sector: Sector, gap: number): Sector {
  const span = sector.end - sector.start;
  if (isFullTurn(sector.start, sector.end)) return sector;
  const half = Math.min(gap / 2 / sector.outer, span * 0.15);
  return { ...sector, start: sector.start + half, end: sector.end - half };
}

/** Hình chữ nhật (tâm cx, cy) có nằm trọn trong ô hay không. */
export function rectFitsSector(
  sector: Sector,
  cx: number,
  cy: number,
  width: number,
  height: number,
  pad = 3,
): boolean {
  const left = cx - width / 2;
  const right = cx + width / 2;
  const top = cy - height / 2;
  const bottom = cy + height / 2;

  const nearestX = Math.max(left, Math.min(0, right));
  const nearestY = Math.max(top, Math.min(0, bottom));
  if (sector.inner > 0 && Math.hypot(nearestX, nearestY) < sector.inner + pad) return false;

  const corners: Point[] = [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
  if (corners.some((p) => Math.hypot(p.x, p.y) > sector.outer - pad)) return false;
  if (isFullTurn(sector.start, sector.end)) return true;

  const wide = sector.end - sector.start > Math.PI;
  return corners.every((p) => {
    const fromStart = p.x * Math.cos(sector.start) + p.y * Math.sin(sector.start);
    const fromEnd = -(p.x * Math.cos(sector.end) + p.y * Math.sin(sector.end));
    return wide ? fromStart >= pad || fromEnd >= pad : fromStart >= pad && fromEnd >= pad;
  });
}

export const LABEL_CHAR_WIDTH = 0.57;
export const LABEL_LINE_HEIGHT = 1.35;
export const LABEL_ICON_SIZE = 1.25;
const RADIAL_OFFSETS = [0, 4, -4, 8, -8, 12, -12, 18, -18];
/** Lệch dần khỏi giữa ô, dùng cho ô rộng mà chữ không vừa ở giữa. */
const SIDE_FRACTIONS = [0.4, 0.6, 0.3, 0.7, 0.2, 0.8];

export interface LabelCandidate {
  lines: string[];
  withIcon?: boolean;
}

/**
 * Chọn cách viết đầu tiên nằm trọn trong ô, trả null khi không cách nào vừa. Mỗi nhóm được thử ở
 * giữa ô trước rồi mới lệch sang hai bên; hết nhóm mới xuống nhóm sau (chữ ngắn hơn).
 * Chiều rộng chữ ước lượng theo số ký tự nên không cần đo DOM.
 */
export function placeLabel(
  sector: Sector,
  groups: readonly (readonly LabelCandidate[])[],
  fontSize: number,
): PlacedLabel | null {
  const middleRadius = (sector.inner + sector.outer) / 2;

  const tryAt = (candidate: LabelCandidate, fraction: number): PlacedLabel | null => {
    if (candidate.lines.length === 0) return null;
    const withIcon = Boolean(candidate.withIcon);
    const width = Math.max(...candidate.lines.map((l) => l.length)) * fontSize * LABEL_CHAR_WIDTH;
    const height =
      candidate.lines.length * fontSize * LABEL_LINE_HEIGHT +
      (withIcon ? fontSize * LABEL_ICON_SIZE : 0);
    const angle = sector.start + (sector.end - sector.start) * fraction;
    for (const offset of RADIAL_OFFSETS) {
      const { x, y } = polar(middleRadius + offset, angle);
      if (rectFitsSector(sector, x, y, width, height)) {
        return { lines: candidate.lines, x, y, withIcon };
      }
    }
    return null;
  };

  for (const group of groups) {
    for (const candidate of group) {
      const placed = tryAt(candidate, 0.5);
      if (placed) return placed;
    }
    for (const candidate of group) {
      for (const fraction of SIDE_FRACTIONS) {
        const placed = tryAt(candidate, fraction);
        if (placed) return placed;
      }
    }
  }
  return null;
}
