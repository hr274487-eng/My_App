import 'react-native-get-random-values';
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { handleBackgroundFcmMessage } from './src/services/notificationService';

// Register FCM background/killed-state handler when Firebase is configured
try {
  const messaging = require('@react-native-firebase/messaging').default;
  if (messaging) {
    messaging().setBackgroundMessageHandler(async remoteMessage => {
      await handleBackgroundFcmMessage(remoteMessage);
    });
  }
} catch {
  // Firebase google-services.json not configured yet; foreground Realtime alerts still work
}

AppRegistry.registerComponent(appName, () => App);
