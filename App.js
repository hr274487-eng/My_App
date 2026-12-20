import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ActivityIndicator,
  StatusBar,
  AppState,
  StyleSheet,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  NavigationContainer,
  createNavigationContainerRef,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { lightTheme, darkTheme } from './src/theme/colors';
import {
  getCurrentSession,
  fetchProfileById,
  setOnlineStatus,
  loadLocalE2EEKey,
} from './src/services/authService';
import { getSupabase } from './src/services/supabase';
import {
  decryptMessageRecord,
  markMessageDelivered,
  flushPendingLocalMessages,
  downloadAndDecryptMedia,
} from './src/services/chatService';
import {
  initLocalDb,
  upsertLocalMessages,
  updateLocalConversationPreview,
  clearLocalDatabase,
} from './src/services/localDb';
import { requestFirstRunPermissions } from './src/services/permissionsService';
import {
  setActiveNotificationUserId,
  registerFcmPushToken,
  triggerIncomingMessageAlert,
  playMessagePing,
  pulseMessageVibration,
  getInitialNotificationConversationId,
  subscribeToNotificationOpened,
  cancelConversationNotification,
} from './src/services/notificationService';

export const navigationRef = createNavigationContainerRef();

import PhoneAuthScreen from './src/screens/PhoneAuthScreen';
import ChatsListScreen from './src/screens/ChatsListScreen';
import FindUsersScreen from './src/screens/FindUsersScreen';
import ChatRoomScreen from './src/screens/ChatRoomScreen';
import ProfileSettingsScreen from './src/screens/ProfileSettingsScreen';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

const THEME_STORAGE_KEY = '@myapp_theme';
const SOUND_STORAGE_KEY = '@myapp_sound';

