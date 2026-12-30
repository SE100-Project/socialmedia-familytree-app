import { useEffect, useState, type RefObject } from 'react';

/** Số điểm ảnh ứng với một đơn vị của viewBox, để giữ cỡ chữ đọc được khi khung co lại. */
export function useSvgScale(ref: RefObject<SVGSVGElement | null>, viewSize: number): number {
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    const measure = () => {
      const size = Math.min(svg.clientWidth, svg.clientHeight);
      if (size > 0) setScale(Math.round((size / viewSize) * 50) / 50);
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [ref, viewSize]);

  return scale;
}
