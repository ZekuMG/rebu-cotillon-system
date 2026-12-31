import { CLOUD_SELECTS } from './cloudSelects.js';
import { projectOfflineTarget } from './offlineActionCatalog.js';
import { offlineValueFingerprint } from './offlineActionQueue.js';

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const editable = {
  clients: new Set(['name', 'member_number', 'dni', 'phone', 'email', 'birth_date', 'extraInfo', 'social_connections', 'is_active']),
  expenses: new Set(['amount', 'description', 'category', 'payment_method', 'payment_breakdown', 'expense_date']),
};

const conflict = table => Object.assign(new Error(
  `El ${table === 'clients' ? 'socio' : 'gasto'} cambió en otra caja o ya no está disponible. No se aplicó el cambio. Actualizá los datos y volvé a abrir la ficha.`,
), { code: 'REBU_RECORD_CONFLICT' });

const unavailable = () => Object.assign(new Error(
  'Falta habilitar la edición con control de cambios en la base. No se guardó la operación.',
), { code: 'REBU_RECORD_UPDATE_UNAVAILABLE' });

function checkError(error, table) {
  if (!error) return;
  if (error.code === 'PT409') throw conflict(table);
  if (['PGRST202', 'PGRST204', '42703', '42883'].includes(error.code)) throw unavailable();
  throw error;
}

// An old local snapshot has no revision. A fresh revision is usable only if
// all the values seen when the form opened still match. Never rebase an edit
// that already has a revision, even if another PC restored the old values.
async function originalRevision({ supabase, table, id, original, mapRows }) {
  if (String(original?.id) !== String(id) || !id || original?.is_active === false) throw conflict(table);
  if (original.edit_revision != null) {
    if (!uuid.test(original.edit_revision)) throw conflict(table);
    return original.edit_revision;
  }
  if (typeof mapRows !== 'function') throw unavailable();
  const { data, error } = await supabase.from(table).select(CLOUD_SELECTS[table]).eq('id', id).maybeSingle();
  checkError(error, table);
  if (!data) throw conflict(table);
  if (!uuid.test(data.edit_revision)) throw unavailable();
  const current = projectOfflineTarget(table, mapRows([data])[0]);
  if (!current) throw conflict(table);
  delete current.edit_revision;
  if (offlineValueFingerprint(current) !== offlineValueFingerprint(projectOfflineTarget(table, original))) {
    throw conflict(table);
  }
  return data.edit_revision;
}

// Never route an unsuccessful guarded edit through updateWithSchemaFallback.
// A missing column must fail the operation, not remove the write condition.
export async function updateGuardedRecord({ supabase, table, id, original, payload, points, mapRows }) {
  if (!Object.hasOwn(editable, table) || !payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.keys(payload).some(key => !editable[table].has(key) || payload[key] === undefined)) {
    throw new Error('Los campos de la edición no son válidos.');
  }
  const hasPoints = points != null;
  if (hasPoints && (table !== 'clients' || !Number.isSafeInteger(points) || points < 0)) {
    throw new Error('Los puntos deben ser un número entero mayor o igual a cero.');
  }
  if ('is_active' in payload && (payload.is_active !== false || Object.keys(payload).length !== 1 || hasPoints)) {
    throw new Error('La baja del socio debe confirmarse por separado.');
  }
  if (!Object.keys(payload).length && !hasPoints) throw new Error('No hay cambios para guardar.');

  const revision = await originalRevision({ supabase, table, id, original, mapRows });
  const { data, error } = table === 'expenses'
    ? await supabase.from('expenses').update(payload).eq('id', id).eq('edit_revision', revision)
      .select(CLOUD_SELECTS.expenses).maybeSingle()
    : await supabase.rpc('update_client_if_current', {
      p_client_id: id, p_revision: revision, p_patch: payload, p_points: points ?? null,
    });
  checkError(error, table);
  if (!data) throw conflict(table);
  if (String(data.id) !== String(id) || !uuid.test(data.edit_revision) || data.edit_revision === revision) {
    // An unexpected successful response is ambiguous. Keep the journal entry
    // in review, without retrying or claiming that no write occurred.
    throw new Error('No se pudo comprobar el resultado de la edición. Revisá la ficha antes de repetir el cambio.');
  }
  return { data };
}
