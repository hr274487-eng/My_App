import AsyncStorage from '@react-native-async-storage/async-storage';

// Paste your Supabase project credentials here before building, OR configure them inside the app!
export const DEFAULT_SUPABASE_URL = 'https://yfycasanvofuwdtymqxd.supabase.co';
export const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlmeWNhc2Fudm9mdXdkdHltcXhkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc2MDUzMzgsImV4cCI6MjExMzE4MTMzOH0.jlgturV1QjynS4QhAJ0yHU1SjS2A1rEVy92CyPPOv9k';

const STORAGE_KEY_URL = '@myapp_supabase_url';
const STORAGE_KEY_KEY = '@myapp_supabase_anon_key';

export function isValidSupabaseConfig(url, anonKey) {
  return (
    typeof url === 'string' &&
    url.startsWith('https://') &&
    !url.includes('YOUR_PROJECT_ID') &&
    typeof anonKey === 'string' &&
    anonKey.length > 20 &&
    !anonKey.includes('YOUR_SUPABASE_ANON_KEY')
  );
}

export async function getSupabaseConfig() {
  try {
    const [savedUrl, savedKey] = await Promise.all([
      AsyncStorage.getItem(STORAGE_KEY_URL),
      AsyncStorage.getItem(STORAGE_KEY_KEY),
    ]);
    const url = (savedUrl || DEFAULT_SUPABASE_URL).trim().replace(/\/+$/, '');
    const anonKey = (savedKey || DEFAULT_SUPABASE_ANON_KEY).trim();
    return {
      url,
      anonKey,
      configured: isValidSupabaseConfig(url, anonKey),
    };
  } catch {
    return {
      url: DEFAULT_SUPABASE_URL,
      anonKey: DEFAULT_SUPABASE_ANON_KEY,
      configured: isValidSupabaseConfig(DEFAULT_SUPABASE_URL, DEFAULT_SUPABASE_ANON_KEY),
    };
  }
}

export async function saveSupabaseConfig(url, anonKey) {
  const cleanUrl = (url || '').trim().replace(/\/+$/, '');
  const cleanKey = (anonKey || '').trim();
  await AsyncStorage.setItem(STORAGE_KEY_URL, cleanUrl);
  await AsyncStorage.setItem(STORAGE_KEY_KEY, cleanKey);
  return {
    url: cleanUrl,
    anonKey: cleanKey,
    configured: isValidSupabaseConfig(cleanUrl, cleanKey),
  };
}
