package com.myapp.chat;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.modules.core.DeviceEventManagerModule;

public class NativeAlertModule extends ReactContextBaseJavaModule {
    public static final String CHANNEL_ID = "myapp_messages_channel";
    private static final String CHANNEL_NAME = "Incoming Messages";
    private static ReactApplicationContext sharedContext = null;

    public NativeAlertModule(ReactApplicationContext reactContext) {
        super(reactContext);
        sharedContext = reactContext;
    }

    @Override
    public String getName() {
        return "NativeAlertModule";
    }

    public static void emitNotificationOpened(String conversationId) {
        try {
            if (sharedContext != null && sharedContext.hasActiveReactInstance()) {
                sharedContext
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                    .emit("onNotificationOpened", conversationId);
            }
        } catch (Throwable ignored) {}
    }

    public static void createNotificationChannel(Context context) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (manager != null) {
                    NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID,
                        CHANNEL_NAME,
                        NotificationManager.IMPORTANCE_HIGH
                    );
                    channel.setDescription("Incoming chat message notifications");
                    channel.enableVibration(true);
                    channel.setShowBadge(true);
                    channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
                    manager.createNotificationChannel(channel);
                }
            }
        } catch (Throwable ignored) {}
    }

    @ReactMethod
    public void triggerMessageNotification(String senderName, String previewText, String conversationId) {
        try {
            Context context = getReactApplicationContext();
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) return;

            createNotificationChannel(context);

            String safeConvId = conversationId != null ? conversationId : "";
            int notifId = safeConvId.isEmpty()
                ? (int) (System.currentTimeMillis() & 0xfffffff)
                : safeConvId.hashCode();

            Intent intent = new Intent(context, MainActivity.class);
            intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            intent.putExtra("conversationId", safeConvId);

            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pendingIntent = PendingIntent.getActivity(context, notifId, intent, flags);

            NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.sym_action_chat)
                .setContentTitle(senderName != null && !senderName.isEmpty() ? senderName : "MyApp Chat")
                .setContentText(previewText != null && !previewText.isEmpty() ? previewText : "New encrypted message")
                .setStyle(new NotificationCompat.BigTextStyle()
                    .bigText(previewText != null && !previewText.isEmpty() ? previewText : "New encrypted message"))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setDefaults(NotificationCompat.DEFAULT_ALL);

            manager.notify(notifId, builder.build());
        } catch (Throwable ignored) {}
    }

    @ReactMethod
    public void cancelConversationNotification(String conversationId) {
        try {
            if (conversationId == null || conversationId.isEmpty()) return;
            Context context = getReactApplicationContext();
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.cancel(conversationId.hashCode());
            }
        } catch (Throwable ignored) {}
    }

    @ReactMethod
    public void getInitialNotificationConversationId(Promise promise) {
        try {
            String convId = MainActivity.pendingNotificationConversationId;
            MainActivity.pendingNotificationConversationId = null;
            promise.resolve(convId);
        } catch (Throwable t) {
            promise.resolve(null);
        }
    }

    @ReactMethod
    public void isNotificationsEnabled(Promise promise) {
        try {
            boolean enabled = NotificationManagerCompat.from(getReactApplicationContext()).areNotificationsEnabled();
            promise.resolve(enabled);
        } catch (Throwable t) {
            promise.resolve(true);
        }
    }

    @ReactMethod
    public void openNotificationSettings() {
        try {
            Context context = getReactApplicationContext();
            Intent intent = new Intent();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
            } else {
                intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + context.getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        } catch (Throwable ignored) {}
    }

    @ReactMethod
    public void playPingSound() {
        try {
            Context context = getReactApplicationContext();
            Uri notification = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            Ringtone ringtone = RingtoneManager.getRingtone(context, notification);
            if (ringtone != null) {
                ringtone.play();
            }
        } catch (Throwable ignored) {}
    }

    @ReactMethod
    public void triggerVibration() {
        try {
            Context context = getReactApplicationContext();
            Vibrator vibrator = (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator != null && vibrator.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createOneShot(80, VibrationEffect.DEFAULT_AMPLITUDE));
                } else {
                    vibrator.vibrate(80);
                }
            }
        } catch (Throwable ignored) {}
    }
}
