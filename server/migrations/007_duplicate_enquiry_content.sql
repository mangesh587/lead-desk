CREATE TABLE IF NOT EXISTS lead_enquiry_dedup (
  email_key TEXT NOT NULL,
  message_key TEXT NOT NULL,
  lead_id INTEGER NOT NULL REFERENCES leads(id),
  PRIMARY KEY (email_key, message_key)
);

INSERT OR IGNORE INTO lead_enquiry_dedup (email_key, message_key, lead_id)
SELECT
  lower(trim(email)),
  lower(trim(message)),
  MIN(id)
FROM leads
WHERE email IS NOT NULL
  AND message IS NOT NULL
GROUP BY lower(trim(email)), lower(trim(message));
