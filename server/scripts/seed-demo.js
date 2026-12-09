// Demo data for Flexo Chat: fictional people, channels and conversations.
//
//   npm run seed:demo              add demo data (skips if already present)
//   npm run seed:demo -- --remove  delete ALL demo people, their messages and demo channels
//
// Every demo person signs in with DEMO_PASSWORD below. All names, companies and
// messages are made up. Emails use the reserved-style @demo.local domain.

import bcrypt from 'bcryptjs';
import { db, tx } from '../src/db.js';
import { addMember } from '../src/store.js';

export const DEMO_PASSWORD = 'FlexoDemo2026!';
const DEMO_DOMAIN = 'demo.local';

const PEOPLE = {
  maria: { name: 'Maria Santos', title: 'Sales Manager' },
  jose: { name: 'Jose Reyes', title: 'Production Supervisor' },
  ana: { name: 'Ana Cruz', title: 'QA Inspector' },
  mark: { name: 'Mark Villanueva', title: 'Warehouse Lead' },
  grace: { name: 'Grace Mendoza', title: 'Accountant' },
  paolo: { name: 'Paolo Garcia', title: 'HR Officer' },
  kevin: { name: 'Kevin Bautista', title: 'IT Support' },
  ramon: { name: 'Ramon Dela Cruz', title: 'Plant Manager' },
};
const emailOf = (key) => `${PEOPLE[key].name.toLowerCase().replace(/\s+/g, '.')}@${DEMO_DOMAIN}`;

const CHANNELS = [
  { name: 'announcements', topic: 'Company news from management', members: 'all' },
  { name: 'sales', topic: 'Orders, quotes and customer updates', members: ['maria', 'grace', 'ramon', 'mark', 'jose'] },
  { name: 'production', topic: 'Line status, schedules and shift handover', members: ['jose', 'ana', 'ramon', 'mark', 'kevin'] },
  { name: 'warehouse', topic: 'Stock, receiving and deliveries', members: ['mark', 'maria', 'jose', 'grace'] },
  { name: 'management', topic: 'Managers only', private: true, members: ['ramon', 'maria', 'jose', 'grace', 'paolo'] },
];

