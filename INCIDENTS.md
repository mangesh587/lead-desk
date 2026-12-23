## Bug 1: Late-Night Leads Missing from the Daily Digest

### 1. Problem

Leads received late at night in India were missing from the following morning's daily email summary.

### 2. Investigation and Root Cause

The date-window calculation in `server/lib/digest.js` mixed server-local date calculations with an explicit IST offset. The application could therefore calculate incorrect reporting boundaries when the server's timezone was not set to India Standard Time.

The server's deployment region does not guarantee that the Node.js process uses the IST timezone.

### 3. Fix Implemented

Updated `server/lib/digest.js` to calculate the reporting window explicitly using IST (UTC+05:30), without depending on the server's local timezone.

The implementation:
- Determines the current calendar date in IST.
- Calculates the start of the previous IST calendar day.
- Calculates the end of that day as an inclusive timestamp.
- Uses the resulting UTC timestamps when querying leads for the digest.

### 4. Regression Test

Added `test/digest.test.js`. The test launches a Node.js process with the timezone set to UTC and checks the digest window for a fixed timestamp.

It verifies that the digest covers the previous calendar day in IST and returns the expected UTC boundaries.

### 5. Verification

Executed:

```powershell
node --test test/digest.test.js
```

The regression test passed.

### 6. Result

The daily digest now uses consistent IST calendar-day boundaries, regardless of the server's local timezone.

### 7. Git Commit

- Commit: `0f112e2`
- Message: `Fix IST date boundaries in daily digest`

---

## Bug 2: "Leads Today" Counter Resets on the Live Website

### 1. Problem

The dashboard's "Leads today" counter could display zero even when leads had already been submitted. The count could become inconsistent after a server restart or when requests were handled by different application instances.

### 2. Investigation and Root Cause

Inspected the lead-submission endpoint and the `/api/stats` endpoint in `server/app.js`.

The original implementation maintained the daily count in an in-memory JavaScript variable. In-memory values are not persistent:
- They are lost when the server restarts.
- Separate serverless or application instances can maintain different counter values.
- The counter is not a reliable source of truth for data stored in the database.

The `/api/stats` endpoint returned this in-memory value instead of calculating the count from SQLite.

### 3. Fix Implemented

Updated the implementation to calculate the daily count directly from the SQLite database.

Changes:
1. Removed the in-memory `leadsToday` and `counterDay` variables.
2. Removed manual counter-incrementing logic from the lead-submission endpoint.
3. Added the reusable `istDayWindow()` function in `server/lib/digest.js`.
4. Updated `/api/stats` in `server/app.js` to execute a database `COUNT(*)` query.
5. Used the start of the IST day as an inclusive boundary and the start of the next IST day as an exclusive boundary.

### 4. Regression Tests

Added `test/stats.test.js` with tests that verify:
- Only leads within the current IST calendar day are counted.
- Submitting an enquiry through the API increases the count.

### 5. Verification

Executed:

```powershell
node --test test/stats.test.js
```

Both statistics tests passed. The digest and lead API tests were also rerun successfully.

The dashboard was manually checked: submitting an enquiry increased the displayed count.

### 6. Result

The dashboard now calculates today's lead count from persistent database records. The result no longer depends on an in-memory counter.

### 7. Git Commit

- Commit: `54e04f2`
- Message: `Fix leads today counter using database`

---

## Bug 3: Leads List Becomes Slow with Hundreds of Leads

### 1. Problem

The Leads page became slow as the database accumulated hundreds of lead records.

### 2. Investigation and Root Cause

Inspected the `/api/leads` endpoint in `server/app.js`.

The original implementation used an N+1 query pattern:
1. One query retrieved the leads.
2. An additional query retrieved the owner for each lead.
3. Another query counted notes for each lead.

As the number of leads increased, the number of database queries increased with it. In the performance test with 250 leads, the endpoint required 502 prepared queries, including the authentication lookup.

### 3. Fix Implemented

Reworked the lead-list query to retrieve the required information using SQL joins and an aggregated notes subquery.

The updated query:
- Joins `leads` with `users` to retrieve the owner name.
- Uses a grouped subquery to count notes for each lead.
- Uses `COALESCE` to return zero when a lead has no notes.
- Applies the existing lead access scope.
- Sorts leads by creation time in descending order.

Added `server/migrations/004_lead_list_indexes.sql` with indexes for:
- Lead creation time.
- Team, owner, and creation time.
- Notes by lead ID.

### 4. Regression Test

Added `test/performance.test.js`.

The test creates 250 leads and verifies:
- All 250 leads are returned.
- The owner name is included.
- The notes count is correct.
- The number of prepared queries remains fixed rather than increasing with the number of leads.

Before the fix, the test observed 502 prepared queries. After the fix, it observed 2, including the authentication lookup.

### 5. Verification

Executed:

```powershell
node --test test/performance.test.js
```

The performance regression test passed.

### 6. Result

The lead list now uses a fixed number of database queries for the tested dataset size, avoiding the previous N+1 query pattern.

### 7. Git Commit

- Commit: `6062fc4`
- Message: `Optimize leads API query performance`

---

## Bug 4: Manager Can See Leads from Other Teams

### 1. Problem

A manager could view leads belonging to teams other than their own.

For example:
- A Sales Manager could view Sales and Accounts leads.
- An Accounts Manager could view Accounts and Sales leads.

