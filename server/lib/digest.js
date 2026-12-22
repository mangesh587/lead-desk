const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SALES_HEAD = 'sales-head@leaddesk.example';

// Returns today's calendar-day boundaries in IST.
export function istDayWindow(now = new Date()) {
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  const ymd = istNow.toISOString().slice(0, 10);

  const start = new Date(`${ymd}T00:00:00.000+05:30`);
  const endExclusive = new Date(start.getTime() + DAY_MS);

  return { ymd, start, endExclusive };
}

// The daily summary covers yesterday in India (IST).
export function digestWindow(now = new Date()) {
  const today = istDayWindow(now);
  const start = new Date(today.start.getTime() - DAY_MS);
  const end = new Date(today.start.getTime() - 1);

  const ymd = new Date(start.getTime() + IST_OFFSET_MS)
    .toISOString()
    .slice(0, 10);

  return { ymd, start, end };
}

export async function runDigest(db, mailer, now = new Date()) {
  const { ymd, start, end } = digestWindow(now);

  const leads = db.prepare(`
    SELECT id, name, email, team, created_at
    FROM leads
    WHERE created_at >= ? AND created_at <= ?
    ORDER BY created_at
  `).all(start.toISOString(), end.toISOString());

  const lines = leads.map(
    (lead) => `- ${lead.name} (${lead.email}), ${lead.team}`
  );

  const body = leads.length
    ? `${leads.length} new leads on ${ymd}:\n${lines.join('\n')}`
    : `No new leads on ${ymd}.`;

  await mailer.send({
    to: SALES_HEAD,
    subject: `Lead summary for ${ymd}`,
    body
  });

  return { date: ymd, count: leads.length, leads };
}
