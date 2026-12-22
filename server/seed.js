import bcrypt from 'bcryptjs';
import {
  ADMIN_EMAIL,
  ADMIN_NAME,
  ADMIN_PASSWORD,
  DEMO_FAN_EMAIL,
  DEMO_FAN_NAME,
  DEMO_FAN_PASSWORD,
  MATCH
} from './config.js';
import {
  createUser,
  findUserByEmail,
  getMatchRow,
  getMeta,
  insertChatMessage,
  insertMatchRow,
  setMeta,
  updateMatchRuntime
} from './db.js';
import { createRuntime } from './matchEngine.js';

const DEMO_FANS = [
  { email: 'priya@krikbuzz.live', name: 'Priya Nair' },
  { email: 'arjun@krikbuzz.live', name: 'Arjun Mehta' },
  { email: 'meera@krikbuzz.live', name: 'Meera Iyer' }
];

const DEMO_CHAT = [
  ['priya@krikbuzz.live', 'Match night at the Wankhede! Let’s go, India! 🏏🔥'],
  ['arjun@krikbuzz.live', 'Calling 6–10 for the next over. Who is with me?'],
  ['meera@krikbuzz.live', 'That AI commentary on every ball is such a vibe ⚡']
];

function ensureUser({ email, password, name, role }) {
  const existing = findUserByEmail(email);
  if (existing) return existing;
  return createUser({
    email,
    passwordHash: bcrypt.hashSync(password, 10),
    name,
    role
  });
}

export function seedDatabase() {
  // Demo match with durable runtime state. Existing live state is preserved.
  const existingMatch = getMatchRow(MATCH.id);
  if (!existingMatch) {
    insertMatchRow({
      id: MATCH.id,
      title: MATCH.title,
      format: MATCH.format,
      venue: MATCH.venue,
      overs: MATCH.overs,
      teamA: MATCH.teamA,
      teamB: MATCH.teamB,
      cycle: 1,
      runtime: createRuntime(1, 1, null, MATCH)
    });
  } else {
    try {
      const runtime = JSON.parse(existingMatch.runtime);
      if (!runtime || !Array.isArray(runtime.batters) || !runtime.bowlers) throw new Error('bad runtime');
    } catch {
      updateMatchRuntime(MATCH.id, 1, createRuntime(1, 1, null, MATCH));
    }
  }

  const admin = ensureUser({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    name: ADMIN_NAME,
    role: 'admin'
  });
  const fan = ensureUser({
    email: DEMO_FAN_EMAIL,
    password: DEMO_FAN_PASSWORD,
    name: DEMO_FAN_NAME,
    role: 'fan'
  });

  const extraFans = DEMO_FANS.map((item) =>
    ensureUser({ ...item, password: DEMO_FAN_PASSWORD, role: 'fan' })
  );

  // A little opening atmosphere in the fan stand, seeded once.
  if (!getMeta('demo_chat_seeded')) {
    const base = Date.now() - 9000;
    DEMO_CHAT.forEach(([email, text], index) => {
      const user = [fan, ...extraFans].find((item) => item.email === email) || extraFans[index];
      if (user) {
        insertChatMessage({
          matchId: MATCH.id,
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          text,
          createdAt: new Date(base + index * 2200).toISOString()
        });
      }
    });
    setMeta('demo_chat_seeded', new Date().toISOString());
  }

  return { admin, fan };
}
