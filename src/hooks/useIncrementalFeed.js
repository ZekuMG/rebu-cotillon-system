import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_THRESHOLD = 300;

export default function useIncrementalFeed(items = [], options = {}) {
  const {
    batchSize: regularBatchSize = DEFAULT_BATCH_SIZE,
    compactBatchSize,
    threshold = DEFAULT_THRESHOLD,
    resetKey,
    preserveOnAppend = false,
  } = options;

  // Elegir el lote al montar. Cambiarlo al redimensionar descartaría las filas ya cargadas.
  const [compact] = useState(() => Boolean(compactBatchSize) && typeof window !== 'undefined' && window.innerHeight <= 800);
  const batchSize = compact && compactBatchSize ? compactBatchSize : regularBatchSize;
  const safeItems = useMemo(() => (Array.isArray(items) ? items : []), [items]);
  const scrollRef = useRef(null);
  // Al cambiar de búsqueda, no montar primero todos los lotes de la anterior.
  const [expanded, setExpanded] = useState(null);
  const reset = expanded && (
    expanded.key !== resetKey ||
    expanded.size !== batchSize ||
    (!preserveOnAppend && expanded.length !== safeItems.length)
  );
  if (reset) setExpanded(null);
  const visibleCount = Math.min(reset || !expanded ? batchSize : expanded.count, safeItems.length);
  // Una lista recién montada ya empieza arriba. Escribir scrollTop en ese
  // momento fuerza el cálculo del diseño antes de terminar el montaje.
  const previousKey = useRef(resetKey);
  useLayoutEffect(() => {
    if (Object.is(previousKey.current, resetKey)) return;
    previousKey.current = resetKey;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [resetKey]);

  const handleScroll = useCallback(
    (event) => {
      const element = event.currentTarget;
      const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;

      if (remaining > threshold || (element.scrollTop === 0 && remaining > 0)) return;

      // Al paginar desde el servidor, reservar el próximo lote sin volver al inicio.
      if (visibleCount < safeItems.length || (preserveOnAppend && visibleCount && expanded?.count !== visibleCount + batchSize)) {
        setExpanded({ key: resetKey, size: batchSize, length: safeItems.length, count: visibleCount + batchSize });
      }
    },
    [batchSize, expanded?.count, preserveOnAppend, resetKey, safeItems.length, threshold, visibleCount]
  );

  // Una grilla alta puede necesitar más de un lote antes de permitir scroll.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || visibleCount >= safeItems.length) return;
    const fill = () => {
      if (element.clientHeight && element.scrollHeight <= element.clientHeight) {
        handleScroll({ currentTarget: element });
      }
    };
    const observer = new ResizeObserver(fill);
    observer.observe(element);
    return () => observer.disconnect();
  }, [handleScroll, safeItems.length, visibleCount]);

  const visibleItems = useMemo(() => safeItems.slice(0, visibleCount), [safeItems, visibleCount]);

  return {
    scrollRef,
    visibleItems,
    visibleCount,
    totalItems: safeItems.length,
    hasMore: visibleCount < safeItems.length,
    handleScroll,
  };
}
