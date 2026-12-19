package com.myapp.chat;

import android.content.Intent;
import android.os.Bundle;
import com.facebook.react.ReactActivity;
import com.facebook.react.ReactActivityDelegate;
import com.facebook.react.defaults.DefaultReactActivityDelegate;

public class MainActivity extends ReactActivity {

  public static volatile String pendingNotificationConversationId = null;

  @Override
  protected String getMainComponentName() {
    return "MyApp";
  }

  @Override
  protected ReactActivityDelegate createReactActivityDelegate() {
    return new DefaultReactActivityDelegate(
        this,
        getMainComponentName(),
        false
    );
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    // Pass null to avoid fragment restoration crashes with react-native-screens
    super.onCreate(null);
    captureNotificationIntent(getIntent(), false);
  }

  @Override
  public void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    captureNotificationIntent(intent, true);
  }

  private void captureNotificationIntent(Intent intent, boolean emitToJs) {
    if (intent == null) return;
    String convId = intent.getStringExtra("conversationId");
    if (convId != null && !convId.isEmpty()) {
      pendingNotificationConversationId = convId;
      intent.removeExtra("conversationId");
      if (emitToJs) {
        NativeAlertModule.emitNotificationOpened(convId);
      }
    }
  }
}
