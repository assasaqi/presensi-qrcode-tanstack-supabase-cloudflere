#!/usr/bin/env node
/**
 * Membuat database PostgreSQL lokal (Laragon) `presensiqr`, menerapkan
 * `database/schema.sql`, lalu mengisi data awal (idempotent).
 *
 * Pemakaian:
 *   npm run db:local
 *
 * Env opsional (default untuk Laragon):
 *   PGHOST=127.0.0.1  PGPORT=5432  PGUSER=postgres  PGPASSWORD=root
 *   PGDATABASE=presensiqr  PSQL_BIN=C:/laragon/bin/postgresql/pgsql/bin/psql.exe
 *
 * Akun Super Admin awal (opsional; bila kosong dibuat acak & ditampilkan sekali):
 *   ADMIN_USERNAME=admin  ADMIN_PASSWORD=...  ADMIN_PIN=...
 */
import { spawnSync } from 'node:child_process';
import { pbkdf2Sync, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCHEMA = resolve(HERE, 'schema.sql');

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const DB = {
  host: process.env.PGHOST || '127.0.0.1',
  port: process.env.PGPORT || '5432',
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD ?? (LOOPBACK_HOSTS.has(process.env.PGHOST || '127.0.0.1') ? 'root' : ''),
  database: process.env.PGDATABASE || 'presensiqr',
};

if (!/^[A-Za-z0-9_]+$/.test(DB.database)) {
  console.error(`Nama database tidak valid: ${DB.database}`);
  process.exit(1);
}
if (!LOOPBACK_HOSTS.has(DB.host) && !process.env.PGPASSWORD) {
  console.error('PGPASSWORD wajib diisi untuk database non-lokal (PGHOST bukan loopback).');
  process.exit(1);
}

function randomPassword(length = 16) {
  let out = '';
  while (out.length < length) out += randomBytes(16).toString('base64url');
  return out.slice(0, length);
}

function randomPin(length = 6) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String(randomInt(0, 10));
  return out;
}

function buildAdminAccount() {
  return {
    username: (process.env.ADMIN_USERNAME || 'admin').trim(),
    password: process.env.ADMIN_PASSWORD || randomPassword(16),
    kioskPin: process.env.ADMIN_PIN || randomPin(6),
    name: 'Super Admin',
  };
}

// Kredensial default versi lama (sebelumnya hardcoded) hanya dipakai untuk mendeteksi
// akun lama yang belum pernah mengganti kata sandi/PIN, lalu memaksanya ganti saat masuk.
const LEGACY_DEFAULT_PASSWORDS = ['GantiPasswordSegera!123'];
const LEGACY_DEFAULT_PINS = ['482910'];

