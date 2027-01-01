/**
 * Lokal-først billedmotor med automatisk upload til Firebase Storage (`src/data/cafe-media-service.js`).
 * - Komprimerer billeder i browseren via `<canvas>` (maks. 1200 px bredde, JPEG ~80-120 KB).
 * - Gemmer altid først i lokal IndexedDB (`vih_cafe_media_v1`), så billeder virker øjeblikkeligt i dag uden Firestore-bloat.
 * - Så snart Firebase Storage er slået til i projektet, uploades ventende billeder automatisk til `fagcafe/{semId}/{offeringId}/{imgId}.jpg`,
 *   og fagets `cafe.images` opdateres med den permanente download-URL.
 */

const MEDIA_DB_NAME = 'vih_cafe_media_v1';
const MEDIA_STORE = 'blobs';

/** @type {Promise<IDBDatabase> | null} */
let dbPromise = null;
/** @type {Map<string, string>} */
const objectUrlCache = new Map();

function openMediaDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB ikke tilgængelig'));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(MEDIA_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MEDIA_STORE)) {
          db.createObjectStore(MEDIA_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Kunne ikke åbne lokal billed-database'));
    });
  }
  return dbPromise;
}

/**
 * Gemmer en komprimeret Blob lokalt i IndexedDB.
 * @param {string} blobId
 * @param {Blob} blob
 */
