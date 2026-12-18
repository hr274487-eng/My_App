package com.myapp.chat;

import android.os.Bundle;
import com.facebook.react.ReactActivity;
import com.facebook.react.ReactActivityDelegate;
import com.facebook.react.defaults.DefaultReactActivityDelegate;

public class MainActivity extends ReactActivity {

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
  }
}
