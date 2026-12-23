// Serialized into the sandboxed supplier window: no Node access and no writes.
function extractCasaAlbertoCart(document) {
  const text = (node) => String(node?.textContent || '').replace(/\s+/g, ' ').trim();
  const normalized = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const location = new URL(document.baseURI);
  if (location.hostname !== 'cotilloncasaalberto.com.ar' && location.hostname !== 'www.cotilloncasaalberto.com.ar') return { status: 'wrong_origin' };
  if (document.querySelector('input[type="password"]') || /\/login(?:_mobile)?\.php/i.test(location.pathname)) return { status: 'login_required' };
  const headings = [...document.querySelectorAll('h1,h2,h3,h4')].map(text).join(' ');
  const recognized = /carrito/i.test(location.pathname) || /\b(mi carrito|carrito de compras)\b/i.test(headings);
  if (!recognized) return { status: 'unrecognized', reason: 'not_cart_page' };
  const money = (value) => {
    let raw = String(value || '').replace(/\s|\$|ARS/gi, '');
    if (!/^[\d.,]+$/.test(raw)) return null;
    if (raw.includes(',')) raw = raw.replace(/\./g, '').replace(',', '.');
    else if (/\.\d{3}(?:\.|$)/.test(raw)) raw = raw.replace(/\./g, '');
    if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
    return Math.round(Number(raw) * 100);
  };
  const items = new Map(); let invalid = 0;
  for (const table of document.querySelectorAll('table')) {
    const header = [...(table.querySelector('thead tr') || table.querySelector('tr'))?.children || []].map((c) => normalized(text(c)));
    const quantityIndex = header.findIndex((v) => /cant|quantity/.test(v));
    const priceIndex = header.findIndex((v) => /precio|p\.\s*unit|valor unit/.test(v) && !/total/.test(v));
    const codeIndex = header.findIndex((v) => /codigo|cod\.|referencia/.test(v));
    const titleIndex = header.findIndex((v) => /descripcion|producto|articulo/.test(v));
    for (const row of table.querySelectorAll('tr')) {
      const link = [...row.querySelectorAll('a[href]')].find((a) => /detalle(?:_mobile)?\.php/.test(a.getAttribute('href')) && new URL(a.getAttribute('href'), location).searchParams.get('idp'));
      if (!link) continue;
      const productUrl = new URL(link.getAttribute('href'), location);
      if (productUrl.origin !== location.origin) { invalid++; continue; }
      const id = productUrl.searchParams.get('idp');
      const cells = [...row.children];
      const input = [...row.querySelectorAll('input')].find((e) => e.type === 'number' || /cant|qty|quantity/i.test(e.name + e.id));
      const qtyText = input?.value ?? text(cells[quantityIndex]);
      const quantity = /^\d+(?:[,.]\d{1,3})?$/.test(qtyText.trim()) ? Number(qtyText.replace(',', '.')) : NaN;
      const priceNode = priceIndex >= 0 ? cells[priceIndex] : row.querySelector('[data-label*="recio"], .precio, .price');
      const price = money(text(priceNode));
      const productTitle = [...row.querySelectorAll('a')].filter((a) => a.getAttribute('href') === link.getAttribute('href')).map(text).find(Boolean)
        || text(cells[titleIndex]) || row.querySelector('img')?.alt;
      if (!/^\d+$/.test(id) || !productTitle || !Number.isFinite(quantity) || quantity <= 0 || price === null) { invalid++; continue; }
      const img = row.querySelector('img');
      let image = img?.getAttribute('data-src') || img?.getAttribute('src') || '';
      if (image) { const url = new URL(image, location); image = url.protocol === 'https:' ? url.href : ''; }
      const item = { id: `ca:${id}`, title: productTitle, code: text(cells[codeIndex]), quantity, price,
        presentation: '', pack_size: null, image_url: image, photo_path: '', replaces_id: null };
      if (items.has(item.id) && JSON.stringify(items.get(item.id)) !== JSON.stringify(item)) { invalid++; continue; }
      items.set(item.id, item);
    }
  }
  if (invalid) return { status: 'unrecognized', reason: 'incomplete_product_rows', invalid_rows: invalid };
  const visibleEmpty = [...document.querySelectorAll('p, .alert, h2, h3, td')].some((node) => {
    const label = normalized(text(node));
    return label.length < 180 && node.getClientRects().length > 0
      && /carrito (?:esta )?vacio|no (?:hay|tenes|tienes) productos|sin productos en (?:el|tu) carrito/i.test(label);
  });
  if (!items.size && !visibleEmpty) return { status: 'unrecognized', reason: 'empty_not_verified' };
  return { status: 'found', verified_cart: true, items: [...items.values()] };
}

function buildCartDiscoveryScript() {
  return `(() => Array.from(document.querySelectorAll('a[href]')).map(a=>({url:new URL(a.getAttribute('href'),location.href),label:a.textContent})).filter(v=>v.url.origin===location.origin && /carrito/i.test(v.url.pathname) && !v.url.search && !/borrar|vaciar|eliminar|enviar|agregar|quitar|delete|remove/i.test(v.url.pathname)).map(v=>v.url.href)[0] || null)()`;
}
module.exports = { extractCasaAlbertoCart, buildCartDiscoveryScript, buildCartExtractionScript: () => `(${extractCasaAlbertoCart.toString()})(document)` };