function verifyLegacyHash(secret, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1000 || iterations > 1_000_000) return false;
  try {
    const salt = Buffer.from(parts[2], 'base64');
    const expected = Buffer.from(parts[3], 'base64');
    if (expected.length === 0) return false;
    const actual = pbkdf2Sync(secret, salt, iterations, expected.length, 'sha256');
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

const PBKDF2_ITERATIONS = 50_000;

const DEFAULT_RULES = [
  { target_type: 'student', day_of_week: null, check_in_time: '07:00', late_tolerance_minutes: 15, check_in_cutoff_time: '10:30', check_out_start_time: '13:30' },
  { target_type: 'student', day_of_week: 5, check_in_time: '07:00', late_tolerance_minutes: 15, check_in_cutoff_time: '09:30', check_out_start_time: '11:30' },
  { target_type: 'teacher', day_of_week: null, check_in_time: '06:45', late_tolerance_minutes: 15, check_in_cutoff_time: '11:00', check_out_start_time: '14:00' },
  { target_type: 'teacher', day_of_week: 5, check_in_time: '06:45', late_tolerance_minutes: 15, check_in_cutoff_time: '10:00', check_out_start_time: '12:00' },
];

function findPsql() {
  const candidates = [
    process.env.PSQL_BIN,
    'C:/laragon/bin/postgresql/pgsql/bin/psql.exe',
    'C:\\laragon\\bin\\postgresql\\pgsql\\bin\\psql.exe',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return 'psql';
}

const PSQL = findPsql();

function psql(database, args, input) {
  const res = spawnSync(
    PSQL,
    ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', DB.host, '-p', DB.port, '-U', DB.user, '-d', database, ...args],
    {
      env: { ...process.env, PGPASSWORD: DB.password },
      input,
      encoding: 'utf8',
    },
  );
  if (res.error) throw new Error(`Gagal menjalankan psql (${PSQL}): ${res.error.message}`);
  if (res.status !== 0) throw new Error(`psql gagal (exit ${res.status}):\n${(res.stderr || res.stdout || '').trim()}`);
  return res.stdout || '';
}

function queryScalar(database, sql) {
  return psql(database, ['-tA', '-c', sql]).trim();
}

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function hashSecret(secret) {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(secret, salt, PBKDF2_ITERATIONS, 32, 'sha256');
  return `pbkdf2$${PBKDF2_ITERATIONS}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

function currentAcademicYear(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jakarta', year: 'numeric', month: 'numeric' })
    .formatToParts(now)
    .reduce((acc, part) => ({ ...acc, [part.type]: part.value }), {});
  const year = Number(parts.year);
  const month = Number(parts.month);
  if (month >= 7) {
    return {
      name: `${year}/${year + 1}`,
      semester: 'ganjil',
      start_date: `${year}-07-01`,
      end_date: `${year}-12-31`,
    };
  }
  return {
    name: `${year - 1}/${year}`,
    semester: 'genap',
    start_date: `${year}-01-01`,
    end_date: `${year}-06-30`,
  };
}

function ensureDatabase() {
  const exists = queryScalar('postgres', `select 1 from pg_database where datname = ${sqlString(DB.database)}`);
  if (exists === '1') {
    console.log(`• Database "${DB.database}" sudah ada.`);
    return;
  }
  psql('postgres', ['-c', `create database "${DB.database}" encoding 'UTF8'`]);
  console.log(`✓ Database "${DB.database}" dibuat.`);
}

function applySchema() {
  psql(DB.database, ['-f', SCHEMA]);
  console.log('✓ Skema database diterapkan (database/schema.sql).');
}

function seedSql(admin) {
  const year = currentAcademicYear();
  const statements = [];

  statements.push(`
insert into public.school_settings
  (name, npsn, address, principal_name, principal_nip, timezone, operational_days, scan_cooldown_minutes)
select 'Sekolah PresensiQR', '', '', '', null, 'Asia/Jakarta', '[1,2,3,4,5]'::jsonb, 5
where not exists (select 1 from public.school_settings);`);

  statements.push(`
insert into public.academic_years (name, semester, start_date, end_date, is_active)
select ${sqlString(year.name)}, ${sqlString(year.semester)}, ${sqlString(year.start_date)}::date, ${sqlString(year.end_date)}::date, true
where not exists (select 1 from public.academic_years where is_active);`);

  for (const rule of DEFAULT_RULES) {
    const dayValue = rule.day_of_week === null ? 'null' : String(rule.day_of_week);
    const dayCond = rule.day_of_week === null ? 'day_of_week is null' : `day_of_week = ${rule.day_of_week}`;
    statements.push(`
insert into public.attendance_rules
  (target_type, day_of_week, check_in_time, late_tolerance_minutes, check_in_cutoff_time, check_out_start_time)
select ${sqlString(rule.target_type)}, ${dayValue}, ${sqlString(rule.check_in_time)}, ${rule.late_tolerance_minutes},
       ${sqlString(rule.check_in_cutoff_time)}, ${sqlString(rule.check_out_start_time)}
where not exists (
  select 1 from public.attendance_rules
  where target_type = ${sqlString(rule.target_type)} and ${dayCond}
);`);
  }

  if (admin) {
    const passwordHash = hashSecret(admin.password);
    const pinHash = hashSecret(admin.kioskPin);
    statements.push(`
insert into public.users (name, username, password_hash, role, teacher_id, kiosk_pin_hash, is_active, must_change_password)
select ${sqlString(admin.name)}, ${sqlString(admin.username)}, ${sqlString(passwordHash)},
       'admin', null, ${sqlString(pinHash)}, true, true
where not exists (select 1 from public.users where role = 'admin')
  and not exists (select 1 from public.users where username = ${sqlString(admin.username)});`);
  }

  return statements.join('\n');
}

function flagCompromisedLegacyAdmins() {
  const raw = queryScalar(
    DB.database,
    `select coalesce(json_agg(json_build_object(
       'id', id, 'username', username, 'password_hash', password_hash, 'kiosk_pin_hash', kiosk_pin_hash
     )), '[]'::json)
     from public.users
     where role = 'admin' and must_change_password = false`,
  );
  let admins = [];
  try {
    admins = JSON.parse(raw || '[]');
  } catch {
    admins = [];
  }
  const flagged = [];
  for (const admin of admins) {
    const weakPassword = LEGACY_DEFAULT_PASSWORDS.some((pw) => verifyLegacyHash(pw, admin.password_hash));
    const weakPin = LEGACY_DEFAULT_PINS.some((pin) => verifyLegacyHash(pin, admin.kiosk_pin_hash));
    if (!weakPassword && !weakPin) continue;
    psql(DB.database, [], `update public.users set must_change_password = true where id = ${Number(admin.id)};`);
    flagged.push(admin.username);
  }
  if (flagged.length > 0) {
    console.log(`⚠ Akun admin masih memakai kredensial default lama, wajib ganti kata sandi saat masuk: ${flagged.join(', ')}`);
  }
}

function seed() {
  const hadAdmin = queryScalar(DB.database, "select count(*) from public.users where role = 'admin'") !== '0';
  const admin = hadAdmin ? null : buildAdminAccount();
  psql(DB.database, [], seedSql(admin));
  console.log('✓ Data awal diterapkan (idempotent).');

  const summary = queryScalar(
    DB.database,
    `select json_build_object(
       'settings', (select count(*) from public.school_settings),
       'academic_years', (select count(*) from public.academic_years),
       'rules', (select count(*) from public.attendance_rules),
       'users', (select count(*) from public.users)
     )`,
  );
  console.log('  Ringkasan:', summary);
  if (!hadAdmin && admin) {
    console.log('  Akun Super Admin awal dibuat (kredensial hanya ditampilkan sekali):');
    console.log(`    Username : ${admin.username}`);
    console.log(`    Password : ${admin.password}`);
    console.log(`    PIN Kiosk: ${admin.kioskPin}`);
    console.log('  → Wajib mengganti kata sandi saat pertama kali masuk.');
    console.log('  → Bisa ditentukan sendiri lewat env ADMIN_USERNAME / ADMIN_PASSWORD / ADMIN_PIN.');
  }
  flagCompromisedLegacyAdmins();
}

try {
  console.log(`Target: postgresql://${DB.user}@${DB.host}:${DB.port}/${DB.database} (${PSQL})`);
  ensureDatabase();
  applySchema();
  seed();
  console.log('Selesai.');
} catch (err) {
  console.error('Setup gagal:', err?.message ?? err);
  process.exit(1);
}
