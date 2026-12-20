import { NativeModules, NativeEventEmitter, Platform, Vibration } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getSupabase } from './supabase';
import { decryptChatPayload, getLocalPrivateKey } from './cryptoService';
import { markMessageDelivered } from './chatService';

const { NativeAlertModule } = NativeModules;
const ACTIVE_USER_ID_KEY = '@myapp_active_user_id';

function getFirebaseMessaging() {
  try {
    const mod = require('@react-native-firebase/messaging');
    return mod.default || mod;
  } catch {
    return null;
  }
}

export async function setActiveNotificationUserId(userId) {
  if (userId) {
    await AsyncStorage.setItem(ACTIVE_USER_ID_KEY, String(userId));
  } else {
    await AsyncStorage.removeItem(ACTIVE_USER_ID_KEY);
  }
}

export function triggerIncomingMessageAlert(senderName, previewText, conversationId) {
  if (Platform.OS === 'android' && NativeAlertModule?.triggerMessageNotification) {
    NativeAlertModule.triggerMessageNotification(
      senderName || 'New Message',
      previewText || 'New encrypted message',
      conversationId || ''
    );
  } else {
    Vibration.vibrate([0, 120, 60, 120]);
  }
}

export function cancelConversationNotification(conversationId) {
  if (Platform.OS === 'android' && NativeAlertModule?.cancelConversationNotification && conversationId) {
    NativeAlertModule.cancelConversationNotification(conversationId);
  }
}

export async function getInitialNotificationConversationId() {
  try {
    if (Platform.OS === 'android' && NativeAlertModule?.getInitialNotificationConversationId) {
      const convId = await NativeAlertModule.getInitialNotificationConversationId();
      if (convId) return convId;
    }
    const messaging = getFirebaseMessaging();
    if (messaging) {
      const initialMsg = await messaging().getInitialNotification();
      if (initialMsg?.data?.conversationId) {
        return initialMsg.data.conversationId;
      }
    }
  } catch {
    // Ignore when Firebase is not initialized
  }
  return null;
}

export function subscribeToNotificationOpened(callback) {
  const subs = [];

  if (Platform.OS === 'android' && NativeAlertModule) {
    const emitter = new NativeEventEmitter(NativeAlertModule);
    subs.push(
      emitter.addListener('onNotificationOpened', convId => {
        if (convId) callback(convId);
      })
    );
  }

  try {
    const messaging = getFirebaseMessaging();
    if (messaging) {
      const unsub = messaging().onNotificationOpenedApp(remoteMessage => {
        if (remoteMessage?.data?.conversationId) {
          callback(remoteMessage.data.conversationId);
        }
      });
      if (typeof unsub === 'function') subs.push({ remove: unsub });
    }
  } catch {
    // Ignore if Firebase is not configured
  }

  return () => {
    subs.forEach(s => s?.remove && s.remove());
  };
}

export async function isNotificationsEnabled() {
  if (Platform.OS === 'android' && NativeAlertModule?.isNotificationsEnabled) {
    return NativeAlertModule.isNotificationsEnabled();
  }
  return true;
}

export function openNotificationSettings() {
  if (Platform.OS === 'android' && NativeAlertModule?.openNotificationSettings) {
    NativeAlertModule.openNotificationSettings();
  }
}

export function playMessagePing() {
  if (Platform.OS === 'android' && NativeAlertModule?.playPingSound) {
    NativeAlertModule.playPingSound();
  }
}

export function pulseMessageVibration() {
  if (Platform.OS === 'android' && NativeAlertModule?.triggerVibration) {
    NativeAlertModule.triggerVibration();
  } else {
    Vibration.vibrate([0, 80, 50, 80]);
  }
}

export async function registerFcmPushToken(userId) {
  if (!userId) return { enabled: false, reason: 'No active user' };
  const messaging = getFirebaseMessaging();
  if (!messaging) {
    return { enabled: false, reason: 'Firebase SDK unavailable' };
  }

  try {
    await messaging().requestPermission();
    const token = await messaging().getToken();
    if (!token) {
      return { enabled: false, reason: 'No FCM token returned' };
    }

    const supabase = await getSupabase();
    await supabase
      .from('profiles')
      .update({ push_token: token })
      .eq('id', userId);

    const unsubRefresh = messaging().onTokenRefresh(async newToken => {
      try {
        const sb = await getSupabase();
        await sb.from('profiles').update({ push_token: newToken }).eq('id', userId);
      } catch {
        // Non-fatal
      }
    });

    return { enabled: true, token, unsubscribe: unsubRefresh };
  } catch (err) {
    return { enabled: false, reason: err?.message || 'Add google-services.json to enable FCM' };
  }
}

export async function handleBackgroundFcmMessage(remoteMessage) {
  const data = remoteMessage?.data;
  if (!data || data.type !== 'chat_message') return;

  const senderName = data.senderName || 'New Message';
  const conversationId = data.conversationId || '';
  let previewText = '🔒 New encrypted message';

  try {
    const myUserId = await AsyncStorage.getItem(ACTIVE_USER_ID_KEY);
    if (myUserId && data.isEncrypted === 'true' && data.content && data.nonce && data.senderPublicKey) {
      const myPrivateKey = await getLocalPrivateKey(myUserId);
      if (myPrivateKey) {
        const payload = decryptChatPayload({
          contentB64: data.content,
          nonceB64: data.nonce,
          myPrivateKeyB64: myPrivateKey,
          peerPublicKeyB64: data.senderPublicKey,
          conversationId,
        });
        if (payload?.t === 'image') {
          previewText = payload.text ? `📷 ${payload.text}` : '📷 Photo';
        } else if (payload?.text) {
          previewText = payload.text;
        }
      }
    } else if (data.isEncrypted !== 'true' && data.content) {
      previewText = data.messageType === 'image' ? '📷 Photo' : data.content;
    }
  } catch {
    previewText = '🔒 New encrypted message';
  }

  triggerIncomingMessageAlert(senderName, previewText, conversationId);

  // Immediately mark as delivered in Supabase so sender sees double ticks even when app is in background/killed
  if (data.messageId) {
    await markMessageDelivered(data.messageId);
  }
}
