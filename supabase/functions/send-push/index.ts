// Supabase Edge Function: send-push
// Triggered by a Supabase Database Webhook on INSERT into public.messages.
// Sends a high-priority FCM HTTP v1 data-only push so the receiver's phone
// decrypts the E2EE message locally in the background and shows a heads-up notification.
//
// Required Supabase Secret:
//   supabase secrets set FCM_SERVICE_ACCOUNT='<contents of firebase-service-account.json>'

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

interface WebhookPayload {
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  table: string;
  record: {
    id: string;
    conversation_id: string;
    sender_id: string;
    content: string;
    nonce: string | null;
    is_encrypted: boolean;
    sender_public_key: string | null;
    message_type: string;
    is_deleted: boolean;
  };
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getFcmAccessToken(serviceAccount: {
  client_email: string;
  private_key: string;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  );

  const signingInput = `${header}.${claimSet}`;
  const pem = serviceAccount.private_key
    .replace('-----BEGIN PRIVATE KEY-----', '')
    .replace('-----END PRIVATE KEY-----', '')
    .replace(/\s+/g, '');
  const keyBytes = Uint8Array.from(atob(pem), c => c.charCodeAt(0));

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBytes.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );

  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  if (!tokenRes.ok) {
    throw new Error(`OAuth token error: ${await tokenRes.text()}`);
  }
  const tokenJson = await tokenRes.json();
  return tokenJson.access_token;
}

Deno.serve(async req => {
  try {
    const payload: WebhookPayload = await req.json();
    if (payload.type !== 'INSERT' || payload.table !== 'messages' || !payload.record) {
      return new Response(JSON.stringify({ skipped: true }), { status: 200 });
    }

    const msg = payload.record;
    if (msg.is_deleted) {
      return new Response(JSON.stringify({ skipped: 'deleted' }), { status: 200 });
    }

    const fcmSaRaw = Deno.env.get('FCM_SERVICE_ACCOUNT');
    if (!fcmSaRaw) {
      return new Response(JSON.stringify({ error: 'FCM_SERVICE_ACCOUNT secret not configured' }), {
        status: 500,
      });
    }
    const serviceAccount = JSON.parse(fcmSaRaw);

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const [senderRes, targetsRes] = await Promise.all([
      supabase
        .from('profiles')
        .select('display_name, phone_number')
        .eq('id', msg.sender_id)
        .maybeSingle(),
      supabase
        .from('conversation_participants')
        .select('user_id, profiles(push_token)')
        .eq('conversation_id', msg.conversation_id)
        .neq('user_id', msg.sender_id),
    ]);

    const senderName =
      senderRes.data?.display_name || senderRes.data?.phone_number || 'New Message';

    const tokens = (targetsRes.data || [])
      .map((r: { profiles?: { push_token?: string | null } }) => r.profiles?.push_token)
      .filter((t): t is string => Boolean(t));

    if (tokens.length === 0) {
      return new Response(JSON.stringify({ sent: 0, reason: 'no_push_tokens' }), { status: 200 });
    }

    const accessToken = await getFcmAccessToken(serviceAccount);
    const fcmEndpoint = `https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`;

    const results = await Promise.all(
      tokens.map(async token => {
        const res = await fetch(fcmEndpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              android: {
                priority: 'HIGH',
                ttl: '2419200s',
              },
              data: {
                type: 'chat_message',
                messageId: String(msg.id),
                conversationId: String(msg.conversation_id),
                senderId: String(msg.sender_id),
                senderName: String(senderName),
                content: String(msg.content || ''),
                nonce: String(msg.nonce || ''),
                isEncrypted: msg.is_encrypted ? 'true' : 'false',
                senderPublicKey: String(msg.sender_public_key || ''),
                messageType: String(msg.message_type || 'text'),
              },
            },
          }),
        });
        return { ok: res.ok, status: res.status };
      })
    );

    return new Response(JSON.stringify({ sent: results.length, results }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), { status: 500 });
  }
});
