import { useState, useSyncExternalStore } from 'react';

// La caja, el lector y la navegación pueden cambiar el texto aunque la vista
// esté desmontada. Solo se suscriben los componentes que necesitan leerlo.
export function createCatalogQuery() {
  let value = '';
  const listeners = new Set();
  return {
    get: () => value,
    set(next) {
      if (value === next) return;
      value = next;
      listeners.forEach(listener => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export default function useCatalogQuery(store) {
  const [local] = useState(createCatalogQuery);
  const query = store ?? local;
  return [useSyncExternalStore(query.subscribe, query.get), query.set];
}
