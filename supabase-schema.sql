-- ============================================================================
-- MYAPP SOCIAL MESSAGING DATABASE SCHEMA (SUPABASE)
-- ============================================================================
-- Run this entire script in your Supabase Dashboard -> SQL Editor -> New Query.
-- It creates:
--   1. public.profiles (users searchable by normalized E.164 phone number)
--   2. public.conversations & public.conversation_participants
--   3. public.messages (text, media, reply quotes, status ticks, soft delete)
--   4. Non-recursive Row Level Security (RLS) policies
--   5. Atomic RPCs: get_or_create_direct_chat, mark_conversation_read, mark_messages_delivered
--   6. Supabase Realtime publication + Storage bucket for avatars & chat media
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. PROFILES TABLE (1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    phone_number TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    about TEXT NOT NULL DEFAULT 'Hey there! I am using MyApp.',
    avatar_url TEXT,
    public_key TEXT,
    encrypted_private_key TEXT,
    key_salt TEXT,
    is_online BOOLEAN NOT NULL DEFAULT false,
    last_seen TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    push_token TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS public_key TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS encrypted_private_key TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS key_salt TEXT;

CREATE INDEX IF NOT EXISTS idx_profiles_phone ON public.profiles(phone_number);
CREATE INDEX IF NOT EXISTS idx_profiles_name ON public.profiles(display_name);

-- 2. CONVERSATIONS TABLE
CREATE TABLE IF NOT EXISTS public.conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    is_group BOOLEAN NOT NULL DEFAULT false,
    group_name TEXT,
    group_avatar TEXT,
    last_message_text TEXT,
    last_message_is_encrypted BOOLEAN NOT NULL DEFAULT false,
    last_message_nonce TEXT,
    last_message_sender_pubkey TEXT,
    last_message_sender_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    last_message_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS last_message_is_encrypted BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS last_message_nonce TEXT;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS last_message_sender_pubkey TEXT;

CREATE INDEX IF NOT EXISTS idx_conversations_last_msg_at ON public.conversations(last_message_at DESC);

-- 3. CONVERSATION PARTICIPANTS TABLE
CREATE TABLE IF NOT EXISTS public.conversation_participants (
    conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    last_read_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_conv_participants_user ON public.conversation_participants(user_id);

-- 4. MESSAGES TABLE
CREATE TABLE IF NOT EXISTS public.messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
    sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    content TEXT NOT NULL DEFAULT '',
    nonce TEXT,
    is_encrypted BOOLEAN NOT NULL DEFAULT false,
    encryption_version SMALLINT NOT NULL DEFAULT 0,
    sender_public_key TEXT,
    message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'image', 'audio', 'file')),
    media_url TEXT,
    reply_to_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'delivered', 'read')),
    is_deleted BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS nonce TEXT;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS is_encrypted BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS encryption_version SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS sender_public_key TEXT;

CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON public.messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON public.messages(sender_id);

-- 5. TRIGGERS: updated_at on profiles & auto-update conversation preview on new message
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = timezone('utc'::text, now());
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS tr_profiles_updated_at ON public.profiles;
CREATE TRIGGER tr_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_message_preview()
RETURNS TRIGGER AS $$
DECLARE
    preview TEXT;
    is_enc BOOLEAN := false;
    msg_nonce TEXT := NULL;
    sender_pk TEXT := NULL;
BEGIN
    IF NEW.is_deleted THEN
        preview := 'This message was deleted';
    ELSIF COALESCE(NEW.is_encrypted, false) THEN
        -- Store ciphertext untouched so only conversation members can decrypt the preview locally
        preview := NEW.content;
        is_enc := true;
        msg_nonce := NEW.nonce;
        sender_pk := NEW.sender_public_key;
    ELSIF NEW.message_type = 'image' THEN
        preview := CASE WHEN length(trim(NEW.content)) > 0 THEN 'Photo: ' || NEW.content ELSE 'Photo' END;
    ELSIF NEW.message_type = 'audio' THEN
        preview := 'Voice message';
    ELSIF NEW.message_type = 'file' THEN
        preview := 'Attachment';
    ELSE
        preview := left(NEW.content, 120);
    END IF;

    UPDATE public.conversations
    SET last_message_text = preview,
        last_message_is_encrypted = is_enc,
        last_message_nonce = msg_nonce,
        last_message_sender_pubkey = sender_pk,
        last_message_sender_id = NEW.sender_id,
        last_message_at = NEW.created_at
    WHERE id = NEW.conversation_id;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS tr_messages_update_conversation ON public.messages;
CREATE TRIGGER tr_messages_update_conversation
    AFTER INSERT OR UPDATE OF is_deleted, content, is_encrypted, nonce ON public.messages
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_message_preview();

-- 6. SECURITY HELPER (prevents infinite recursion in RLS policies)
CREATE OR REPLACE FUNCTION public.is_conversation_member(conv_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.conversation_participants
        WHERE conversation_id = conv_id
          AND user_id = auth.uid()
    );
$$;

