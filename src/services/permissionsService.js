import { Platform, PermissionsAndroid } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const FIRST_RUN_PERM_KEY = '@myapp_first_run_permissions_asked';

export function getRequiredPermissionsList() {
  if (Platform.OS !== 'android') return [];

  const perms = [PermissionsAndroid.PERMISSIONS.READ_CONTACTS];

  if (Platform.Version >= 33) {
    perms.push(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      PermissionsAndroid.PERMISSIONS.READ_MEDIA_IMAGES
    );
  } else {
    perms.push(
      PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE,
      PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE
    );
  }

  return perms.filter(Boolean);
}

export async function requestFirstRunPermissions(force = false) {
  if (Platform.OS !== 'android') return {};

  try {
    if (!force) {
      const alreadyAsked = await AsyncStorage.getItem(FIRST_RUN_PERM_KEY);
      if (alreadyAsked === 'true') return {};
    }

    const perms = getRequiredPermissionsList();
    if (perms.length === 0) return {};

    const results = await PermissionsAndroid.requestMultiple(perms);
    await AsyncStorage.setItem(FIRST_RUN_PERM_KEY, 'true');
    return results;
  } catch {
    return {};
  }
}

export async function hasMediaStoragePermission() {
  if (Platform.OS !== 'android') return true;
  try {
    if (Platform.Version >= 33) {
      return PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_MEDIA_IMAGES);
    }
    const readOk = await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE
    );
    const writeOk = await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE
    );
    return readOk && writeOk;
  } catch {
    return false;
  }
}