Managers should only be able to view leads belonging to their assigned team. This was an authorization and data-visibility issue.

### 2. Investigation and Root Cause

Inspected `server/lib/access.js`, which contains the `leadScope()` function used to determine which leads a user can access.

The original implementation grouped administrators and managers in the same condition:

```js
if (user.role === 'admin' || user.role === 'manager') {
  return { where: '1 = 1', params: [] };
}
```

The SQL condition `1 = 1` is always true. Therefore, it did not restrict results by team.

As a result, managers received the same unrestricted lead access as administrators. The member-level condition already applied team and ownership restrictions.

### 3. Reproducing the Bug

Created `test/access.test.js` with four regression tests:

1. Admin can access leads from all teams.
2. Sales Manager can access only Sales team leads.
3. Accounts Manager can access only Accounts team leads.
4. A member can access assigned and unassigned leads within their own team.

Executed:

```powershell
node --test test/access.test.js
```

Before the fix:
- Admin test passed.
- Sales Manager test failed because the returned scope was unrestricted.
- Accounts Manager test failed for the same reason.
- Member test passed.

The two failing manager tests reproduced the reported issue.

### 4. Fix Implemented

Updated `server/lib/access.js` to handle administrators and managers separately.

The corrected access rules are:

```js
export function leadScope(user) {
  if (user.role === 'admin') {
    return { where: '1 = 1', params: [] };
  }

  if (user.role === 'manager') {
    return {
      where: 'leads.team = ?',
      params: [user.team],
    };
  }

  return {
    where: 'leads.team = ? AND (leads.owner_id = ? OR leads.owner_id IS NULL)',
    params: [user.team, user.id],
  };
}
```

The changes ensure:
- Admins retain access to all teams.
- Managers are restricted to their own team.
- Members retain their existing team and ownership restrictions.

### 5. Regression Tests and Verification

Executed the regression tests again:

```powershell
node --test test/access.test.js
```

All four access-control tests passed after the fix.

Then executed the complete project test suite:

```powershell
npm test
```

Results at the time of verification:
- Total tests: 13
- Passed: 13
- Failed: 0

The application was also checked using the available seeded accounts. The Leads page showed records according to the signed-in user's role and team.

### 6. Result

Managers can now access only leads belonging to their own team. Administrators retain access to all teams, and member-level restrictions remain unchanged.

This fix changes which lead records a user can access; it does not change the website's visual layout or automatically assign unassigned leads.

### 7. Git Commit

- Commit: `0e4a78f`
- Message: `Restrict managers to their own team leads`
- GitHub repository: https://github.com/mangesh587/lead-desk

---

## Bug 5: Notes Disappear After Database Migration

### 1. Problem

Previously saved notes were not appearing in the lead details after the database migration. The notes existed in the database, but their content was missing from the column used by the application.

### 2. Investigation and Root Cause

The original notes table stored note text in the `body` column.

Migration `003_notes_content.sql` introduced a new `content` column and attempted to copy existing notes into it. However, the migration used an incorrect condition:

```sql
UPDATE notes SET content = body WHERE content IS NOT NULL;
```

Because the newly added `content` column was initially NULL for existing notes, the condition prevented those notes from being copied.

The application retrieves note text from the `content` column, which caused previously saved notes to appear empty.

### 3. Reproducing the Bug

Created `test/notes-migration.test.js` to reproduce the issue.

The test:
- Creates a temporary database using the original migrations.
- Inserts an existing note into the `body` column.
- Applies migration `003_notes_content.sql`.
- Verifies that the existing note's `content` is NULL.
- Applies the corrective migration and verifies that the note content is restored.

### 4. Fix Implemented

Added a new migration:

`server/migrations/005_backfill_notes_content.sql`

The migration copies existing note text into `content` only when the content is missing:

```sql
UPDATE notes
SET content = body
WHERE content IS NULL AND body IS NOT NULL;
```

The original migration was not modified because it may already have been applied to an existing database.

### 5. Regression Tests and Verification

Executed:

```powershell
node --test test/notes-migration.test.js
npm test
```

Results at the time of verification:

- Bug 5 migration test: Passed
- Total tests: 14
- Passed: 14
- Failed: 0

### 6. Result

Existing notes stored in the `body` column can now be copied into the `content` column by the corrective migration. The application can then retrieve and display those notes again.

Newly created notes continue to work normally. No changes were made to the website's visual layout or design.

The corrective migration must be applied to the database containing the existing notes for them to be restored.

### 7. Git Commit

- Commit: `62a073b`
- Message: `Fix existing notes missing after migration`
- GitHub repository: https://github.com/mangesh587/lead-desk

---

## Overall Progress

| Bug | Description | Status |
|---|---|---|
| 1 | Late-night leads missing from daily digest | Fixed, tested, and pushed |
| 2 | Leads today counter resets | Fixed, tested, and pushed |
| 3 | Leads list slow with hundreds of leads | Fixed, tested, and pushed |
| 4 | Manager can see other teams' leads | Fixed, tested, and pushed |
| 5 | Notes disappear after database migration | Fixed, tested, and pushed |
| 6 | Duplicate thank-you messages and duplicate leads | Not started |

**Documentation note:** Test totals above are the results recorded when each fix was verified. The full test suite should be run again after all six fixes are complete.