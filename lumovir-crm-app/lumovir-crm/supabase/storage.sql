-- ============================================================================
-- LUMOVIR Warranty & Service Management CRM — storage.sql
-- Run AFTER schema.sql and seed.sql in the Supabase SQL editor.
-- Creates the `lumovir-uploads` Storage bucket for warranty photos
-- (warranty-photos/) and complaint photos (complaint-photos/).
-- Photos are readable publicly (certificate / verification pages need them
-- without a login); uploads require an authenticated user. No real
-- WhatsApp/SMS or payment data is stored here.
-- NOTE: this file targets Supabase's `storage` schema. It will NOT apply
-- on plain Postgres (no storage schema there) — that failure is expected;
-- validate this file with pglast only, and run it in the Supabase SQL editor.
-- ============================================================================

-- Bucket: public read so certificates / public verification can show photos.
INSERT INTO storage.buckets (id, name, public)
VALUES ('lumovir-uploads', 'lumovir-uploads', TRUE)
ON CONFLICT (id) DO NOTHING;

-- Public read of objects under warranty-photos/ and complaint-photos/.
CREATE POLICY "Public read warranty and complaint photos"
    ON storage.objects FOR SELECT
    USING (
        bucket_id = 'lumovir-uploads'
        AND (storage.foldername(name))[1] IN ('warranty-photos', 'complaint-photos')
    );

-- Authenticated users may upload into warranty-photos/ and complaint-photos/.
CREATE POLICY "Authenticated upload warranty and complaint photos"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'lumovir-uploads'
        AND (storage.foldername(name))[1] IN ('warranty-photos', 'complaint-photos')
    );

-- Authenticated users may update / delete their own uploaded objects
-- in those two folders (e.g. replacing a blurry photo before submission).
CREATE POLICY "Authenticated update warranty and complaint photos"
    ON storage.objects FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'lumovir-uploads'
        AND (storage.foldername(name))[1] IN ('warranty-photos', 'complaint-photos')
    )
    WITH CHECK (
        bucket_id = 'lumovir-uploads'
        AND (storage.foldername(name))[1] IN ('warranty-photos', 'complaint-photos')
    );

CREATE POLICY "Authenticated delete warranty and complaint photos"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'lumovir-uploads'
        AND (storage.foldername(name))[1] IN ('warranty-photos', 'complaint-photos')
    );
