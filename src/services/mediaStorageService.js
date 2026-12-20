import { Platform } from 'react-native';
import RNFS from 'react-native-fs';
import { bytesToBase64 } from './cryptoService';

const MEDIA_SUBFOLDER = 'Media/My App chat photos';

export function getAppMediaPhotosDir() {
  const baseDir =
    Platform.OS === 'android'
      ? RNFS.ExternalDirectoryPath || RNFS.DocumentDirectoryPath
      : RNFS.DocumentDirectoryPath;
  return `${baseDir}/${MEDIA_SUBFOLDER}`;
}

export function getPublicPicturesPhotosDir() {
  if (Platform.OS !== 'android' || !RNFS.PicturesDirectoryPath) return null;
  return `${RNFS.PicturesDirectoryPath}/My App chat photos`;
}

async function ensureDirExists(dirPath) {
  if (!dirPath) return;
  const exists = await RNFS.exists(dirPath);
  if (!exists) {
    await RNFS.mkdir(dirPath);
  }
}

function getExtensionFromMime(mimeType) {
  const m = String(mimeType || '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  return 'jpg';
}

function sanitizeFilenameId(id) {
  return String(id || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '_');
}

export async function saveDecryptedPhotoToStorage({ bytes, messageId, mimeType }) {
  const dir = getAppMediaPhotosDir();
  await ensureDirExists(dir);

  const ext = getExtensionFromMime(mimeType);
  const fileName = `IMG_${sanitizeFilenameId(messageId)}.${ext}`;
  const fullPath = `${dir}/${fileName}`;

  const b64 = bytesToBase64(bytes);
  await RNFS.writeFile(fullPath, b64, 'base64');

  // Also attempt to save to public Pictures/My App chat photos on supported Android versions
  try {
    const publicDir = getPublicPicturesPhotosDir();
    if (publicDir) {
      await ensureDirExists(publicDir);
      const publicPath = `${publicDir}/${fileName}`;
      await RNFS.writeFile(publicPath, b64, 'base64');
      if (typeof RNFS.scanFile === 'function') {
        await RNFS.scanFile(publicPath);
      }
    }
  } catch {
    // Scoped storage on Android 11+ may restrict Pictures root; app Media/My App chat photos still succeeds
  }

  return `file://${fullPath}`;
}

export async function copyPickedPhotoToStorage({ sourceUri, messageId, mimeType }) {
  if (!sourceUri) return null;
  const dir = getAppMediaPhotosDir();
  await ensureDirExists(dir);

  const ext = getExtensionFromMime(mimeType);
  const fileName = `IMG_${sanitizeFilenameId(messageId)}.${ext}`;
  const fullPath = `${dir}/${fileName}`;

  const cleanSource = sourceUri.startsWith('file://') ? sourceUri.slice(7) : sourceUri;
  await RNFS.copyFile(cleanSource, fullPath);
  return `file://${fullPath}`;
}

export async function fileExistsAtUri(uri) {
  if (!uri) return false;
  const cleanPath = uri.startsWith('file://') ? uri.slice(7) : uri;
  try {
    return await RNFS.exists(cleanPath);
  } catch {
    return false;
  }
}
