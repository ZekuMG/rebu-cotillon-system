import { client } from './api.js';
import { readCache, writeCache } from './store.js';
export async function compressPhoto(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error('Elegí una foto válida.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url; await image.decode();
    const ratio = Math.min(1, 1000 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas'); canvas.width = Math.round(image.width * ratio); canvas.height = Math.round(image.height * ratio);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', .75));
    if (!blob || blob.size > 512000) throw new Error('La foto es demasiado grande. Elegí otra imagen.');
    return blob;
  } finally { URL.revokeObjectURL(url); }
}
export async function photo(uid, path) {
  const cached = await readCache(uid, `photo:${path}`);
  if (cached) return cached;
  const { data, error } = await client.storage.from('rebu-purchase-photos').download(path);
  if (error) throw error;
  await writeCache(uid, `photo:${path}`, data);
  return data;
}
