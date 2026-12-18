import { NativeModules, Platform, Vibration } from 'react-native';

const { NativeAlertModule } = NativeModules;

export function triggerIncomingMessageAlert(senderName, previewText, conversationId) {
  if (Platform.OS === 'android' && NativeAlertModule?.triggerMessageNotification) {
    NativeAlertModule.triggerMessageNotification(
      senderName || 'New Message',
      previewText || 'Sent you a message',
      conversationId || ''
    );
  } else {
    Vibration.vibrate([0, 120, 60, 120]);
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
