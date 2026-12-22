import { useEffect, useRef } from 'react';
import type { NativeSize, SourceTransform } from '@/api/types';
import { computeLayerLayout, normalizeNativeSize } from '@/studio/layout';

type Props = {
  route: string;
  href: string;
  transform: SourceTransform;
  native: NativeSize;
  /** Place in the stack; higher is in front. */
  zIndex: number;
  selected?: boolean;
};

/**
 * Percentage-positioned wrapper + native-sized iframe scaled via CSSOM (CSP-safe).
 * Matches `/static/broadcast.js` + `broadcast-layout.js` 1:1 (native defaults, scale in wrapper).
 */
export function SourceLayer({ route, href, transform, native, zIndex, selected }: Props) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    if (iframe.dataset.href !== href) {
      iframe.dataset.href = href;
      iframe.src = href;
    }
  }, [href]);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    const iframe = iframeRef.current;
    if (!wrapper || !iframe) return;

    const apply = () => {
      const size = normalizeNativeSize(native);
      const layout = computeLayerLayout(transform, size, {
        clientWidth: wrapper.clientWidth,
        clientHeight: wrapper.clientHeight,
      });

      wrapper.style.left = `${layout.leftPct}%`;
      wrapper.style.top = `${layout.topPct}%`;
      wrapper.style.width = `${layout.widthPct}%`;
      wrapper.style.height = `${layout.heightPct}%`;
      wrapper.style.overflow = 'hidden';

      // Wrapper size already includes t.scale, so iframe scale is wrapper / native only.
      const wrapperW = wrapper.clientWidth > 0 ? wrapper.clientWidth : layout.wrapperW;
      const wrapperH = wrapper.clientHeight > 0 ? wrapper.clientHeight : layout.wrapperH;
      const scaleX = wrapperW / size.width;
      const scaleY = wrapperH / size.height;

      iframe.style.width = `${size.width}px`;
      iframe.style.height = `${size.height}px`;
      iframe.style.transformOrigin = 'top left';
      iframe.style.transform = `scale(${scaleX}, ${scaleY})`;
      iframe.style.opacity = String(transform.opacity ?? 1);
    };

    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [transform, native]);

  useEffect(() => {
    if (wrapperRef.current) wrapperRef.current.style.zIndex = String(zIndex);
  }, [zIndex]);

  return (
    <div
      ref={wrapperRef}
      className={`source-layer${selected ? ' selected-layer' : ''}`}
      data-route={route}
    >
      <iframe
        ref={iframeRef}
        title={`Studio layer ${route}`}
        data-route={route}
      />
    </div>
  );
}
