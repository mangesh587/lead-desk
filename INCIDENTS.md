## Bug 1: Late-Night Leads Missing from the Next Morning's Daily Digest

### 1. Problem
Leads submitted late at night were missing from the daily digest sent the following morning. This caused the sales team to miss enquiries received during the previous day.

### 2. Root Cause
The digest date calculation depended on the server's local timezone while also applying an IST offset. Since the production server's timezone could differ from IST, the date boundaries were calculated incorrectly.

### 3. Fix Implemented
Updated `server/lib/digest.js` to calculate the start and end of each day explicitly using the IST timezone (UTC+05:30). The digest now consistently selects leads from the previous IST calendar day, regardless of the server's timezone.

### 4. Before and After Results
- **Before:** Leads submitted near midnight could fall outside the digest's calculated date range and be missed.
- **After:** The digest uses fixed IST day boundaries, so late-night leads are included in the correct day's report.
- **Before:** Date calculations could produce different results depending on the server timezone.
- **After:** The calculation produces consistent results even when the Node.js process runs in UTC.

### 5. Test
Added `test/digest.test.js` to verify the digest date boundaries using a fixed timestamp and a Node.js process running with `TZ=UTC`. The test confirmed the correct previous-day IST date, start time, and end time. The test passed.

---

## Bug 2: Leads Today Counter Resets to Zero

### 1. Problem
The Leads Today counter displayed an incorrect value and could reset to zero after the server restarted. This made the dashboard statistics unreliable.

### 2. Root Cause
The counter relied on an in-memory variable. In-memory values are lost when the server restarts and are not shared between separate server instances. The count was not being calculated directly from the database.

### 3. Fix Implemented
Updated the `/api/stats` endpoint in `server/app.js` to calculate the number of leads directly from the database. The query counts leads whose `created_at` timestamp falls within the current IST day.

### 4. Before and After Results
- **Before:** The counter depended on temporary server memory and could return zero after a restart.
- **After:** The counter reads the count from the database, so previously created leads remain included.
- **Before:** The displayed count could become inaccurate when the server process restarted.
- **After:** The count is calculated from stored lead records using the correct IST date range.

### 5. Test
Added `test/stats.test.js` to verify that the endpoint counts leads within the IST day and updates when a new lead is submitted. Also manually verified the dashboard counter by submitting leads and checking that the displayed count increased from 1 to 2. Tests passed.

---

## Bug 3: Leads List Becomes Slow with Hundreds of Records

### 1. Problem
The leads list became slow when the database contained hundreds of records. Loading lead information required multiple database queries for individual records.

### 2. Root Cause
The API used an N+1 query pattern. It first fetched the leads and then executed additional queries to retrieve owner information and note counts for each lead. This caused the number of database queries to increase with the number of leads.

### 3. Fix Implemented
Updated the `/api/leads` endpoint to retrieve lead details, owner names, and note counts using a single SQL query with `LEFT JOIN` operations and an aggregated notes subquery. Added database indexes on lead creation date, team/owner/date, and note lead ID to improve query performance.

### 4.  Before and After Results
- **Before:** Loading 250 leads required approximately 502 database queries.
- **After:** Loading the same 250 leads required only 2 prepared queries in the test environment: one for authentication and one for the leads list.
- **Before:** Additional database queries increased as the number of leads increased.
- **After:** The leads list retrieves the required information using one main query, reducing unnecessary database operations.

### 5. Test
Added `test/performance.test.js` with 250 sample leads and notes. The test verifies that owner names and note counts are returned correctly and checks the query count. The test confirmed the reduction from 502 queries to 2 prepared queries. It passed.

---

## Bug 4: Sales Manager Can See Accounts Team Leads

### 1. Problem
A sales manager could access leads belonging to the Accounts team. This exposed information outside the manager's assigned team.

### 2. Root Cause
The `leadScope()` function in `server/lib/access.js` treated administrators and managers the same way. Both roles received unrestricted access to all leads.

