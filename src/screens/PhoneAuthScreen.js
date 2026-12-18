import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Modal,
} from 'react-native';
import {
  COUNTRY_CODES,
  normalizePhoneNumber,
  isValidE164,
} from '../utils/phone';
import { registerWithPhone, signInWithPhone } from '../services/authService';
import { getSupabaseConfig } from '../config/supabaseConfig';
import SupabaseSetupModal from '../components/SupabaseSetupModal';

export default function PhoneAuthScreen({ onAuthSuccess, theme }) {
  const [mode, setMode] = useState('register'); // 'register' | 'login'
  const [countryCode, setCountryCode] = useState('+92');
  const [phoneInput, setPhoneInput] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [about, setAbout] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [ccModalVisible, setCcModalVisible] = useState(false);
  const [setupVisible, setSetupVisible] = useState(false);
  const [isConfigured, setIsConfigured] = useState(true);

  const checkConfig = async () => {
    const cfg = await getSupabaseConfig();
    setIsConfigured(cfg.configured);
  };

  useEffect(() => {
    checkConfig();
  }, []);

  const normalizedPhone = normalizePhoneNumber(countryCode, phoneInput);

  const handleSubmit = async () => {
    setError('');
    if (!isConfigured) {
      setSetupVisible(true);
      return;
    }

    if (!isValidE164(normalizedPhone)) {
      setError('Enter a valid phone number (e.g. 3001234567).');
      return;
    }
    if (pin.trim().length < 6) {
      setError('PIN / Password must be at least 6 characters.');
      return;
    }
    if (mode === 'register' && !displayName.trim()) {
      setError('Please enter your display name.');
      return;
    }

    try {
      setLoading(true);
      const res =
        mode === 'register'
          ? await registerWithPhone({
              phoneNumber: normalizedPhone,
              pin: pin.trim(),
              displayName: displayName.trim(),
              about: about.trim(),
            })
          : await signInWithPhone({
              phoneNumber: normalizedPhone,
              pin: pin.trim(),
            });

      setLoading(false);
      onAuthSuccess && onAuthSuccess(res);
    } catch (err) {
      setLoading(false);
      setError(err.message || 'Authentication failed. Please try again.');
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.brandHeader}>
          <View style={[styles.logoCircle, { backgroundColor: theme.primary }]}>
            <Text style={styles.logoEmoji}>💬</Text>
          </View>
          <Text style={[styles.appTitle, { color: theme.textPrimary }]}>MyApp Chat</Text>
          <Text style={[styles.appSubtitle, { color: theme.textSecondary }]}>
            Fast, real-time messaging via your phone number
          </Text>
        </View>

        {!isConfigured ? (
          <TouchableOpacity
            style={[styles.warningBanner, { backgroundColor: theme.dangerLight, borderColor: theme.danger }]}
            onPress={() => setSetupVisible(true)}
          >
            <Text style={[styles.warningText, { color: theme.danger }]}>
              ⚠️ Supabase not connected yet. Tap here to enter your Project URL & Anon Key.
            </Text>
          </TouchableOpacity>
        ) : null}

        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          {/* Mode Switcher */}
          <View style={[styles.tabRow, { backgroundColor: theme.inputBg }]}>
            <TouchableOpacity
              style={[
                styles.tabBtn,
                mode === 'register' && { backgroundColor: theme.primary },
              ]}
              onPress={() => {
                setMode('register');
                setError('');
              }}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: mode === 'register' ? '#ffffff' : theme.textSecondary },
                ]}
              >
                Create Account
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.tabBtn,
                mode === 'login' && { backgroundColor: theme.primary },
              ]}
              onPress={() => {
                setMode('login');
                setError('');
              }}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: mode === 'login' ? '#ffffff' : theme.textSecondary },
                ]}
              >
                Sign In
              </Text>
            </TouchableOpacity>
          </View>

          {/* Phone Number Row */}
          <Text style={[styles.label, { color: theme.textSecondary }]}>Phone Number</Text>
          <View style={styles.phoneRow}>
            <TouchableOpacity
              style={[styles.ccBtn, { backgroundColor: theme.inputBg, borderColor: theme.border }]}
              onPress={() => setCcModalVisible(true)}
            >
              <Text style={[styles.ccText, { color: theme.textPrimary }]}>{countryCode} ▾</Text>
            </TouchableOpacity>

            <TextInput
              style={[
                styles.phoneInput,
                { backgroundColor: theme.inputBg, color: theme.textPrimary, borderColor: theme.border },
              ]}
              value={phoneInput}
              onChangeText={setPhoneInput}
              placeholder="300 1234567"
              placeholderTextColor={theme.textMuted}
              keyboardType="phone-pad"
            />
          </View>

          {normalizedPhone ? (
            <Text style={[styles.normalizedHint, { color: theme.primaryAccent }]}>
              Registered ID: {normalizedPhone}
            </Text>
          ) : null}

          {mode === 'register' ? (
            <>
              <Text style={[styles.label, { color: theme.textSecondary }]}>Display Name</Text>
              <TextInput
                style={[
                  styles.input,
                  { backgroundColor: theme.inputBg, color: theme.textPrimary, borderColor: theme.border },
                ]}
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="e.g. Ali Hassan"
                placeholderTextColor={theme.textMuted}
              />

              <Text style={[styles.label, { color: theme.textSecondary }]}>About (Optional)</Text>
              <TextInput
                style={[
                  styles.input,
                  { backgroundColor: theme.inputBg, color: theme.textPrimary, borderColor: theme.border },
                ]}
                value={about}
                onChangeText={setAbout}
                placeholder="Hey there! I am using MyApp."
                placeholderTextColor={theme.textMuted}
              />
            </>
          ) : null}

          <Text style={[styles.label, { color: theme.textSecondary }]}>
            Security PIN / Password (6+ chars)
          </Text>
          <View
            style={[
              styles.pinRow,
              { backgroundColor: theme.inputBg, borderColor: theme.border },
            ]}
          >
            <TextInput
              style={[styles.pinInput, { color: theme.textPrimary }]}
              value={pin}
              onChangeText={setPin}
              placeholder="Enter 6+ digit PIN or password"
              placeholderTextColor={theme.textMuted}
              secureTextEntry={!showPin}
            />
            <TouchableOpacity onPress={() => setShowPin(!showPin)} style={styles.eyeBtn}>
              <Text style={{ fontSize: 16 }}>{showPin ? '🙈' : '👁️'}</Text>
            </TouchableOpacity>
          </View>

          {error ? (
            <View style={[styles.errorBox, { backgroundColor: theme.dangerLight }]}>
              <Text style={[styles.errorText, { color: theme.danger }]}>{error}</Text>
            </View>
          ) : null}

          <TouchableOpacity
            style={[styles.submitBtn, { backgroundColor: theme.primary }]}
            onPress={handleSubmit}
            disabled={loading}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.submitBtnText}>
                {mode === 'register' ? 'Register Phone & Start Chatting →' : 'Sign In →'}
              </Text>
            )}
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={styles.configLink} onPress={() => setSetupVisible(true)}>
          <Text style={[styles.configLinkText, { color: theme.textSecondary }]}>
            ⚡ Configure Supabase Connection
          </Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Country Code Picker Modal */}
      <Modal
        visible={ccModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCcModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.ccCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={[styles.ccTitle, { color: theme.textPrimary }]}>Select Country Code</Text>
            {COUNTRY_CODES.map(item => (
              <TouchableOpacity
                key={item.code}
                style={[styles.ccOption, { borderBottomColor: theme.border }]}
                onPress={() => {
                  setCountryCode(item.code);
                  setCcModalVisible(false);
                }}
              >
                <Text style={[styles.ccOptionText, { color: theme.textPrimary }]}>{item.label}</Text>
                {countryCode === item.code ? (
                  <Text style={{ color: theme.primary, fontWeight: '700' }}>✓</Text>
                ) : null}
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              style={styles.ccCloseBtn}
              onPress={() => setCcModalVisible(false)}
            >
              <Text style={{ color: theme.textSecondary, fontWeight: '600' }}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <SupabaseSetupModal
        visible={setupVisible}
        onClose={() => setSetupVisible(false)}
        onSaved={checkConfig}
        theme={theme}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  brandHeader: {
    alignItems: 'center',
    marginBottom: 22,
  },
  logoCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    elevation: 4,
  },
  logoEmoji: { fontSize: 30 },
  appTitle: { fontSize: 24, fontWeight: '800' },
  appSubtitle: { fontSize: 13.5, marginTop: 4, textAlign: 'center' },
  warningBanner: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  warningText: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
    elevation: 2,
  },
  tabRow: {
    flexDirection: 'row',
    borderRadius: 10,
    padding: 4,
    marginBottom: 14,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
  },
  tabText: { fontSize: 13.5, fontWeight: '700' },
  label: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 10,
    marginBottom: 5,
  },
  phoneRow: { flexDirection: 'row', gap: 8 },
  ccBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  ccText: { fontSize: 14, fontWeight: '700' },
  phoneInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  normalizedHint: {
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 4,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14.5,
  },
  pinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
  },
  pinInput: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14.5,
  },
  eyeBtn: { paddingHorizontal: 12 },
  errorBox: {
    borderRadius: 10,
    padding: 10,
    marginTop: 12,
  },
  errorText: { fontSize: 12.5, fontWeight: '600' },
  submitBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 16,
  },
  submitBtnText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  configLink: {
    marginTop: 18,
    alignItems: 'center',
    paddingVertical: 8,
  },
  configLinkText: {
    fontSize: 13,
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    padding: 24,
  },
  ccCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
  },
  ccTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 10,
  },
  ccOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  ccOptionText: { fontSize: 14.5 },
  ccCloseBtn: {
    alignItems: 'center',
    marginTop: 12,
    paddingVertical: 6,
  },
});