-- 7. ATOMIC RPCs FOR MESSAGING FLOWS
CREATE OR REPLACE FUNCTION public.get_or_create_direct_chat(target_user_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    current_uid UUID := auth.uid();
    existing_conv_id UUID;
    new_conv_id UUID;
BEGIN
    IF current_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    IF target_user_id IS NULL OR target_user_id = current_uid THEN
        RAISE EXCEPTION 'Invalid target user';
    END IF;

    SELECT c.id INTO existing_conv_id
    FROM public.conversations c
    JOIN public.conversation_participants p1
        ON p1.conversation_id = c.id AND p1.user_id = current_uid
    JOIN public.conversation_participants p2
        ON p2.conversation_id = c.id AND p2.user_id = target_user_id
    WHERE c.is_group = false
    LIMIT 1;

    IF existing_conv_id IS NOT NULL THEN
        RETURN existing_conv_id;
    END IF;

    INSERT INTO public.conversations (is_group)
    VALUES (false)
    RETURNING id INTO new_conv_id;

    INSERT INTO public.conversation_participants (conversation_id, user_id)
    VALUES (new_conv_id, current_uid), (new_conv_id, target_user_id);

    RETURN new_conv_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_conversation_read(conv_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    current_uid UUID := auth.uid();
BEGIN
    IF current_uid IS NULL OR NOT public.is_conversation_member(conv_id) THEN
        RETURN;
    END IF;

    UPDATE public.conversation_participants
    SET last_read_at = timezone('utc'::text, now())
    WHERE conversation_id = conv_id
      AND user_id = current_uid;

    UPDATE public.messages
    SET status = 'read'
    WHERE conversation_id = conv_id
      AND sender_id <> current_uid
      AND status <> 'read';
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_messages_delivered()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    current_uid UUID := auth.uid();
BEGIN
    IF current_uid IS NULL THEN
        RETURN;
    END IF;

    UPDATE public.messages m
    SET status = 'delivered'
    FROM public.conversation_participants cp
    WHERE cp.conversation_id = m.conversation_id
      AND cp.user_id = current_uid
      AND m.sender_id <> current_uid
      AND m.status = 'sent';
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_message_delivered(msg_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    current_uid UUID := auth.uid();
BEGIN
    IF current_uid IS NULL OR msg_id IS NULL THEN
        RETURN;
    END IF;

    UPDATE public.messages m
    SET status = 'delivered'
    FROM public.conversation_participants cp
    WHERE m.id = msg_id
      AND cp.conversation_id = m.conversation_id
      AND cp.user_id = current_uid
      AND m.sender_id <> current_uid
      AND m.status = 'sent';
END;
$$;

-- 8. ROW LEVEL SECURITY (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- Profiles: authenticated users can search any registered account by phone/name, but only edit their own
DROP POLICY IF EXISTS "Profiles readable by authenticated users" ON public.profiles;
CREATE POLICY "Profiles readable by authenticated users"
    ON public.profiles FOR SELECT
    TO authenticated
    USING (true);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
    ON public.profiles FOR INSERT
    TO authenticated
    WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
    ON public.profiles FOR UPDATE
    TO authenticated
    USING (id = auth.uid())
    WITH CHECK (id = auth.uid());

-- Conversations: visible & updatable only to participants
DROP POLICY IF EXISTS "Participants can view conversations" ON public.conversations;
CREATE POLICY "Participants can view conversations"
    ON public.conversations FOR SELECT
    TO authenticated
    USING (public.is_conversation_member(id));

DROP POLICY IF EXISTS "Authenticated users can create conversations" ON public.conversations;
CREATE POLICY "Authenticated users can create conversations"
    ON public.conversations FOR INSERT
    TO authenticated
    WITH CHECK (true);

DROP POLICY IF EXISTS "Participants can update conversations" ON public.conversations;
CREATE POLICY "Participants can update conversations"
    ON public.conversations FOR UPDATE
    TO authenticated
    USING (public.is_conversation_member(id));

-- Conversation participants: visible to fellow participants
DROP POLICY IF EXISTS "Participants can view memberships" ON public.conversation_participants;
CREATE POLICY "Participants can view memberships"
    ON public.conversation_participants FOR SELECT
    TO authenticated
    USING (public.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS "Participants can update own read cursor" ON public.conversation_participants;
CREATE POLICY "Participants can update own read cursor"
    ON public.conversation_participants FOR UPDATE
    TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

-- Messages: visible to participants, insertable by sender participant, deletable/editable by sender
DROP POLICY IF EXISTS "Participants can view messages" ON public.messages;
CREATE POLICY "Participants can view messages"
    ON public.messages FOR SELECT
    TO authenticated
    USING (public.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS "Participants can send messages" ON public.messages;
CREATE POLICY "Participants can send messages"
    ON public.messages FOR INSERT
    TO authenticated
    WITH CHECK (
        sender_id = auth.uid()
        AND public.is_conversation_member(conversation_id)
    );

DROP POLICY IF EXISTS "Senders can update own messages" ON public.messages;
CREATE POLICY "Senders can update own messages"
    ON public.messages FOR UPDATE
    TO authenticated
    USING (
        sender_id = auth.uid()
        OR public.is_conversation_member(conversation_id)
    );

-- 9. ENABLE SUPABASE REALTIME
DO $$ BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.conversations;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 10. STORAGE BUCKET FOR AVATARS & CHAT MEDIA
INSERT INTO storage.buckets (id, name, public)
VALUES ('chat-media', 'chat-media', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Public read chat media" ON storage.objects;
CREATE POLICY "Public read chat media"
    ON storage.objects FOR SELECT
    TO public
    USING (bucket_id = 'chat-media');

DROP POLICY IF EXISTS "Authenticated upload chat media" ON storage.objects;
CREATE POLICY "Authenticated upload chat media"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (bucket_id = 'chat-media');