// [daysAgo, "HH:MM", who, body]. Conversations are in time order within each target.
const CONVERSATIONS = {
  general: [
    [3, '08:02', 'paolo', 'Good morning everyone! Reminder: the company sports fest sign-up sheet is due this Friday 🏀'],
    [3, '08:15', 'kevin', 'Also, please restart your PCs today. Windows updates are pending on most machines.'],
    [2, '12:31', 'grace', 'Anyone ordering lunch? We are getting from the carinderia across the street.'],
    [2, '12:33', 'mark', 'Count me in! Adobo please 😄'],
    [2, '12:34', 'ana', 'Same here, thanks Grace!'],
    [0, '08:05', 'ramon', 'Good morning team. Great work hitting our output target last week 👏'],
  ],
  announcements: [
    [4, '09:00', 'ramon', 'Welcome to Flexo Chat! From now on, please use this app for internal communication instead of group texts.'],
    [4, '09:02', 'ramon', 'Use #production for line updates, #sales for orders and #warehouse for deliveries. DM each other for anything else.'],
    [1, '16:30', 'paolo', 'Payroll cut-off is this Wednesday. Please submit your timesheet corrections to HR before then.'],
  ],
  sales: [
    [2, '09:12', 'maria', 'Sunrise Beverages confirmed a rush order: 40 pallets, needed by Friday. Can production fit it in?'],
    [2, '09:20', 'jose', "Tight but doable if we run Line 2 on overtime Wednesday and Thursday. I'll confirm by noon."],
    [2, '11:48', 'jose', 'Confirmed. Line 2 overtime is approved. Rush order goes out Friday morning.'],
    [2, '11:52', 'maria', "Perfect, thanks Jose! I'll tell the customer 🙌"],
    [1, '14:05', 'grace', 'Maria, Acme Foods still has an open balance from last month. Can you follow up before we release their next order?'],
    [1, '14:20', 'maria', "Will call their purchasing today. I'll update you here."],
    [0, '09:40', 'maria', 'Acme Foods says payment goes out tomorrow. Quote for their new item is here: https://example.com/quotes/acme-q-1042'],
  ],
  production: [
    [1, '06:05', 'jose', 'Shift handover: Line 1 running normally. Line 2 had a 20-min stop at 04:30 (roller jam), cleared.'],
    [1, '07:30', 'ana', 'QC hold on batch B-2291 ⚠️ Seal strength below spec on 3 of 10 samples. Please do not ship until re-tested.'],
    [1, '07:42', 'jose', 'Noted. Batch B-2291 is set aside. Is it the sealer temperature again?'],
    [1, '07:45', 'ana', 'Likely. Readings show it dropped around 3 AM. Re-test results by 10 AM.'],
    [1, '09:58', 'ana', '✅ Re-test passed on all 10 samples. B-2291 is released.'],
    [1, '10:03', 'ramon', 'Good catch Ana. Jose, let\'s get maintenance to check the sealer heater this weekend.'],
    [0, '06:02', 'jose', 'Shift handover: both lines running. Rush order for Sunrise is 60% done.'],
    [0, '07:15', 'kevin', 'FYI: the label printer on Line 1 is back online after the driver update.'],
  ],
  warehouse: [
    [2, '15:10', 'mark', 'Receiving: raw materials from the supplier arrived, 12 pallets. Stored in Bay C.'],
    [1, '10:20', 'maria', 'Mark, can we have the Sunrise rush order staged at the loading dock by Thursday 5 PM?'],
    [1, '10:26', 'mark', 'Yes. Truck is booked for Friday 7 AM 🚚'],
    [0, '08:30', 'grace', 'Reminder: month-end inventory count is next Monday. Please prepare the count sheets.'],
    [0, '08:41', 'mark', "Copy. I'll print the sheets Friday."],
  ],
  management: [
    [2, '17:00', 'ramon', 'Agenda for Thursday meeting: Q4 output, overtime budget, and the new hire plan.'],
    [2, '17:12', 'grace', "I'll bring the overtime cost summary for the past 3 months."],
    [2, '17:20', 'paolo', "Two candidates for the QA assistant role are shortlisted. I'll share CVs by Wednesday."],
    [0, '10:05', 'maria', "Sales forecast for next month is up ~15% because of Sunrise. We may need a third shift soon."],
  ],
  'dm:jose:ana': [
    [1, '07:50', 'jose', 'Ana, do you need anyone from my team to help with the re-test?'],
    [1, '07:52', 'ana', 'One operator would help to pull samples, thank you!'],
    [1, '07:53', 'jose', 'Sending Rico over now.'],
  ],
  'dm:maria:grace': [
    [1, '14:30', 'maria', 'Hi Grace, can you send me the Acme statement of account so I can forward it?'],
    [1, '14:41', 'grace', 'Sent to your email just now 📎'],
    [1, '14:42', 'maria', 'Got it, salamat!'],
  ],
  'dm:kevin:ramon': [
    [0, '07:20', 'kevin', 'Sir Ramon, your new laptop is ready for pickup at the IT room.'],
    [0, '07:35', 'ramon', "Thanks Kevin, I'll drop by after lunch."],
  ],
};

const demoUserIds = () =>
  db.prepare('SELECT id FROM users WHERE email LIKE ?').all(`%@${DEMO_DOMAIN}`).map((r) => r.id);

function remove() {
  const ids = demoUserIds();
  if (!ids.length) return console.log('No demo data found. Nothing to remove.');
  const inList = `(${ids.map(() => '?').join(',')})`;
  tx(() => {
    // Demo channels and DMs that involve demo people (their messages and memberships cascade).
    const channelIds = db
      .prepare(
        `SELECT id FROM channels WHERE created_by IN ${inList}
         UNION SELECT c.id FROM channels c JOIN channel_members m ON m.channel_id = c.id
           WHERE c.is_dm = 1 AND m.user_id IN ${inList}`
      )
      .all(...ids, ...ids)
      .map((r) => r.id);
    for (const cid of channelIds) db.prepare('DELETE FROM channels WHERE id = ?').run(cid);
    // Anything demo people posted elsewhere (e.g. #general).
    db.prepare(`DELETE FROM messages WHERE user_id IN ${inList}`).run(...ids);
    db.prepare(`DELETE FROM channel_members WHERE user_id IN ${inList}`).run(...ids);
    db.prepare(`DELETE FROM users WHERE id IN ${inList}`).run(...ids);
    console.log(`Removed ${ids.length} demo people and ${channelIds.length} demo channels/DMs.`);
  });
}

