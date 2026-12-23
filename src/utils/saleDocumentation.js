export const MAX_SALE_FILES = 5;
export const MAX_SALE_BYTES = 8 * 1024 * 1024;
export const MAX_SALE_NOTE = 2000;
export const SALE_FILE_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp';

export const canDocumentSale = (sale) =>
  !sale?.isHistoric && sale?.status !== 'deleted' && /^[1-9]\d*$/.test(String(sale?.id));

const formats = {
  pdf: ['application/pdf', '255044462d'],
  jpg: ['image/jpeg', 'ffd8ff'],
  png: ['image/png', '89504e470d0a1a0a'],
  webp: ['image/webp', '52494646'],
};

function checkFileType(name, header, type) {
  const ext = name.match(/\.(pdf|jpe?g|png|webp)$/i)?.[1].toLowerCase();
  const format = formats[ext === 'jpeg' ? 'jpg' : ext];
  if (!format) throw new Error('Elegí un PDF o una imagen JPG, PNG o WebP.');
  if (name.length > 180 || /[\p{Cc}/\\:*?"<>|\u202a-\u202e\u2066-\u2069]/u.test(name)) {
    throw new Error('Cambiá el nombre del archivo. Usá hasta 180 caracteres y evitá símbolos especiales.');
  }
  const [mime, signature] = format;
  const hex = Array.from(header, byte => byte.toString(16).padStart(2, '0')).join('');
  if ((type && type !== mime && type !== 'application/octet-stream') ||
      !hex.startsWith(signature) || (ext === 'webp' && hex.slice(16, 24) !== '57454250')) {
    throw new Error('El contenido de “' + name + '” no coincide con su extensión. Revisá el archivo.');
  }
  return mime;
}

export async function validateSaleFiles(existing, incoming) {
  const all = [...existing, ...incoming];
  if (all.length > MAX_SALE_FILES) throw new Error('Podés adjuntar hasta 5 archivos por venta.');
  if (all.reduce((sum, file) => sum + file.size, 0) > MAX_SALE_BYTES) {
    throw new Error('Los adjuntos superan los 8 MB. Quitá algún archivo o elegí uno más liviano.');
  }
  for (const file of incoming) {
    if (!file.size) throw new Error('El archivo “' + file.name + '” está vacío.');
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    checkFileType(file.name, header, file.type);
  }
}

// Sólo los archivos nuevos viajan en el guardado. Los existentes se
// conservan por ID en el servidor, aunque tengan el mismo nombre.
export function encodeSaleFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, content: reader.result.split(',')[1] });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function decodeSaleFile(file, content) {
  if (!content || file.size > MAX_SALE_BYTES) throw new Error('Archivo no disponible.');
  const binary = atob(content);
  if (binary.length !== file.size) throw new Error('Descarga incompleta.');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: checkFileType(file.name, bytes.subarray(0, 12)) });
}

export function saleDocumentationError(error, fallback) {
  switch (error?.code) {
    case 'PT409':
    case '40001': return 'Otra caja modificó la documentación. Copiá tu nota y volvé a abrir la venta para ver los cambios.';
    case '42501': return 'Tu sesión no tiene permiso para esta operación. Revisá el acceso al historial.';
    case 'P0002': return 'La venta o el archivo ya no está disponible para esta acción. Actualizá el historial.';
    case 'PGRST202':
    case '42883': return 'Falta habilitar las notas y los adjuntos en la base de datos de Rebu.';
    case '22023': return 'Revisá el formato, el tamaño y la cantidad de archivos.';
    default: return fallback;
  }
}
