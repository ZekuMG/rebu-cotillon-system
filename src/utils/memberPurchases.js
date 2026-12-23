import { parseDateValue } from './dateParsing.js';
import { formatDateAR } from './helpers.js';

// Las ventas de la nube pueden traer solo el número de socio, y las locales su ID.
export function createLastPurchaseLookup(transactions) {
  const byId = new Map();
  const byNumber = new Map();
  const remember = (map, key, purchase) => {
    if (key == null || key === '') return;
    const previous = map.get(String(key));
    if (!previous || purchase.time > previous.time) map.set(String(key), purchase);
  };

  for (const tx of transactions || []) {
    if (!tx?.client || tx.status === 'voided' || tx.status === 'deleted') continue;
    const date = parseDateValue(tx.date);
    if (!date) continue;
    const purchase = { time: date.getTime(), date: tx.date instanceof Date ? formatDateAR(date) : tx.date };
    remember(byId, tx.client.id, purchase);
    remember(byNumber, tx.client.memberNumber, purchase);
  }

  return (member) => {
    const idMatch = byId.get(String(member.id));
    const numberMatch = byNumber.get(String(member.memberNumber));
    return numberMatch && (!idMatch || numberMatch.time > idMatch.time) ? numberMatch : idMatch;
  };
}