function seed() {
  if (demoUserIds().length) {
    console.log('Demo data is already present. To start over: npm run seed:demo -- --remove, then seed again.');
    return;
  }
  for (const ch of CHANNELS) {
    const existing = db.prepare('SELECT id FROM channels WHERE name = ?').get(ch.name);
    if (existing) {
      console.log(`A channel named #${ch.name} already exists. Rename or delete it before seeding demo data.`);
      process.exitCode = 1;
      return;
    }
  }

  const hash = bcrypt.hashSync(DEMO_PASSWORD, 10);
  const nowMs = Date.now();

  tx(() => {
    const ids = {};
    for (const [key, p] of Object.entries(PEOPLE)) {
      const { lastInsertRowid } = db
        .prepare('INSERT INTO users (email, name, title, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(emailOf(key), p.name, p.title, hash, nowMs - 5 * 86400000);
      ids[key] = Number(lastInsertRowid);
    }

    // Previews need someone who can approve sign-ups: Ramon becomes admin if there is none yet.
    const hasAdmin = db.prepare("SELECT 1 FROM users WHERE role = 'admin' AND status = 'active'").get();
    if (!hasAdmin) db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(ids.ramon);

    const channelIds = { general: db.prepare("SELECT id FROM channels WHERE name = 'general'").get().id };
    for (const key of Object.keys(ids)) addMember(channelIds.general, ids[key]);

    for (const ch of CHANNELS) {
      const { lastInsertRowid } = db
        .prepare('INSERT INTO channels (name, topic, is_private, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(ch.name, ch.topic, ch.private ? 1 : 0, ids.ramon, nowMs - 5 * 86400000);
      const cid = Number(lastInsertRowid);
      channelIds[ch.name] = cid;
      const members = ch.members === 'all' ? Object.keys(ids) : ch.members;
      for (const key of members) addMember(cid, ids[key]);
    }

    for (const target of Object.keys(CONVERSATIONS)) {
      if (!target.startsWith('dm:')) continue;
      const [, a, b] = target.split(':');
      const [lo, hi] = [ids[a], ids[b]].sort((x, y) => x - y);
      const { lastInsertRowid } = db
        .prepare('INSERT INTO channels (name, is_private, is_dm, created_by, created_at) VALUES (?, 1, 1, ?, ?)')
        .run(`dm:${lo}:${hi}`, ids[a], nowMs - 5 * 86400000);
      channelIds[target] = Number(lastInsertRowid);
      addMember(channelIds[target], ids[a]);
      addMember(channelIds[target], ids[b]);
    }

    // Messages are ordered by id, so a channel that already has real messages gets the demo
    // messages "just now" instead of back-dated, to keep its timeline in order.
    const insertMsg = db.prepare('INSERT INTO messages (channel_id, user_id, body, created_at) VALUES (?, ?, ?, ?)');
    let count = 0;
    for (const [target, lines] of Object.entries(CONVERSATIONS)) {
      const cid = channelIds[target];
      const hasMessages = !!db.prepare('SELECT 1 FROM messages WHERE channel_id = ? LIMIT 1').get(cid);
      lines.forEach(([daysAgo, hhmm, who, body], i) => {
        let ts;
        if (hasMessages) ts = nowMs - (lines.length - i) * 60000;
        else {
          const d = new Date(nowMs);
          d.setDate(d.getDate() - daysAgo);
          const [h, m] = hhmm.split(':').map(Number);
          d.setHours(h, m, 0, 0);
          ts = Math.min(d.getTime(), nowMs - (lines.length - i) * 60000);
        }
        insertMsg.run(cid, ids[who], body, ts);
        count++;
      });
    }

    // Demo people have read everything, except the latest DM sent to them, so signing in
    // as one of them shows an unread badge.
    db.prepare(
      `UPDATE channel_members SET last_read_id = (SELECT COALESCE(MAX(id), 0) FROM messages WHERE channel_id = channel_members.channel_id)
       WHERE user_id IN (${Object.values(ids).join(',')})`
    ).run();
    for (const target of Object.keys(CONVERSATIONS).filter((t) => t.startsWith('dm:'))) {
      const cid = channelIds[target];
      const last = db.prepare('SELECT id, user_id FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT 1').get(cid);
      db.prepare('UPDATE channel_members SET last_read_id = ? WHERE channel_id = ? AND user_id <> ?').run(
        last.id - 1,
        cid,
        last.user_id
      );
    }

    console.log(`Added ${Object.keys(ids).length} demo people, ${CHANNELS.length} channels, ${count} messages.`);
    console.log(`Sign in as any of them with their email (e.g. ${emailOf('maria')}); the password is in server/scripts/seed-demo.js.`);
    console.log(`${PEOPLE.ramon.name} (${emailOf('ramon')}) is an admin if no admin existed before.`);
  });
}

if (process.argv.includes('--remove')) remove();
else seed();