function HomeTabs({
  profile,
  myPrivateKey,
  fcmStatus,
  onProfileUpdated,
  isDarkMode,
  onToggleTheme,
  soundEnabled,
  onToggleSound,
  onSignedOut,
  theme,
}) {
  return (
    <Tab.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: theme.headerBg },
        headerTintColor: theme.headerText,
        headerTitleStyle: { fontWeight: '700' },
        tabBarStyle: {
          backgroundColor: theme.surface,
          borderTopColor: theme.border,
          height: 60,
          paddingBottom: 6,
          paddingTop: 4,
        },
        tabBarActiveTintColor: theme.primaryAccent,
        tabBarInactiveTintColor: theme.textMuted,
        tabBarLabelStyle: { fontSize: 11.5, fontWeight: '600' },
      }}
    >
      <Tab.Screen
        name="Chats"
        options={{
          title: 'MyApp Chat',
          tabBarLabel: 'Chats',
          tabBarIcon: ({ color }) => <Text style={[styles.tabIcon, { color }]}>💬</Text>,
        }}
      >
        {props => (
          <ChatsListScreen
            {...props}
            currentUser={profile}
            myPrivateKey={myPrivateKey}
            soundEnabled={soundEnabled}
            theme={theme}
          />
        )}
      </Tab.Screen>

      <Tab.Screen
        name="FindUsers"
        options={{
          title: 'Find by Phone',
          tabBarLabel: 'Contacts',
          tabBarIcon: ({ color }) => <Text style={[styles.tabIcon, { color }]}>👥</Text>,
        }}
      >
        {props => (
          <FindUsersScreen
            {...props}
            currentUser={profile}
            theme={theme}
          />
        )}
      </Tab.Screen>

      <Tab.Screen
        name="Profile"
        options={{
          title: 'Profile & Settings',
          tabBarLabel: 'Settings',
          tabBarIcon: ({ color }) => <Text style={[styles.tabIcon, { color }]}>⚙️</Text>,
        }}
      >
        {props => (
          <ProfileSettingsScreen
            {...props}
            profile={profile}
            fcmStatus={fcmStatus}
            onProfileUpdated={onProfileUpdated}
            isDarkMode={isDarkMode}
            onToggleTheme={onToggleTheme}
            soundEnabled={soundEnabled}
            onToggleSound={onToggleSound}
            onSignedOut={onSignedOut}
            theme={theme}
          />
        )}
      </Tab.Screen>
    </Tab.Navigator>
  );
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [profile, setProfile] = useState(null);
  const [privateKey, setPrivateKey] = useState(null);
  const [fcmStatus, setFcmStatus] = useState({ enabled: false, reason: 'Checking...' });
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const activeConversationIdRef = useRef(null);
  const appStateRef = useRef(AppState.currentState || 'active');
  const seenNotifIdsRef = useRef(new Set());

  const theme = isDarkMode ? darkTheme : lightTheme;

  const openConversationById = useCallback(
    async conversationId => {
      if (!conversationId || !profile?.id || !navigationRef.isReady()) return;
      try {
        const supabase = await getSupabase();
        const { data: partRow } = await supabase
          .from('conversation_participants')
          .select('profiles(id, phone_number, display_name, about, avatar_url, public_key, is_online, last_seen)')
          .eq('conversation_id', conversationId)
          .neq('user_id', profile.id)
          .limit(1)
          .maybeSingle();

        cancelConversationNotification(conversationId);
        navigationRef.navigate('ChatRoom', {
          conversationId,
          peer: partRow?.profiles || {},
        });
      } catch {
        // Non-fatal
      }
    },
    [profile?.id]
  );

  const bootstrap = useCallback(async () => {
    try {
      const [savedTheme, savedSound] = await Promise.all([
        AsyncStorage.getItem(THEME_STORAGE_KEY),
        AsyncStorage.getItem(SOUND_STORAGE_KEY),
      ]);
      if (savedTheme === 'light' || savedTheme === 'dark') {
        setIsDarkMode(savedTheme === 'dark');
      }
      if (savedSound === 'false') {
        setSoundEnabled(false);
      }

      const session = await getCurrentSession();
      if (session?.user) {
        const [userProfile, localPriv] = await Promise.all([
          fetchProfileById(session.user.id),
          loadLocalE2EEKey(session.user.id),
        ]);
        if (userProfile) {
          await initLocalDb(userProfile.id).catch(() => {});
          await setActiveNotificationUserId(userProfile.id).catch(() => {});
          setProfile(userProfile);
          setPrivateKey(localPriv || null);
          setOnlineStatus(true);
        }
      }
    } catch {
      // Not configured or no active session -> show PhoneAuthScreen
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  // Request local storage, contacts, and notification permissions on first run
  useEffect(() => {
    requestFirstRunPermissions(false);
  }, []);

  // Track foreground / background online presence & flush offline queue
  useEffect(() => {
    if (!profile?.id) return undefined;
    flushPendingLocalMessages({
      currentUserId: profile.id,
      myPrivateKey: privateKey,
      myPublicKey: profile.public_key,
    });
    const sub = AppState.addEventListener('change', nextState => {
      appStateRef.current = nextState;
      setOnlineStatus(nextState === 'active');
      if (nextState === 'active') {
        flushPendingLocalMessages({
          currentUserId: profile.id,
          myPrivateKey: privateKey,
          myPublicKey: profile.public_key,
        });
      }
    });
    return () => sub.remove();
  }, [profile?.id, profile?.public_key, privateKey]);

  // Register FCM token + notification tap handlers when logged in
  useEffect(() => {
    if (!profile?.id) return undefined;
    let unsubTokenRefresh = null;

    setActiveNotificationUserId(profile.id).catch(() => {});
    registerFcmPushToken(profile.id).then(res => {
      setFcmStatus({ enabled: !!res.enabled, reason: res.reason || '' });
      if (typeof res.unsubscribe === 'function') {
        unsubTokenRefresh = res.unsubscribe;
      }
    });

    getInitialNotificationConversationId().then(convId => {
      if (convId) {
        setTimeout(() => openConversationById(convId), 400);
      }
    });

    const unsubOpened = subscribeToNotificationOpened(convId => {
      openConversationById(convId);
    });

    return () => {
      if (unsubTokenRefresh) unsubTokenRefresh();
      if (unsubOpened) unsubOpened();
    };
  }, [profile?.id, openConversationById]);

  // Global Supabase Realtime message listener for foreground/in-memory popup notifications
  useEffect(() => {
    if (!profile?.id) return undefined;
    let channel = null;
    let active = true;

    getSupabase()
      .then(supabase => {
        if (!active) return;
        channel = supabase
          .channel(`global-notif:${profile.id}`)
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'messages' },
            async payload => {
              const incoming = payload.new;
              if (!incoming || incoming.sender_id === profile.id) return;
              if (seenNotifIdsRef.current.has(incoming.id)) return;
              seenNotifIdsRef.current.add(incoming.id);
              if (seenNotifIdsRef.current.size > 200) {
                const first = seenNotifIdsRef.current.values().next().value;
                seenNotifIdsRef.current.delete(first);
              }

              const isViewingThisChat =
                appStateRef.current === 'active' &&
                activeConversationIdRef.current === incoming.conversation_id;

              if (isViewingThisChat) return;

              markMessageDelivered(incoming.id);

              try {
                const sender = await fetchProfileById(incoming.sender_id);
                const senderName =
                  sender?.display_name || sender?.phone_number || 'New Message';
                const decrypted = decryptMessageRecord(incoming, {
                  myPrivateKey: privateKey,
                  peerPublicKey: incoming.sender_public_key || sender?.public_key,
                  myUserId: profile.id,
                });

                const previewText =
                  incoming.message_type === 'image'
                    ? decrypted._displayText
                      ? `📷 ${decrypted._displayText}`
                      : '📷 Photo'
                    : decrypted._displayText || '🔒 New encrypted message';

                // Persist decrypted message & auto-save decrypted photo to Media/My App chat photos
                upsertLocalMessages([decrypted], profile.id).catch(() => {});
                updateLocalConversationPreview(
                  {
                    conversationId: incoming.conversation_id,
                    peer: sender,
                    text: previewText,
                    senderId: incoming.sender_id,
                    createdAt: incoming.created_at,
                    incrementUnread: true,
                  },
                  profile.id
                ).catch(() => {});
                if (decrypted._mediaMeta?.mediaUrl) {
                  downloadAndDecryptMedia(decrypted._mediaMeta, incoming.id, profile.id).catch(
                    () => {}
                  );
                }

                triggerIncomingMessageAlert(
                  senderName,
                  previewText,
                  incoming.conversation_id
                );
                if (soundEnabled) {
                  playMessagePing();
                  pulseMessageVibration();
                }
              } catch {
                // Non-fatal
              }
            }
          )
          .subscribe();
      })
      .catch(() => {});

    return () => {
      active = false;
      if (channel) {
        getSupabase()
          .then(sb => sb.removeChannel(channel))
          .catch(() => {});
      }
    };
  }, [profile?.id, privateKey, soundEnabled]);

  const handleToggleTheme = async () => {
    const next = !isDarkMode;
    setIsDarkMode(next);
    await AsyncStorage.setItem(THEME_STORAGE_KEY, next ? 'dark' : 'light');
  };

  const handleToggleSound = async () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    await AsyncStorage.setItem(SOUND_STORAGE_KEY, String(next));
  };

  if (booting) {
    return (
      <View style={[styles.bootScreen, { backgroundColor: theme.background }]}>
        <StatusBar barStyle={isDarkMode ? 'light-content' : 'dark-content'} backgroundColor={theme.background} />
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar
        barStyle={isDarkMode ? 'light-content' : 'light-content'}
        backgroundColor={theme.headerBg}
      />
      {!profile ? (
        <PhoneAuthScreen
          theme={theme}
          onAuthSuccess={async res => {
            if (res?.profile) {
              await initLocalDb(res.profile.id).catch(() => {});
              setActiveNotificationUserId(res.profile.id).catch(() => {});
              setPrivateKey(res.privateKey || null);
              setProfile(res.profile);
            }
          }}
        />
      ) : (
        <NavigationContainer
          ref={navigationRef}
          onStateChange={() => {
            const route = navigationRef.getCurrentRoute();
            activeConversationIdRef.current =
              route?.name === 'ChatRoom' ? route?.params?.conversationId || null : null;
          }}
        >
          <Stack.Navigator screenOptions={{ headerShown: false }}>
            <Stack.Screen name="HomeTabs">
              {() => (
                <HomeTabs
                  profile={profile}
                  myPrivateKey={privateKey}
                  fcmStatus={fcmStatus}
                  onProfileUpdated={updated => setProfile(updated)}
                  isDarkMode={isDarkMode}
                  onToggleTheme={handleToggleTheme}
                  soundEnabled={soundEnabled}
                  onToggleSound={handleToggleSound}
                  onSignedOut={async () => {
                    await clearLocalDatabase(profile?.id);
                    setActiveNotificationUserId(null).catch(() => {});
                    setProfile(null);
                    setPrivateKey(null);
                  }}
                  theme={theme}
                />
              )}
            </Stack.Screen>
            <Stack.Screen name="ChatRoom">
              {props => (
                <ChatRoomScreen
                  {...props}
                  currentUser={profile}
                  myPrivateKey={privateKey}
                  soundEnabled={soundEnabled}
                  theme={theme}
                />
              )}
            </Stack.Screen>
          </Stack.Navigator>
        </NavigationContainer>
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  bootScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabIcon: {
    fontSize: 20,
  },
});
