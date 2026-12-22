import path from 'node:path';

export const MATCH_ID = 'demo';

export const BUCKETS = ['0-5', '6-10', '11+'];
export const BUCKET_LABELS = {
  '0-5': 'Tight over',
  '6-10': 'Steady scoring',
  '11+': 'Party over'
};

export const TEAMS = {
  IND: {
    code: 'IND',
    name: 'India',
    flag: '🇮🇳',
    color: '#5b9bff',
    players: [
      'Rohit Sharma',
      'Shubman Gill',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Rishabh Pant',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Axar Patel',
      'Kuldeep Yadav',
      'Arshdeep Singh',
      'Jasprit Bumrah'
    ],
    bowlers: ['Jasprit Bumrah', 'Arshdeep Singh', 'Kuldeep Yadav']
  },
  AUS: {
    code: 'AUS',
    name: 'Australia',
    flag: '🇦🇺',
    color: '#ffcc4d',
    players: [
      'Travis Head',
      'Mitchell Marsh',
      'Josh Inglis',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Tim David',
      'Matthew Wade',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood'
    ],
    bowlers: ['Mitchell Starc', 'Pat Cummins', 'Adam Zampa']
  }
};

export const MATCH = {
  id: MATCH_ID,
  title: 'India vs Australia',
  format: 'Super Six',
  overs: 6,
  venue: 'Wankhede Stadium, Mumbai',
  teamA: 'IND',
  teamB: 'AUS'
};

const envNumber = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

// Keep the demo alive: never slower than one ball every 3 seconds.
const requestedInterval = envNumber(process.env.SIM_INTERVAL_MS, 2600);
export const SIM_INTERVAL_MS = Math.min(3000, Math.max(500, requestedInterval));
export const SIM_INITIAL_DELAY_MS = Math.min(
  SIM_INTERVAL_MS,
  Math.max(150, envNumber(process.env.SIM_INITIAL_DELAY_MS, 700))
);

export const PORT = envNumber(process.env.PORT, 3000);
export const DB_PATH =
  process.env.DB_PATH ||
  process.env.DATABASE_PATH ||
  path.resolve(process.cwd(), 'data', 'krikbuzz.db');

export const REDIS_URL = process.env.REDIS_URL || '';
// Turn this off on extra instances when scaling out so only one simulator bowls.
export const RUN_SIMULATOR = !['false', '0', 'no', 'off'].includes(
  String(process.env.RUN_SIMULATOR ?? '').trim().toLowerCase()
);

export const JWT_SECRET =
  process.env.JWT_SECRET || 'krikbuzz-local-dev-secret-change-me-in-production';
export const JWT_EXPIRES_IN = '7d';

export const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase();
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin@12345';
export const ADMIN_NAME = process.env.ADMIN_NAME || 'Match Admin';

export const DEMO_FAN_EMAIL = (process.env.DEMO_FAN_EMAIL || 'fan@krikbuzz.live').toLowerCase();
export const DEMO_FAN_PASSWORD = process.env.DEMO_FAN_PASSWORD || 'Fan@12345';
export const DEMO_FAN_NAME = process.env.DEMO_FAN_NAME || 'Krikbuzz Fan';

export const LLM_PROVIDER = (process.env.LLM_PROVIDER || '').toLowerCase();
export const LLM_MODELS = {
  gemini: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  byteplus: process.env.ARK_MODEL || 'seed-2-0-lite-260228',
  openrouter: process.env.OPENROUTER_MODEL || 'google/gemini-2.5-flash',
  groq: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile'
};
