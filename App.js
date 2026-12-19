import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  ActivityIndicator,
  StatusBar,
  AppState,
  Platform,
  PermissionsAndroid,
  StyleSheet,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NavigationContainer } from '@react-navigation/native';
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
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const theme = isDarkMode ? darkTheme : lightTheme;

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

  // Request Android 13+ Notification permission
  useEffect(() => {
    if (Platform.OS === 'android' && Platform.Version >= 33) {
      PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => {});
    }
  }, []);

  // Track foreground / background online presence
  useEffect(() => {
    if (!profile?.id) return undefined;
    const sub = AppState.addEventListener('change', nextState => {
      setOnlineStatus(nextState === 'active');
    });
    return () => sub.remove();
  }, [profile?.id]);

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
          onAuthSuccess={res => {
            if (res?.profile) {
              setPrivateKey(res.privateKey || null);
              setProfile(res.profile);
            }
          }}
        />
      ) : (
        <NavigationContainer>
          <Stack.Navigator screenOptions={{ headerShown: false }}>
            <Stack.Screen name="HomeTabs">
              {() => (
                <HomeTabs
                  profile={profile}
                  myPrivateKey={privateKey}
                  onProfileUpdated={updated => setProfile(updated)}
                  isDarkMode={isDarkMode}
                  onToggleTheme={handleToggleTheme}
                  soundEnabled={soundEnabled}
                  onToggleSound={handleToggleSound}
                  onSignedOut={() => {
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
