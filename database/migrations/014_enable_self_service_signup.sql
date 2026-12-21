-- Self-service customer registration is the default.
-- Enable the seeded registration setting without overwriting an explicit
-- operator/admin choice (which records updated_by).

UPDATE platform_settings
   SET value = jsonb_set(value, '{allowPublicSignUp}', 'true'::jsonb),
       updated_at = NOW()
 WHERE key = 'registration'
   AND updated_by IS NULL
   AND COALESCE((value->>'allowPublicSignUp')::BOOLEAN, FALSE) = FALSE;
