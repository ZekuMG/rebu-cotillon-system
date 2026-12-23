export const emptyProgress = () => ({ version: 0, quantity: 0, price: null, status: 'pending', note: '' });
export function money(cents) {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 }).format((cents || 0) / 100);
}
export const number = (value) => new Intl.NumberFormat('es-AR', { maximumFractionDigits: 3 }).format(value || 0);
export function decimal(value, { money: isMoney = false, zero = true } = {}) {
  const text = String(value).trim();
  if (!/^\d+(?:[,.]\d{1,3})?$/.test(text)) throw new Error('Escribí un número válido, sin separadores de miles.');
  const amount = Number(text.replace(',', '.'));
  if (!Number.isFinite(amount) || amount < 0 || (!zero && amount === 0) || amount > (isMoney ? 1000000000 : 1000000)) throw new Error('La cantidad está fuera de rango.');
  if (isMoney && /[,.]\d{3}$/.test(text)) throw new Error('El precio admite hasta dos decimales.');
  return isMoney ? Math.round(amount * 100) : amount;
}
export function canPlan(profile, board) {
  return Boolean(profile?.can_plan || profile?.can_manage || (profile?.can_buy && (board?.status === 'draft' || board?.buyer_id === profile.id)));
}
export const isBuyer = (profile, board) => Boolean(profile?.can_buy && board?.status === 'active' && board.buyer_id === profile.id);
export const remaining = (item) => Math.max(0, item.quantity - (item.progress?.quantity || 0));
export function projectBoard(board, operations) {
  if (!board) return board;
  let result = structuredClone(board);
  for (const op of operations) {
    if (op.conflict) {
      // A rejected close must retain its total/note while allowing the buyer
      // to resolve newly arrived proposals before reviewing that close again.
      if (op.action === 'finish') continue;
      break;
    }
    const p = op.payload;
    if (op.action === 'progress' && result.trip_id === p.trip_id && result.items[p.item_id]) {
      const item = result.items[p.item_id];
      // An HTTP response can be lost after commit. Never overlay an operation
      // onto a newer server version while its idempotent receipt is being checked.
      if ((item.progress?.version || 0) <= p.expected_progress_version) {
        item.progress = { ...p.progress, version: p.expected_progress_version + 1 };
      }
    } else if (op.action === 'plan' && result.trip_id === p.trip_id) {
      if (result.status === 'draft' || p.accept_own) {
        const old = result.items[p.item_id];
        if ((old?.plan_version || 0) > p.expected_plan_version) continue;
        if (p.remove && old?.progress?.quantity > 0) result.items[p.item_id] = { ...old, quantity: 0, removed: true, plan_version: old.plan_version + 1 };
        else if (p.remove) delete result.items[p.item_id];
        else result.items[p.item_id] = { ...p.item, plan_version: p.expected_plan_version + 1, progress: result.items[p.item_id]?.progress || emptyProgress() };
      }
    } else if (op.action === 'decide' && result.trip_id === p.trip_id && result.proposals[p.proposal_id]) {
      const proposal = result.proposals[p.proposal_id];
      const old = result.items[proposal.item_id];
      if (p.accept) {
        if ((old?.plan_version || 0) !== p.expected_plan_version) continue;
        if (proposal.item) result.items[proposal.item_id] = { ...proposal.item, plan_version: (old?.plan_version || 0) + 1, progress: old?.progress || emptyProgress() };
        else if (old?.progress?.quantity > 0) result.items[proposal.item_id] = { ...old, quantity: 0, removed: true, plan_version: old.plan_version + 1 };
        else delete result.items[proposal.item_id];
      }
      delete result.proposals[p.proposal_id];
    }
  }
  return result;
}
export function totals(board) {
  const items = Object.values(board?.items || {});
  return {
    count: items.length,
    handled: items.filter((i) => i.progress?.status !== 'pending').length,
    estimated: items.reduce((sum, i) => sum + Math.round(i.quantity * i.price), 0),
    purchased: items.reduce((sum, i) => sum + Math.round((i.progress?.quantity || 0) * (i.progress?.price ?? i.price)), 0),
    provisional: items.some((i) => i.progress?.quantity > 0 && i.progress.price === null),
  };
}
