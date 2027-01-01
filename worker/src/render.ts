import { homePathForRole, HttpError, type Ctx, type PageExtras } from './context';
import { renderCalendar } from './pages/calendar';
import { renderDashboard } from './pages/dashboard';
import { renderGuru, renderGuruCard } from './pages/guru';
import { renderKiosk } from './pages/kiosk';
import { renderMaster, renderSettings, renderSubjects, type MasterTab, type SettingsTab } from './pages/master';
import { renderPicketSchedules } from './pages/picket';
import { renderMonthly, renderReport } from './pages/reports';
import { renderTeachingScheduleRecap, renderTeachingSchedules } from './pages/schedules';
import { baseProps } from './pages/shared';
import type { PageResult } from './types';

function withExtras(page: PageResult, extras: PageExtras, url: string): PageResult {
  const flash = extras.flash ?? {};
  page.props.flash = {
    success: flash.success ?? null,
    warning: flash.warning ?? null,
    error: flash.error ?? null,
  };
  page.props.errors = extras.errors ?? {};
  page.url = url;
  return page;
}

/**
 * Resolusi path → halaman & props, selaras dengan routes/web.php v1.3.5.
 * Dipakai oleh endpoint `/api/pages/*` (TanStack Router) dan fallback Inertia legacy.
 */