async function putLocalBlob(blobId, blob) {
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readwrite');
    tx.objectStore(MEDIA_STORE).put(blob, blobId);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Henter en lokal Blob fra IndexedDB.
 * @param {string} blobId
 * @returns {Promise<Blob | null>}
 */
async function getLocalBlob(blobId) {
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readonly');
    const req = tx.objectStore(MEDIA_STORE).get(blobId);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Sletter en lokal Blob når den ikke længere bruges (fx efter upload til Storage).
 * @param {string} blobId
 */
export async function deleteLocalCafeBlob(blobId) {
  if (!blobId) return;
  const cached = objectUrlCache.get(blobId);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(blobId);
  }
  try {
    const db = await openMediaDb();
    await new Promise((resolve) => {
      const tx = db.transaction(MEDIA_STORE, 'readwrite');
      tx.objectStore(MEDIA_STORE).delete(blobId);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch {}
}

/**
 * Komprimerer et billed-File/Blob i browseren til maks. `maxEdge` px i JPEG (kvalitet 0.82).
 * @param {File | Blob} file
 * @param {number} [maxEdge=1200]
 * @returns {Promise<Blob>}
 */
async function compressCafeImageFile(file, maxEdge = 1200) {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Kunne ikke indlæse billede'));
      el.src = bitmapUrl;
    });
    const natW = /** @type {HTMLImageElement} */ (img).naturalWidth || 1200;
    const natH = /** @type {HTMLImageElement} */ (img).naturalHeight || 800;
    const longestEdge = Math.max(natW, natH);
    const scale = longestEdge > maxEdge ? maxEdge / longestEdge : 1;
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(/** @type {HTMLImageElement} */ (img), 0, 0, targetW, targetH);

    const outBlob = await new Promise((resolve) => {
      canvas.toBlob((b) => resolve(b || file), 'image/jpeg', 0.82);
    });
    return /** @type {Blob} */ (outBlob);
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

/**
 * Forsøger at uploade en Blob til Firebase Storage. Returnerer `null` hvis Storage ikke er slået til endnu.
 * @param {string} storagePath
 * @param {Blob} blob
 * @returns {Promise<string | null>}
 */
async function tryUploadBlobToFirebaseStorage(storagePath, blob) {
  try {
    const [{ getApps }, storageMod] = await Promise.all([import('firebase/app'), import('firebase/storage')]);
    const apps = getApps();
    if (!apps || apps.length === 0) return null;
    const app = apps[0];
    if (!app.options?.storageBucket) return null;

    const storage = storageMod.getStorage(app);
    const fileRef = storageMod.ref(storage, storagePath);
    await storageMod.uploadBytes(fileRef, blob, {
      contentType: blob.type || 'image/jpeg',
      cacheControl: 'public, max-age=31536000'
    });
    const downloadUrl = await storageMod.getDownloadURL(fileRef);
    return downloadUrl || null;
  } catch {
    return null;
  }
}

/**
 * Indlæser et billede (drag/drop, filvælger eller Ctrl+V):
 * 1) Komprimerer i browseren.
 * 2) Forsøger direkte upload til Firebase Storage hvis aktivt.
 * 3) Falder ellers gnidningsfrit tilbage til lokal IndexedDB (`pendingUpload: true`), klar til automatisk sync!
 *
 * @param {{ file: File | Blob, semId: string, offeringId: string }} opts
 * @returns {Promise<import('../domain/fagcafe-engine.js').CafeImageItem>}
 */
export async function ingestCafeImage({ file, semId, offeringId }) {
  const compressed = await compressCafeImageFile(file, 1200);
  const imgId = `cimg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const storagePath = `fagcafe/${semId}/${offeringId}/${imgId}.jpg`;

  const remoteUrl = await tryUploadBlobToFirebaseStorage(storagePath, compressed);
  if (remoteUrl) {
    return {
      id: imgId,
      url: remoteUrl,
      focus: 'center',
      pendingUpload: false
    };
  }

  const localBlobId = `${semId}::${offeringId}::${imgId}`;
  await putLocalBlob(localBlobId, compressed);
  return {
    id: imgId,
    url: '',
    localBlobId,
    focus: 'center',
    pendingUpload: true
  };
}

/**
 * Returnerer en visnings-URL til et `CafeImageItem` (enten permanent URL eller lokal ObjectURL fra IndexedDB).
 * @param {import('../domain/fagcafe-engine.js').CafeImageItem} img
 * @returns {Promise<string>}
 */
export async function resolveCafeImageDisplayUrl(img) {
  if (!img) return '';
  if (img.url) return img.url;
  if (!img.localBlobId) return '';
  if (objectUrlCache.has(img.localBlobId)) {
    return objectUrlCache.get(img.localBlobId) || '';
  }
  try {
    const blob = await getLocalBlob(img.localBlobId);
    if (!blob) return '';
    const objUrl = URL.createObjectURL(blob);
    objectUrlCache.set(img.localBlobId, objUrl);
    return objUrl;
  } catch {
    return '';
  }
}

/**
 * Gennemgår alle lokalt gemte Fagcafe-billeder på det aktive semester og uploader dem til Firebase Storage,
 * så snart Storage er slået til. Returnerer `{ uploaded, remaining }`.
 *
 * @param {any} store
 * @returns {Promise<{ uploaded: number, remaining: number }>}
 */
export async function syncPendingCafeUploads(store) {
  const sem = store?.getSemester?.();
  if (!sem) return { uploaded: 0, remaining: 0 };

  let uploaded = 0;
  let remaining = 0;

  for (const off of sem.offerings || []) {
    if (!off || off.archived || !Array.isArray(off.cafe?.images)) continue;
    let changed = false;
    const nextImages = [];

    for (const img of off.cafe.images) {
      if (img?.pendingUpload && img?.localBlobId) {
        const blob = await getLocalBlob(img.localBlobId);
        if (!blob) {
          remaining++;
          nextImages.push(img);
          continue;
        }
        const storagePath = `fagcafe/${sem.id}/${off.id}/${img.id}.jpg`;
        const remoteUrl = await tryUploadBlobToFirebaseStorage(storagePath, blob);
        if (remoteUrl) {
          uploaded++;
          changed = true;
          await deleteLocalCafeBlob(img.localBlobId);
          nextImages.push({
            id: img.id,
            url: remoteUrl,
            focus: img.focus || 'center',
            pendingUpload: false
          });
        } else {
          remaining++;
          nextImages.push(img);
        }
      } else {
        nextImages.push(img);
      }
    }

    if (changed) {
      const nextCafe = { ...off.cafe, images: nextImages };
      if (typeof store.autoSaveOffering === 'function') {
        await store.autoSaveOffering(off.id, { cafe: nextCafe }, 'Synkroniserede Fagcafe-billede', true);
      } else {
        off.cafe = nextCafe;
      }
    }
  }

  return { uploaded, remaining };
}
