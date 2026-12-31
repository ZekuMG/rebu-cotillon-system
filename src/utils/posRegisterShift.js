import { parseDateValue } from './dateParsing.js';

// Postgres puede devolver seis decimales. Reconvertir la apertura a ISO con
// Date perdería los microsegundos que identifican el turno en el servidor.
const registerTimestamp = (value) => (
  typeof value === 'string' && /(?:Z|[+-]\d\d:?\d\d)$/i.test(value) && parseDateValue(value)
    ? value : null
);

export const capturePosRegister = ({ registerOpenedAt, isRegisterClosed }) => {
  if (isRegisterClosed) throw new Error('La caja está cerrada. Abrila antes de cobrar.');
  if (!registerTimestamp(registerOpenedAt)) {
    throw new Error('No pudimos identificar la apertura de caja. Actualizá la caja antes de cobrar. El carrito se conserva.');
  }
  return { registerOpenedAt, capturedAt: new Date().toISOString() };
};

// Solo este rechazo acredita que el servidor consultó la clave bajo bloqueo
// y que no hay venta confirmada, incluso después de una respuesta perdida.
export const isUnrecordedShiftRejection = error => (
  error?.code === 'PT409' && error.details === 'REBU_POS_SHIFT_NOT_RECORDED'
);

export async function registerPosSaleForShift({ request, supabase, canUseTransactionRpcs, retryOnSupabaseClockSkew }) {
  if (!(await canUseTransactionRpcs())) {
    throw Object.assign(new Error('El registro de cobros por turno no está habilitado.'), { code: 'REBU_POS_DISABLED' });
  }
  const params = {
    p_operation_key: request.operationKey,
    // Las solicitudes anteriores a esta versión se pueden consultar por su
    // clave, pero jamás se les asigna la apertura actual al recuperarlas.
    p_expected_opened_at: registerTimestamp(request.registerOpenedAt),
    p_captured_at: registerTimestamp(request.capturedAt),
    p_sale: { ...request.salePayload, status: request.salePayload.status || 'completed' },
    p_items: request.itemsPayload,
    p_stock_deltas: request.stockDeltaByProduct || {},
    p_client_points: request.clientPointUpdates || [],
  };
  const { data, error } = await retryOnSupabaseClockSkew(() => supabase.rpc('register_pos_sale_for_shift', params));
  if (error?.code === 'PGRST202') {
    // Una base desactualizada no puede proteger contra una reapertura desde
    // otra PC. No reintentar con el registro de ventas de versiones anteriores.
    throw Object.assign(new Error('Falta actualizar la base para verificar el turno de caja. Actualizala antes de reintentar el cobro.'), { code: error.code });
  }
  if (error) throw error;
  const result = Array.isArray(data) ? data[0] : data;
  return { ...result, id: result?.id || result?.sale_id };
}
