const CAMPOS = ['price', 'purchasePrice', 'stock'];

const esIgual = (a, b) => {
  if (a === '' || a === null || a === undefined || b === '' || b === null || b === undefined) return a === b;
  return Number(a) === Number(b);
};

/**
 * Fusiona la grilla del editor masivo con lo que acaba de llegar del inventario.
 *
 * El editor escucha `products` en vivo, asi que cualquier guardado -- el propio,
 * el de otra PC o el de otro usuario -- vuelve a bajar el inventario. Antes eso
 * reconstruia la grilla entera y **borraba en silencio lo que la persona estaba
 * editando**: despues "Aplicar cambios" guardaba los valores viejos y parecia
 * que el guardado no funcionaba (medido el 1-sep-2026 en la bitacora: los lotes
 * quedaban con `before` igual a `after`).
 *
 * Conserva solo los campos que la persona toco. Los demas reciben los valores
 * de la nube: editar un precio nunca debe recuperar stock vendido en otra caja.
 * Un producto que ya no esta en el inventario se descarta.
 */
export const mergePendingEdits = ({ previous = {}, fresh = {}, baseline = {} }) => {
  const resultado = { ...fresh };

  Object.entries(previous).forEach(([id, valores]) => {
    if (!resultado[id]) return;
    const original = baseline[id];
    if (!original) return;
    const pendientes = CAMPOS.filter((campo) => (
      Object.prototype.hasOwnProperty.call(valores, campo) && !esIgual(valores[campo], original[campo])
    ));
    if (pendientes.length > 0) {
      resultado[id] = { ...resultado[id] };
      pendientes.forEach((campo) => { resultado[id][campo] = valores[campo]; });
    }
  });

  return resultado;
};
