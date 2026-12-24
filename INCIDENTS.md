from pathlib import Path
import pypandoc

content = r"""# Incident Report – Lead Desk

## Bug 1: Late-Night Leads Missing from the Daily Digest

### 1. Problem
Leads submitted late at night in India were not appearing in the following morning's daily email summary.

### 2. Root Cause
The date calculation in `server/lib/digest.js` mixed the server's local timezone with an explicit IST offset. Since the deployment environment is not guaranteed to run in IST, the application could calculate the wrong start and end times for the reporting day.

### 3. Fix Implemented
Updated `server/lib/digest.js` to calculate the reporting window using IST (UTC+05:30) explicitly. The function now determines the current IST date, calculates the previous IST calendar day's start and end, and uses those UTC timestamps when retrieving leads. The calculation no longer depends on the server's local timezone.

### 4. Test and Verification
Added `test/digest.test.js`. It starts a Node.js process with its timezone set to UTC and checks the digest window against a fixed timestamp. The test verifies that the previous IST calendar day is selected and that the UTC boundaries are correct.

Ran:

```powershell
node --test test/digest.test.js
```

The regression test passed. The test covers the timezone condition that caused the issue; the recorded verification confirms the corrected calculation works when the server timezone is UTC.

---

## Bug 2: "Leads Today" Counter Resets on the Live Website

### 1. Problem
The dashboard's "Leads today" counter could show zero even though leads had already been submitted. The count could also become inconsistent after a server restart or when requests were handled by different application instances.

### 2. Root Cause
The original implementation stored the daily count in an in-memory JavaScript variable. That value is lost when the server restarts, and separate application instances can maintain different values. The `/api/stats` endpoint was returning this temporary value instead of counting the leads stored in SQLite.

### 3. Fix Implemented
Removed the in-memory `leadsToday` and `counterDay` variables and the manual counter update from the lead-submission endpoint. The `/api/stats` endpoint now runs a SQLite `COUNT(*)` query using the IST day window from `istDayWindow()` in `server/lib/digest.js`. The query includes the start of the current IST day and excludes the start of the next IST day.

### 4. Test and Verification
Added `test/stats.test.js` to check that only leads from the current IST day are counted and that submitting an enquiry increases the count.

Ran:

```powershell
node --test test/stats.test.js
```

Both statistics tests passed. The dashboard was also checked manually: after submitting an enquiry, the displayed count increased. The tests verify the corrected database-based count; no separate before-fix test output was recorded.

---

## Bug 3: Leads List Becomes Slow with Hundreds of Leads

### 1. Problem
The Leads page became slow as more records were added to the database, particularly when the list contained hundreds of leads.

### 2. Root Cause
The `/api/leads` endpoint used an N+1 query pattern. It first retrieved the leads, then ran additional queries to look up each lead's owner and count its notes. In the performance test with 250 leads, this resulted in 502 prepared queries, including the authentication lookup.

### 3. Fix Implemented
Reworked the lead-list query in `server/app.js` to use SQL joins and an aggregated notes subquery. It now retrieves owner names through a join, counts notes in one grouped subquery, and uses `COALESCE` when a lead has no notes. The existing access scope and newest-first sorting are retained.

Added `server/migrations/004_lead_list_indexes.sql` with indexes for lead creation time, team/owner/creation time, and notes by lead ID.

### 4. Test and Verification
Added `test/performance.test.js`. It creates 250 leads and checks that all leads are returned, owner names and note counts are correct, and the number of prepared queries stays fixed.

The test recorded 502 prepared queries before the optimization and 2 after it, including the authentication lookup. Ran:

```powershell
node --test test/performance.test.js
```

The performance regression test passed.

---

## Bug 4: Manager Can See Leads from Other Teams

### 1. Problem
A manager could see leads belonging to another team. For example, a Sales Manager could see Accounts leads, and an Accounts Manager could see Sales leads. Managers should only have access to leads belonging to their own team.

### 2. Root Cause
The `leadScope()` function in `server/lib/access.js` treated administrators and managers the same way. Both received the SQL condition `1 = 1`, which does not restrict the results by team. This gave managers the same unrestricted access as administrators.

### 3. Fix Implemented
Changed `leadScope()` to handle each role separately. Administrators retain access to all leads. Managers are filtered by their own team. Members continue to see assigned leads and unassigned leads within their own team, using the existing ownership rule.

### 4. Test and Verification
Added four tests in `test/access.test.js` for administrator access, Sales Manager access, Accounts Manager access, and member access.

Before the fix, the two manager tests failed because their scopes were unrestricted; the admin and member tests passed. After the change, all four tests passed.

Ran:

```powershell
node --test test/access.test.js
```

The seeded accounts were also used to check that the Leads page showed records according to the signed-in user's role and team.

---

## Bug 5: Notes Disappear After Database Migration

### 1. Problem
Previously saved notes were not showing in the lead details after a database migration. The note records were still in the database, but their text was missing from the column read by the application.

### 2. Root Cause
The original notes table stored note text in the `body` column. Migration `003_notes_content.sql` added a `content` column but used this update condition:

```sql
UPDATE notes SET content = body WHERE content IS NOT NULL;
```

For existing notes, the new `content` column was NULL. Because the migration only updated rows where `content` was already non-NULL, the old note text was not copied. The application reads from `content`, so those notes appeared empty.

### 3. Fix Implemented
Added `server/migrations/005_backfill_notes_content.sql` to copy `body` into `content` when `content` is NULL and `body` is not NULL:

```sql
UPDATE notes
SET content = body
WHERE content IS NULL AND body IS NOT NULL;
```

The earlier migration was left unchanged because it may already have been applied to an existing database. The new migration provides a corrective backfill for those databases.

### 4. Test and Verification
Added `test/notes-migration.test.js`. It creates a temporary database, inserts a note into `body`, applies the original migration, checks that `content` is NULL, and then applies the corrective migration to confirm the note text is restored.

Ran:

```powershell
node --test test/notes-migration.test.js
npm test
```

The migration test passed, and the full test suite at that stage passed 14 tests with no failures. The corrective migration must still be applied to the database containing the old notes for those records to be restored.

---

## Bug 6: Duplicate Thank-You Messages and Duplicate Leads

### 1. Problem
Submitting the same enquiry more than once could create duplicate lead records and send duplicate thank-you emails.

### 2. Root Cause
The frontend generated a new `submission_id` after each successful submission. The backend originally checked only whether that submission ID had already been processed. When the same email address and message were submitted again with a new ID, the request was treated as a new enquiry.

### 3. Fix Implemented
Added `server/migrations/006_unique_submission_id.sql` to enforce uniqueness for non-null submission IDs.

Added `server/migrations/007_duplicate_enquiry_content.sql` to create the `lead_enquiry_dedup` table and register existing email/message combinations. The migration does not delete existing lead records.

Updated the `POST /api/leads` endpoint in `server/app.js` to normalize email addresses and messages by trimming whitespace and converting them to lowercase. It checks both the submission ID and the normalized email/message combination inside a database transaction. If the enquiry is a duplicate, the API returns the existing lead ID without sending another thank-you email. A different message from the same email address, or the same message from a different email address, is still accepted.

### 4. Test and Verification
Added `test/duplicate-submissions.test.js` with four cases:

- Same email and same message with different submission IDs create only one lead and one thank-you email.
- Same email with a different message creates a new lead.
- Different email addresses with the same message create separate leads.
- Differences in capitalization and surrounding whitespace do not bypass duplicate detection.

Ran:

```powershell
node --test test/duplicate-submissions.test.js
npm test
npm run build
```

All four duplicate-submission tests passed. The complete test suite passed 18 tests with no failures, and the production build completed successfully.

The code fix was pushed in commit `0293149` (`Prevent duplicate enquiry submissions`). The migrations must be applied to the target database for this protection to take effect.

---

## Overall Status

| Bug | Description | Status |
|---|---|---|
| 1 | Late-night leads missing from daily digest | Fixed and tested |
| 2 | Leads today counter resets | Fixed and tested |
| 3 | Leads list slow with hundreds of leads | Fixed and tested |
| 4 | Manager can see other teams' leads | Fixed and tested |
| 5 | Notes disappear after database migration | Fix and migration test completed |
| 6 | Duplicate thank-you messages and duplicate leads | Fixed and tested |

Final verification after all six fixes: `npm test` — 18 passed, 0 failed; `npm run build` — successful.

GitHub repository: https://github.com/mangesh587/lead-desk
"""

out = Path("/mnt/data/INCIDENTS_final.md")
pypandoc.convert_text(content, "md", format="md", outputfile=str(out), extra_args=["--standalone"])
print(f"Created {out} ({out.stat().st_size} bytes)")