export async function resolvePageForPath(
  ctx: Ctx,
  target: string,
  opts: { strictAuth?: boolean } = {},
): Promise<PageResult> {
  let parsed: URL;
  try {
    parsed = new URL(target, 'http://local');
  } catch {
    parsed = new URL('/', 'http://local');
  }
  const path = parsed.pathname.replace(/\/+$/, '') || '/';
  const search = parsed.search;
  const user = ctx.user;

  if (!user) {
    if (opts.strictAuth) throw new HttpError(401, 'Silakan masuk terlebih dahulu.');
    const props = await baseProps(ctx);
    return { component: 'LoginPage', props, url: '/login' };
  }

  if (user.must_change_password) {
    if (path !== '/ganti-password') return resolvePageForPath(ctx, '/ganti-password', opts);
    return { component: 'ChangePasswordPage', props: await baseProps(ctx), url: '/ganti-password' };
  }

  const home = homePathForRole(user.role);
  if (path === '/' || path === '/login') {
    return resolvePageForPath(ctx, home, opts);
  }

  const rctx: Ctx = { ...ctx, url: new URL(path + search, 'http://local') };
  const url = path + search;
  const isAdmin = user.role === 'admin';
  const isPiket = user.role === 'piket';
  const isWali = user.role === 'wali_kelas';
  const isGuru = user.role === 'guru';
  const isKepmad = user.role === 'kepala_madrasah';
  const isWaka = user.isWakaKurikulum;
  const isStudentPicket = user.isStudentPicketToday;

  const deny = (): never => {
    throw new HttpError(403, 'Akses ditolak untuk peran Anda.');
  };

  switch (path) {
    case '/dashboard': {
      if (!isAdmin && !isPiket && !isWali) deny();
      return { component: 'DashboardPage', props: await renderDashboard(rctx), url };
    }
    case '/guru': {
      if (!isGuru) deny();
      return { component: 'GuruPage', props: await renderGuru(rctx, 'daily'), url };
    }
    case '/guru/schedule': {
      if (!isGuru) deny();
      return { component: 'GuruPage', props: await renderGuru(rctx, 'schedule'), url };
    }
    case '/kartu-qr-saya': {
      if (!isGuru && !isWali) deny();
      return { component: 'GuruCardPage', props: await renderGuruCard(rctx), url };
    }
    case '/kiosk': {
      if (!isAdmin && !isPiket && !isStudentPicket) deny();
      return { component: 'KioskPage', props: await renderKiosk(rctx), url };
    }
    case '/reports/daily': {
      if (!isAdmin && !isPiket && !isWali && !isKepmad && !isStudentPicket) deny();
      return { component: 'ReportsPage', props: await renderReport(rctx, 'daily'), url };
    }
    case '/reports/logs': {
      if (!isAdmin && !isKepmad) deny();
      return { component: 'ReportsPage', props: await renderReport(rctx, 'logs'), url };
    }
    case '/reports/monthly': {
      if (!isAdmin && !isWali) deny();
      return { component: 'MonthlyReportPage', props: await renderMonthly(rctx), url };
    }
    case '/cards': {
      if (!isAdmin && !isWali) deny();
      return { component: 'MasterDataPage', props: await renderMaster(rctx, 'cards'), url };
    }
    case '/teachers': {
      if (!isAdmin && !isWaka) deny();
      return { component: 'MasterDataPage', props: await renderMaster(rctx, 'teachers'), url };
    }
    case '/students':
    case '/classes': {
      if (!isAdmin) deny();
      const tab = path.slice(1) as MasterTab;
      return { component: 'MasterDataPage', props: await renderMaster(rctx, tab), url };
    }
    case '/subjects': {
      if (!isAdmin) deny();
      return { component: 'SubjectsPage', props: await renderSubjects(rctx), url };
    }
    case '/calendar': {
      if (!isAdmin && !isKepmad && !isGuru && !isWali && !isWaka) deny();
      return { component: 'CalendarPage', props: await renderCalendar(rctx, false), url };
    }
    case '/holidays': {
      if (!isAdmin && !isWaka) deny();
      return { component: 'CalendarPage', props: await renderCalendar(rctx, true), url };
    }
    case '/picket-schedules': {
      if (!isAdmin && !isPiket && !isKepmad && !isWaka) deny();
      return { component: 'PicketSchedulePage', props: await renderPicketSchedules(rctx), url };
    }
    case '/teaching-schedules/recap': {
      if (!isAdmin && !isPiket && !isKepmad && !isWaka) deny();
      return { component: 'TeachingScheduleRecapPage', props: await renderTeachingScheduleRecap(rctx), url };
    }
    case '/teaching-schedules': {
      if (!isAdmin && !isWaka) deny();
      return { component: 'TeachingSchedulePage', props: await renderTeachingSchedules(rctx), url };
    }
    case '/settings/school':
    case '/settings/operational':
    case '/settings/subjects':
    case '/settings/users':
    case '/settings/security':
    case '/settings/notifications':
    case '/academic-years':
    case '/attendance-rules': {
      if (!isAdmin) deny();
      const tab = (
        {
          '/settings/school': 'school',
          '/settings/operational': 'operational',
          '/settings/subjects': 'subjects',
          '/settings/users': 'users',
          '/settings/security': 'security',
          '/settings/notifications': 'notifications',
          '/academic-years': 'academic-years',
          '/attendance-rules': 'rules',
        } as Record<string, SettingsTab>
      )[path];
      return { component: 'SettingsPage', props: await renderSettings(rctx, tab), url };
    }
    default:
      throw new HttpError(404, 'Halaman tidak ditemukan.');
  }
}

export async function renderPath(ctx: Ctx, target: string, extras: PageExtras = {}): Promise<PageResult> {
  const user = ctx.user;
  if (!user) {
    const props = await baseProps(ctx);
    return withExtras({ component: 'LoginPage', props, url: '/login' }, extras, '/login');
  }

  const home = homePathForRole(user.role);
  try {
    const page = await resolvePageForPath(ctx, target, { strictAuth: false });
    return withExtras(page, extras, page.url);
  } catch (err) {
    if (err instanceof HttpError && err.status === 403) {
      const page = await resolvePageForPath(ctx, home, { strictAuth: false });
      return withExtras(
        page,
        { flash: { error: 'Akses ditolak untuk peran Anda.' }, errors: extras.errors },
        page.url,
      );
    }
    if (err instanceof HttpError && err.status === 404) {
      const page = await resolvePageForPath(ctx, home, { strictAuth: false });
      return withExtras(page, extras, page.url);
    }
    throw err;
  }
}
