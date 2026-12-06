UPDATE site_settings
SET value_json = json_set(
  value_json,
  '$.email',
  'zhao@zhao233.xyz'
),
updated_at = CURRENT_TIMESTAMP
WHERE key = 'profile';
