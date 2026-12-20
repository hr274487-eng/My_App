import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  StyleSheet,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { launchImageLibrary } from 'react-native-image-picker';
import Avatar from '../components/Avatar';
import SupabaseSetupModal from '../components/SupabaseSetupModal';
import { updateMyProfile, signOutUser } from '../services/authService';
import { uploadChatMedia } from '../services/chatService';
import {
  triggerIncomingMessageAlert,
  playMessagePing,
  pulseMessageVibration,
  openNotificationSettings,
} from '../services/notificationService';
import { getAppMediaPhotosDir } from '../services/mediaStorageService';
import { requestFirstRunPermissions } from '../services/permissionsService';

export default function ProfileSettingsScreen({
  profile,
  fcmStatus,
  onProfileUpdated,
  isDarkMode,
  onToggleTheme,
  soundEnabled,
  onToggleSound,
  onSignedOut,
  theme,
}) {
  const [displayName, setDisplayName] = useState(profile?.display_name || '');
  const [about, setAbout] = useState(profile?.about || '');
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [setupVisible, setSetupVisible] = useState(false);

  const handleSaveProfile = async () => {
    const cleanName = displayName.trim();
    if (!cleanName) {
      Alert.alert('Validation', 'Display name cannot be empty.');
      return;
    }

    try {
      setSaving(true);
      const updated = await updateMyProfile(profile.id, {
        display_name: cleanName,
        about: about.trim() || 'Hey there! I am using MyApp.',
      });
      onProfileUpdated && onProfileUpdated(updated);
      Alert.alert('Saved', 'Your profile has been updated in Supabase.');
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangeAvatar = async () => {
    try {
      const res = await launchImageLibrary({
        mediaType: 'photo',
        quality: 0.7,
        maxWidth: 720,
        maxHeight: 720,
      });
      if (res.didCancel || !res.assets || !res.assets[0]) return;

      const asset = res.assets[0];
      setUploadingAvatar(true);
      const avatarUrl = await uploadChatMedia({
        uri: asset.uri,
        mimeType: asset.type || 'image/jpeg',
        fileName: asset.fileName || 'avatar.jpg',
        userId: profile.id,
      });

      const updated = await updateMyProfile(profile.id, { avatar_url: avatarUrl });
      onProfileUpdated && onProfileUpdated(updated);
    } catch (err) {
      Alert.alert('Avatar Error', err.message || 'Could not upload avatar.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSignOut = () => {
    Alert.alert('Sign Out', 'Are you sure you want to sign out of this phone account?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          await signOutUser(profile?.id);
          onSignedOut && onSignedOut();
        },
      },
    ]);
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: theme.background }]}
      contentContainerStyle={styles.content}
    >
      {/* Profile Card */}
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.avatarSection}>
          <TouchableOpacity onPress={handleChangeAvatar} disabled={uploadingAvatar}>
            <Avatar
              name={profile?.display_name || profile?.phone_number}
              uri={profile?.avatar_url}
              size={84}
              theme={theme}
            />
          </TouchableOpacity>
          <TouchableOpacity onPress={handleChangeAvatar} disabled={uploadingAvatar}>
            <Text style={[styles.changePhotoText, { color: theme.primaryAccent }]}>
              {uploadingAvatar ? 'Uploading photo...' : 'Change Profile Photo'}
            </Text>
          </TouchableOpacity>
          <Text style={[styles.phoneBadge, { color: theme.textSecondary }]}>
            📞 {profile?.phone_number}
          </Text>
        </View>

        <Text style={[styles.label, { color: theme.textSecondary }]}>Display Name</Text>
        <TextInput
          style={[
            styles.input,
            { backgroundColor: theme.inputBg, color: theme.textPrimary, borderColor: theme.border },
          ]}
          value={displayName}
          onChangeText={setDisplayName}
        />

        <Text style={[styles.label, { color: theme.textSecondary }]}>About</Text>
        <TextInput
          style={[
            styles.input,
            { backgroundColor: theme.inputBg, color: theme.textPrimary, borderColor: theme.border },
          ]}
          value={about}
          onChangeText={setAbout}
        />

        <TouchableOpacity
          style={[styles.saveBtn, { backgroundColor: theme.primary }]}
          onPress={handleSaveProfile}
          disabled={saving}
        >
          {saving ? (
            <ActivityIndicator color="#ffffff" size="small" />
          ) : (
            <Text style={styles.saveBtnText}>Save Profile Changes</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Preferences Card */}
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>Preferences</Text>

        <View style={styles.switchRow}>
          <View>
            <Text style={[styles.switchLabel, { color: theme.textPrimary }]}>Dark Mode</Text>
            <Text style={[styles.switchSub, { color: theme.textSecondary }]}>
              WhatsApp-inspired dark theme
            </Text>
          </View>
          <Switch
            value={isDarkMode}
            onValueChange={onToggleTheme}
            trackColor={{ false: '#cbd5e1', true: theme.primary }}
            thumbColor="#ffffff"
          />
        </View>

        <View style={styles.switchRow}>
          <View>
            <Text style={[styles.switchLabel, { color: theme.textPrimary }]}>
              Message Sound & Vibration
            </Text>
            <Text style={[styles.switchSub, { color: theme.textSecondary }]}>
              Play subtle ping when incoming messages arrive
            </Text>
          </View>
          <Switch
            value={soundEnabled}
            onValueChange={onToggleSound}
            trackColor={{ false: '#cbd5e1', true: theme.primary }}
            thumbColor="#ffffff"
          />
        </View>

        <TouchableOpacity
          style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.inputBg }]}
          onPress={() => setSetupVisible(true)}
        >
          <Text style={[styles.secondaryBtnText, { color: theme.textPrimary }]}>
            ⚡ Supabase Connection Settings
          </Text>
        </TouchableOpacity>
      </View>

      {/* End-to-End Encryption Card */}
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
          🔒 End-to-End Encryption
        </Text>
        <Text style={[styles.switchSub, { color: theme.textSecondary, lineHeight: 18 }]}>
          {profile?.public_key
            ? `Active (X25519 + AES-256-GCM). Messages & photos are encrypted on your device before reaching Supabase.\nPublic Key: ${profile.public_key.slice(0, 18)}...`
            : 'Key pending initialization — sign out and sign back in to generate your E2EE keypair.'}
        </Text>
      </View>

      {/* Push Notifications & Background Optimization Card */}
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
          🔔 Notifications & Background Push
        </Text>
        <Text style={[styles.switchSub, { color: theme.textSecondary, lineHeight: 18 }]}>
          {fcmStatus?.enabled
            ? 'FCM Background Push: Connected (delivers encrypted alerts even when app is closed).'
            : `FCM Background Push: Inactive (${fcmStatus?.reason || 'add android/app/google-services.json + deploy send-push'}). Foreground Realtime popups are active.`}
        </Text>

        <TouchableOpacity
          style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.inputBg }]}
          onPress={() => {
            triggerIncomingMessageAlert('MyApp Chat', 'Test notification popup works!', '');
            if (soundEnabled) {
              playMessagePing();
              pulseMessageVibration();
            }
          }}
        >
          <Text style={[styles.secondaryBtnText, { color: theme.textPrimary }]}>
            🔔 Test Heads-Up Notification Popup
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.inputBg }]}
          onPress={openNotificationSettings}
        >
          <Text style={[styles.secondaryBtnText, { color: theme.textPrimary }]}>
            ⚙️ Open Android Notification Settings
          </Text>
        </TouchableOpacity>
      </View>

      {/* Local Database & Media Storage Card */}
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
          💾 Local Chat Database & Photos
        </Text>
        <Text style={[styles.switchSub, { color: theme.textSecondary, lineHeight: 18 }]}>
          Decrypted chats are cached in local SQLite for instant loading. Received photos are saved automatically to:
          {'\n'}
          {getAppMediaPhotosDir()}
        </Text>

        <TouchableOpacity
          style={[styles.secondaryBtn, { borderColor: theme.border, backgroundColor: theme.inputBg }]}
          onPress={async () => {
            await requestFirstRunPermissions(true);
            Alert.alert('Permissions', 'Storage, Contacts, and Notification permissions checked.');
          }}
        >
          <Text style={[styles.secondaryBtnText, { color: theme.textPrimary }]}>
            🔐 Grant Storage & Contacts Permissions
          </Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={[
          styles.logoutBtn,
          { backgroundColor: theme.dangerLight, borderColor: theme.danger },
        ]}
        onPress={handleSignOut}
      >
        <Text style={[styles.logoutText, { color: theme.danger }]}>🚪 Sign Out</Text>
      </TouchableOpacity>

      <SupabaseSetupModal
        visible={setupVisible}
        onClose={() => setSetupVisible(false)}
        theme={theme}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 14, paddingBottom: 32 },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
  },
  avatarSection: {
    alignItems: 'center',
    marginBottom: 14,
  },
  changePhotoText: {
    fontSize: 13.5,
    fontWeight: '700',
    marginTop: 8,
  },
  phoneBadge: {
    fontSize: 13,
    marginTop: 4,
    fontWeight: '600',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 10,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 8,
    marginBottom: 5,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14.5,
  },
  saveBtn: {
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 14,
  },
  saveBtnText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 14.5,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
  },
  switchLabel: { fontSize: 14.5, fontWeight: '600' },
  switchSub: { fontSize: 12, marginTop: 2 },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 10,
  },
  secondaryBtnText: { fontWeight: '600', fontSize: 13.5 },
  logoutBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  logoutText: { fontSize: 15, fontWeight: '700' },
});