### 3. Fix Implemented
Updated `leadScope()` to handle each role separately:
- Administrators can access all leads.
- Managers can access leads belonging only to their assigned team.
- Regular team members can access leads assigned to them or unassigned leads within their own team.

### 4. Before and After Results
- **Before:** A manager could receive leads belonging to another team because the manager role had unrestricted access.
- **After:** A Sales manager can access only Sales team leads.
- **Before:** The access condition did not distinguish between administrator and manager permissions.
- **After:** Administrators retain full access, while managers and team members are restricted according to their roles and teams.

### 5. Test
Added `test/access.test.js` to verify access for administrators, Sales managers, Accounts managers, and regular team members. The manager access tests failed with the original unrestricted logic. After the fix, all four role-based access tests passed.

---

## Bug 5: Existing Notes Become Empty After Database Migration

### 1. Problem
Notes created before a database migration appeared empty when users opened their leads. Existing note records were still present, but their content was not displayed.

### 2. Root Cause
Migration `003_notes_content.sql` introduced a new `content` column. However, its update condition was incorrect:

```sql
UPDATE notes SET content = body WHERE content IS NOT NULL;
```

Since the newly added `content` column contained NULL values, the existing note content was not copied from the old `body` column.

### 3. Fix Implemented
Added a new migration named `005_backfill_notes_content.sql` instead of modifying the previously existing migration. It copies the old note content into the new column wherever the content is NULL and the old body contains data.

```sql
UPDATE notes
SET content = body
WHERE content IS NULL AND body IS NOT NULL;
```

### 4. Before and After Results
- **Before:** Existing notes had their original text in the `body` column, but the application read from the empty `content` column.
- **After:** The new migration copies the existing text from `body` into `content`.
- **Before:** Notes appeared empty even though their original records still existed in the database.
- **After:** Existing note content becomes available to the application through the `content` column.

### 5. Test
Added `test/notes-migration.test.js` using a temporary SQLite database. The test creates an old note, applies migration `003`, verifies that the new content column is NULL, and then applies migration `005`. It confirms that the original note text is restored. The test passed.

**Note:** Migration `005` must be applied to the target database for existing notes to be restored there.

---

## Bug 6: Duplicate Thank-You Messages and Duplicate Leads

### 1. Problem
Submitting the same enquiry multiple times could create duplicate lead records and send duplicate thank-you messages. This could happen when a user submitted the form again or when a request was retried.

### 2. Root Cause
The application did not have a reliable database-level check to prevent duplicate enquiries. Although the frontend generated a submission ID, the backend did not enforce sufficient duplicate protection based on the enquiry's email address and message.

### 3. Fix Implemented
Added two database migrations:

- `006_unique_submission_id.sql` adds a unique index for non-NULL submission IDs.
- `007_duplicate_enquiry_content.sql` creates a `lead_enquiry_dedup` table and records existing email/message combinations.

Updated the `POST /api/leads` endpoint to normalize email addresses and messages, check for existing submissions inside a database transaction, and prevent duplicate lead creation and thank-you emails.

The duplicate rules are:
- Same email and same message: treated as a duplicate.
- Same email and different message: accepted as a new enquiry.
- Different email and same message: accepted as a new enquiry.

Existing lead records are not deleted.

### 4. Before and After Results
- **Before:** Repeating the same enquiry could create another lead record and send another thank-you message.
- **After:** Repeating an enquiry with the same email and message returns the existing lead instead of creating another record.
- **Before:** The backend did not reliably distinguish duplicate requests from new enquiries.
- **After:** Submission IDs and normalized email/message combinations are checked before inserting a new lead or sending a thank-you message.
- **Before:** Repeated requests could result in duplicate records.
- **After:** Different messages from the same email address and identical messages from different email addresses are still accepted as new enquiries.

### 5. Test
Added `test/duplicate-submissions.test.js` with four test cases:
1. Same email and same message with different submission IDs.
2. Same email with a different message.
3. Different email with the same message.
4. Same email and message with different letter casing and extra whitespace.

The tests verify that duplicate enquiries do not create additional leads or send additional emails, while valid new enquiries are accepted. All four tests passed.

---
