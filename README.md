# MyApp Chat — WhatsApp-Style Social Messaging App

A modern React Native Android messaging app powered by **Supabase** (Auth, PostgreSQL, Realtime WebSockets, Storage, Row Level Security) with an automated **GitHub Actions** Android APK build pipeline.

## Features
- **Phone Number Registration & Login:** Register with your phone number (normalized E.164 format e.g. `+923001234567`) and 6+ character PIN/Password.
- **Find Registered Accounts by Phone Number:** Search any registered account in Supabase by phone number or display name and start a direct 1-on-1 chat.
- **True End-to-End Encryption (E2EE):** On-device **X25519 + HKDF-SHA256 + AES-256-GCM** encryption for all chat messages and shared photos (with per-file random `mediaKey` + SHA-256 integrity checks, PIN-encrypted key recovery, and a 60-digit Safety Number verifier).
- **Real-Time Messaging:** Instant message delivery via Supabase Realtime WebSockets (no polling!).
- **Modern Chat UX:**
  - Read receipts (`✓` Sent, `✓✓` Delivered, blue `✓✓` Read)
  - Live `"typing..."` indicator & Online / Last Seen status
  - Long-press to **Reply (Quote)**, **Share**, or **Delete for Everyone**
  - Send **End-to-End Encrypted Photos** stored as `.enc` blobs in Supabase Storage (`chat-media`)
  - Unread message count badges & Dark/Light WhatsApp-inspired theme

## Quick Setup
1. **Create a Supabase Project** at [supabase.com](https://supabase.com).
2. **Run `supabase-schema.sql`** in the Supabase **SQL Editor** to create `profiles`, `conversations`, `conversation_participants`, `messages`, RLS policies, RPCs, Realtime, and the `chat-media` storage bucket.
3. **Disable Email Confirmation for Instant Phone+PIN Signup:**
   - In Supabase Dashboard -> **Authentication** -> **Providers** -> **Email**, turn **OFF** *"Confirm email"*.
4. **Connect the App:**
   - Either paste your **Project URL** & **Anon Key** into `src/config/supabaseConfig.js` before building, **OR** tap **"Configure Supabase Connection"** inside the app on the login screen!
5. **Build Android APK via GitHub Actions:**
   - Push to `main` (or `master`) on GitHub -> open the **Actions** tab or **Releases** tab to download your signed `.apk`.

## Background / Closed-App Push Notifications (FCM + E2EE)
Foreground heads-up notifications work out of the box. To also receive instant encrypted push notifications when the app is closed:
1. Create a free project in [Firebase Console](https://console.firebase.google.com), add an Android app with package name `com.myapp.chat`, and place `google-services.json` at `android/app/google-services.json`.
2. In Firebase Console -> **Project Settings -> Service Accounts**, click **Generate new private key** (JSON).
3. Deploy the included Edge Function (`supabase/functions/send-push/index.ts`):
   ```bash
   supabase secrets set FCM_SERVICE_ACCOUNT='<paste-service-account-json>'
   supabase functions deploy send-push --no-verify-jwt
   ```
4. In Supabase Dashboard -> **Database -> Webhooks**, create a webhook on `public.messages` (`INSERT`) pointing to your `send-push` Edge Function URL.
