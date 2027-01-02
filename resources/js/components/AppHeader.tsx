import {
  BookOpen,
  Buildings,
  CalendarBlank,
  CalendarCheck,
  CalendarDots,
  ChartBar,
  ChalkboardTeacher,
  ClockCounterClockwise,
  FileText,
  GearSix,
  IdentificationCard,
  List,
  LockKey,
  QrCode,
  SignOut,
  Student,
  UsersThree,
  X,
} from '@phosphor-icons/react';
import { Fragment, useEffect, useState } from 'react';
import brandLogoHorizontal from '../../images/logo-presensiqr-horizontal.webp';
import { Link, useAppNavigation, usePage } from '../lib/navigation';
import { SharedPageProps } from '../types/attendance';

interface SubNavItem {
  id: string;
  href: string;
  label: string;
  icon: React.ReactNode;
  isActive: (currentPath: string, activeTarget: string) => boolean;
}

interface NavItem {
  id: string;
  href: string;
  matchPrefix: string[];
  label: string;
  icon: React.ReactNode;
  visible: boolean;
  section: string;
  children?: SubNavItem[];
}

function useNavModel() {
  const { props, url } = usePage<SharedPageProps & { filters?: { target?: string } }>();
  const currentUser = props.auth.user;

  if (!currentUser) {
    return { navItems: [] as NavItem[], roleLabel: '', initials: '', currentPath: url, activeTarget: 'student' };
  }

  const queryString = url.includes('?') ? url.split('?')[1] : '';
  const queryParams = new URLSearchParams(queryString);
  const urlTarget = queryParams.get('target');
  const activeTarget = urlTarget ?? props.filters?.target ?? 'student';
  const isAgendaQuery = queryParams.get('agenda') === '1';

  const isAdmin = currentUser.role === 'admin';
  const isPiket = currentUser.role === 'piket';
  const isKepalaMadrasah = currentUser.role === 'kepala_madrasah';
  const isManager = isAdmin || isPiket;
  const isWakaKurikulum = Boolean(currentUser.isWakaKurikulum) && !isAdmin;
  const isStudentPicket = !isManager && Boolean(currentUser.isStudentPicketToday);

  const reportSubItems: SubNavItem[] =
    isManager || isKepalaMadrasah
      ? [
          {
            id: 'reports-teacher',
            href: '/reports/daily?target=teacher',
            label: 'Riwayat Guru',
            icon: <ChalkboardTeacher size={18} className="icon-blue" aria-hidden="true" />,
            isActive: (path, target) =>
              path.startsWith('/reports') &&
              path !== '/reports/logs' &&
              path !== '/reports/monthly' &&
              target === 'teacher',
          },
          {
            id: 'reports-student',
            href: '/reports/daily?target=student',
            label: 'Riwayat Siswa',
            icon: <Student size={18} className="icon-green" aria-hidden="true" />,
            isActive: (path, target) =>
              path.startsWith('/reports') &&
              path !== '/reports/logs' &&
              path !== '/reports/monthly' &&
              target !== 'teacher',
          },
          ...(isAdmin
            ? [
                {
                  id: 'reports-monthly',
                  href: '/reports/monthly',
                  label: 'Rekap Bulanan',
                  icon: <CalendarDots size={18} className="icon-orange" aria-hidden="true" />,
                  isActive: (path: string) => path === '/reports/monthly',
                },
              ]
            : []),
          ...(isAdmin || isKepalaMadrasah
            ? [
                {
                  id: 'reports-logs',
                  href: '/reports/logs',
                  label: 'Audit Log',
                  icon: <ClockCounterClockwise size={18} className="icon-purple" aria-hidden="true" />,
                  isActive: (path: string) => path === '/reports/logs',
                },
              ]
            : []),
        ]
      : currentUser.role === 'wali_kelas'
        ? [
            {
              id: 'reports-daily-wali',
              href: '/reports/daily',
              label: 'Riwayat Harian',
              icon: <FileText size={18} className="icon-blue" aria-hidden="true" />,
              isActive: (path) => path === '/reports/daily' || path === '/reports',
            },
            {
              id: 'reports-monthly-wali',
              href: '/reports/monthly',
              label: 'Rekap Bulanan',
              icon: <CalendarDots size={18} className="icon-orange" aria-hidden="true" />,
              isActive: (path) => path === '/reports/monthly',
            },
          ]
        : isStudentPicket
          ? [
              {
                id: 'reports-student-picket',
                href: '/reports/daily?target=student',
                label: 'Riwayat Siswa',
                icon: <Student size={18} className="icon-green" aria-hidden="true" />,
                isActive: (path) => path.startsWith('/reports'),
              },
            ]
          : [];

  const scheduleSubItem: SubNavItem = {
    id: 'master-schedules',
    href: '/teaching-schedules',
    label: 'Jadwal Mengajar',
    icon: <CalendarCheck size={18} className="icon-pink" aria-hidden="true" />,
    isActive: (path) => path.startsWith('/teaching-schedules'),
  };

  const picketSubItem: SubNavItem = {
    id: 'master-pickets',
    href: '/picket-schedules',
    label: 'Jadwal Piket',
    icon: <CalendarDots size={18} className="icon-teal" aria-hidden="true" />,
    isActive: (path) => path.startsWith('/picket-schedules'),
  };

  const teachersSubItem: SubNavItem = {
    id: 'master-teachers',
    href: '/teachers',
    label: 'Data Guru',
    icon: <ChalkboardTeacher size={18} className="icon-teal" aria-hidden="true" />,
    isActive: (path) => path.startsWith('/teachers'),
  };

  const masterSubItems: SubNavItem[] = isAdmin
    ? [
        {
          id: 'master-students',
          href: '/students',
          label: 'Data Siswa',
          icon: <Student size={18} className="icon-cyan" aria-hidden="true" />,
          isActive: (path) => path.startsWith('/students'),
        },
        teachersSubItem,
        {
          id: 'master-classes',
          href: '/classes',
          label: 'Data Kelas',
          icon: <Buildings size={18} className="icon-amber" aria-hidden="true" />,
          isActive: (path) => path.startsWith('/classes'),
        },
        {
          id: 'master-subjects',
          href: '/subjects',
          label: 'Data Mapel',
          icon: <BookOpen size={18} className="icon-indigo" aria-hidden="true" />,
          isActive: (path) => path.startsWith('/subjects'),
        },
      ]
    : isWakaKurikulum
      ? [teachersSubItem]
      : [];

  const scheduleSubItems: SubNavItem[] = isAdmin || isWakaKurikulum
    ? [scheduleSubItem, picketSubItem]
    : isPiket || isKepalaMadrasah
      ? [picketSubItem]
      : [];

  const calendarSubItems: SubNavItem[] = [
    {
      id: 'calendar-grid',
      href: '/calendar',
      label: 'Kalender',
      icon: <CalendarBlank size={18} className="icon-teal" aria-hidden="true" />,
      isActive: (path) => path === '/calendar' && !isAgendaQuery,
    },
    {
      id: 'calendar-agenda',
      href: '/calendar?agenda=1',
      label: 'Agenda',
      icon: <CalendarDots size={18} className="icon-orange" aria-hidden="true" />,
      isActive: (path) => path.startsWith('/holidays') || (path === '/calendar' && isAgendaQuery),
    },
  ];

  const allNavItems: NavItem[] = [
    {
      id: 'dashboard',
      href: '/dashboard',
      matchPrefix: ['/dashboard'],
      label: 'Dashboard',
      icon: <ChartBar size={18} className="icon-blue" aria-hidden="true" />,
      visible: currentUser.role !== 'guru' && !isKepalaMadrasah,
      section: 'Menu Utama',
    },
    {
      id: 'guru',
      href: '/guru',
      matchPrefix: ['/guru'],
      label: 'Presensi Saya',
      icon: <ChalkboardTeacher size={18} className="icon-teal" aria-hidden="true" />,
      visible: currentUser.role === 'guru',
      section: 'Menu Utama',
    },
    {
      id: 'my-card',
      href: '/kartu-qr-saya',
      matchPrefix: ['/kartu-qr-saya'],
      label: 'Kartu QR Saya',
      icon: <IdentificationCard size={18} className="icon-pink" aria-hidden="true" />,
      visible:
        Boolean(currentUser.teacherId) &&
        (currentUser.role === 'guru' || currentUser.role === 'wali_kelas'),
      section: currentUser.role === 'wali_kelas' ? 'Perwalian' : 'Menu Utama',
    },
    {
      id: 'kiosk',
      href: '/kiosk',
      matchPrefix: ['/kiosk'],
      label: 'Pemindai QR',
      icon: <QrCode size={18} className="icon-violet" aria-hidden="true" />,
      visible: isManager || isStudentPicket,
      section: currentUser.role === 'wali_kelas' ? 'Perwalian' : 'Menu Utama',
    },
    {
      id: 'reports',
      href: isStudentPicket && !isManager && !isKepalaMadrasah ? '/reports/daily?target=student' : '/reports/daily',
      matchPrefix: ['/reports'],
      label: currentUser.role === 'wali_kelas' ? 'Riwayat & RDM' : 'Riwayat',
      icon: <FileText size={18} className="icon-green" aria-hidden="true" />,
      visible: isManager || isKepalaMadrasah || currentUser.role === 'wali_kelas' || isStudentPicket,
      section:
        currentUser.role === 'wali_kelas'
          ? 'Perwalian'
          : isManager || isKepalaMadrasah
            ? 'Laporan'
            : 'Menu Utama',
      children: reportSubItems,
    },
    {
      id: 'wali-cards',
      href: '/cards',
      matchPrefix: ['/cards'],
      label: 'Kartu QR Siswa',
      icon: <IdentificationCard size={18} className="icon-pink" aria-hidden="true" />,
      visible: currentUser.role === 'wali_kelas',
      section: 'Perwalian',
    },
    {
      id: 'master',
      href: isAdmin ? '/students' : '/teachers',
      matchPrefix: isAdmin ? ['/students', '/teachers', '/classes', '/subjects'] : ['/teachers'],
      label: 'Data Master',
      icon: <UsersThree size={18} className="icon-amber" aria-hidden="true" />,
      visible: isAdmin || isWakaKurikulum,
      section: 'Data Master',
      children: masterSubItems,
    },
    {
      id: 'cards',
      href: '/cards',
      matchPrefix: ['/cards'],
      label: 'Kartu QR',
      icon: <IdentificationCard size={18} className="icon-pink" aria-hidden="true" />,
      visible: isAdmin,
      section: 'Data Master',
    },
    {
      id: 'schedules',
      href: isAdmin || isWakaKurikulum ? '/teaching-schedules' : '/teaching-schedules/recap',
      matchPrefix: ['/teaching-schedules', '/picket-schedules'],
      label: 'Jadwal & Piket',
      icon: <CalendarCheck size={18} className="icon-pink" aria-hidden="true" />,
      visible: isManager || isWakaKurikulum || isKepalaMadrasah,
      section: 'Jadwal & Agenda',
      children: scheduleSubItems,
    },
    {
      id: 'calendar',
      href: '/calendar',
      matchPrefix: ['/calendar', '/holidays'],
      label: 'Kalender',
      icon: <CalendarBlank size={18} className="icon-teal" aria-hidden="true" />,
      visible:
        isAdmin ||
        isKepalaMadrasah ||
        currentUser.role === 'guru' ||
        currentUser.role === 'wali_kelas' ||
        isWakaKurikulum,
      section:
        isAdmin || isKepalaMadrasah || isWakaKurikulum
          ? 'Jadwal & Agenda'
          : currentUser.role === 'wali_kelas'
            ? 'Perwalian'
            : 'Menu Utama',
      children: calendarSubItems,
    },
    {
      id: 'settings',
      href: '/settings/school',
      matchPrefix: ['/settings', '/attendance-rules', '/academic-years'],
      label: 'Pengaturan',
      icon: <GearSix size={18} className="icon-indigo" aria-hidden="true" />,
      visible: currentUser.role === 'admin',
      section: 'Sistem',
    },
  ];

  const roleLabel =
    currentUser.role === 'admin'
      ? 'Super Admin'
      : currentUser.role === 'piket'
        ? 'Petugas Piket'
        : currentUser.role === 'kepala_madrasah'
          ? 'Kepala Madrasah'
          : currentUser.role === 'guru'
            ? 'Guru'
            : 'Wali Kelas';

  const initials = currentUser.name
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  return {
    navItems: allNavItems.filter((item) => item.visible),
    roleLabel,
    initials,
    currentPath: url.split('?')[0],
    activeTarget,
  };
}

interface FlatNavLink {
  id: string;
  href: string;
  label: string;
  icon: React.ReactNode;
  section: string;
  isActive: boolean;
}

function NavMenuList({
  navItems,
  currentPath,
  activeTarget,
  listClassName,
  onNavigate,
}: {
  navItems: NavItem[];
  currentPath: string;
  activeTarget: string;
  listClassName: string;
  onNavigate?: () => void;
}) {
  const entries: FlatNavLink[] = [];
  for (const item of navItems) {
    if (item.children && item.children.length > 0) {
      for (const sub of item.children) {
        entries.push({
          id: sub.id,
          href: sub.href,
          label: sub.label,
          icon: sub.icon,
          section: item.section,
          isActive: sub.isActive(currentPath, activeTarget),
        });
      }
    } else {
      entries.push({
        id: item.id,
        href: item.href,
        label: item.label,
        icon: item.icon,
        section: item.section,
        isActive: item.matchPrefix.some((prefix) => currentPath.startsWith(prefix)),
      });
    }
  }

  return (
    <ul className={listClassName}>
      {entries.map((entry, index) => (
        <Fragment key={entry.id}>
          {entry.section !== entries[index - 1]?.section ? (
            <li className="nav-section-label" aria-hidden="true">
              {entry.section}
            </li>
          ) : null}
          <li>
            <Link
              href={entry.href}
              className="nav-link"
              aria-current={entry.isActive ? 'page' : undefined}
              onClick={onNavigate}
            >
              {entry.icon}
              <span>{entry.label}</span>
            </Link>
          </li>
        </Fragment>
      ))}
    </ul>
  );
}

export function AppSidebar() {
  const { props } = usePage<SharedPageProps>();
  const currentUser = props.auth.user;
  const { navItems, currentPath, activeTarget } = useNavModel();

  if (!currentUser) return null;

  return (
    <aside className="app-sidebar no-print" aria-label="Sidebar Navigasi">
      <Link
        href={
          currentUser.role === 'guru'
            ? '/guru'
            : currentUser.role === 'kepala_madrasah'
              ? '/reports/daily'
              : '/dashboard'
        }
        className="sidebar-brand"
      >
        <img
          src={brandLogoHorizontal}
          alt="PresensiQR"
          className="sidebar-brand-logo"
          width={900}
          height={300}
        />
      </Link>

      <nav className="sidebar-nav" aria-label="Navigasi Utama">
        <NavMenuList
          navItems={navItems}
          currentPath={currentPath}
          activeTarget={activeTarget}
          listClassName="sidebar-nav-list"
        />
      </nav>
    </aside>
  );
}

export function AppMobileNav() {
  const { props } = usePage<SharedPageProps>();
  const currentUser = props.auth.user;
  const { navItems, currentPath, activeTarget } = useNavModel();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const pop = document.getElementById('mobile-nav-popover');
    if (!pop) return;
    const handleToggle = (event: Event) => {
      const state = (event as Event & { newState?: string }).newState;
      setMenuOpen(state === 'open');
    };
    pop.addEventListener('toggle', handleToggle);
    return () => pop.removeEventListener('toggle', handleToggle);
  }, [currentUser]);

  if (!currentUser) return null;

  const items = [
    {
      id: 'dashboard',
      href: '/dashboard',
      label: 'Dashboard',
      icon: <ChartBar size={22} className="icon-blue" aria-hidden="true" />,
      visible: currentUser.role !== 'guru' && currentUser.role !== 'kepala_madrasah',
      isActive: () => currentPath === '/dashboard' || currentPath.startsWith('/dashboard/'),
    },
    {
      id: 'reports-kepala',
      href: '/reports/daily?target=teacher',
      label: 'Riwayat',
      icon: <FileText size={22} className="icon-green" aria-hidden="true" />,
      visible: currentUser.role === 'kepala_madrasah',
      isActive: () => currentPath.startsWith('/reports'),
    },
    {
      id: 'guru',
      href: '/guru',
      label: 'Presensi Saya',
      icon: <ChalkboardTeacher size={22} className="icon-teal" aria-hidden="true" />,
      visible: currentUser.role === 'guru',
      isActive: () => currentPath.startsWith('/guru'),
    },
    {
      id: 'kiosk',
      href: '/kiosk',
      label: 'Pemindai QR',
      icon: <QrCode size={22} className="icon-violet" aria-hidden="true" />,
      visible:
        currentUser.role === 'admin' ||
        currentUser.role === 'piket' ||
        Boolean(currentUser.isStudentPicketToday),
      isActive: () => currentPath.startsWith('/kiosk'),
    },
  ].filter((item) => item.visible);

  return (
    <>
      <nav className="mobile-bottom-nav no-print" aria-label="Menu Utama Seluler">
        {items.map((item) => {
          const active = item.isActive();
          return (
            <Link
              key={item.id}
              href={item.href}
              className="mobile-bottom-nav-item"
              aria-label={item.label}
              title={item.label}
              aria-current={active ? 'page' : undefined}
            >
              {item.icon}
              <span className="mobile-bottom-nav-label">{item.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          className="mobile-bottom-nav-item mobile-bottom-nav-menu"
          aria-controls="mobile-nav-popover"
          aria-expanded={menuOpen}
          aria-label="Menu"
          title="Menu"
          {...({ popoverTarget: 'mobile-nav-popover', popoverTargetAction: 'toggle' } as Record<string, string>)}
        >
          <List size={22} className="icon-teal" aria-hidden="true" />
          <span className="mobile-bottom-nav-label">Menu</span>
        </button>
      </nav>

      <nav
        id="mobile-nav-popover"
        className="mobile-menu-popover"
        aria-label="Menu Navigasi Seluler"
        {...({ popover: 'auto' } as Record<string, string>)}
      >
        <div className="mobile-menu-head">
          <span className="mobile-menu-heading">Menu</span>
          <button
            type="button"
            className="mobile-menu-close"
            aria-label="Tutup menu"
            title="Tutup menu"
            {...({ popoverTarget: 'mobile-nav-popover', popoverTargetAction: 'hide' } as Record<string, string>)}
          >
            <X size={17} weight="bold" aria-hidden="true" />
          </button>
        </div>

        <NavMenuList
          navItems={navItems}
          currentPath={currentPath}
          activeTarget={activeTarget}
          listClassName="mobile-menu-list"
          onNavigate={() => {
            const pop = document.getElementById('mobile-nav-popover') as HTMLElement & {
              hidePopover?: () => void;
            };
            pop?.hidePopover?.();
          }}
        />
      </nav>
    </>
  );
}

function AccountAvatar({
  photoUrl,
  logoUrl,
  initials,
  alt,
  className = '',
}: {
  photoUrl?: string | null;
  logoUrl?: string | null;
  initials: string;
  alt: string;
  className?: string;
}) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setPhotoFailed(false);
  }, [photoUrl]);

  useEffect(() => {
    setLogoFailed(false);
  }, [logoUrl]);

  const activePhoto = photoUrl && !photoFailed ? photoUrl : null;
  const activeLogo = !activePhoto && logoUrl && !logoFailed ? logoUrl : null;
  const kindClass = activePhoto ? ' is-photo' : activeLogo ? ' is-logo' : '';

  return (
    <span className={`account-trigger-avatar${kindClass}${className ? ` ${className}` : ''}`}>
      {activePhoto ? (
        <img
          src={activePhoto}
          alt={alt}
          onError={() => setPhotoFailed(true)}
        />
      ) : activeLogo ? (
        <img
          src={activeLogo}
          alt="Logo lembaga"
          onError={() => setLogoFailed(true)}
        />
      ) : (
        initials
      )}
    </span>
  );
}

export function AppTopbar({
  kioskLocked = false,
  onRequestUnlock,
  topbarSlotRef,
  topbarCenterSlotRef,
}: {
  kioskLocked?: boolean;
  onRequestUnlock?: () => void;
  topbarSlotRef?: (element: HTMLDivElement | null) => void;
  topbarCenterSlotRef?: (element: HTMLDivElement | null) => void;
}) {
  const { props, url } = usePage<SharedPageProps>();
  const { mutate, flushAll } = useAppNavigation();
  const currentUser = props.auth.user;
  const { roleLabel, initials } = useNavModel();

  if (!currentUser) return null;

  const isKioskPage = url.split('?')[0].startsWith('/kiosk');
  const teacherPhotoUrl = currentUser.photoUrl ?? null;
  const schoolLogoUrl = props.schoolSetting?.logoUrl ?? null;

  return (
    <header className="topbar no-print">
      <div className="topbar-inner">
        <div className="topbar-left">
          {!kioskLocked ? (
            !isKioskPage && (
              <div className="mobile-brand-trigger">
                <img
                  src={brandLogoHorizontal}
                  alt="PresensiQR"
                  className="mobile-brand-logo"
                  width={900}
                  height={300}
                />
              </div>
            )
          ) : (
            <div className="status-tag" data-tone="warn">
              <LockKey size={15} weight="bold" aria-hidden="true" />
              <span>Mode Pemindai QR Terkunci</span>
            </div>
          )}
        </div>

        <div className="topbar-center-slot" ref={topbarCenterSlotRef} />

        <div className="topbar-actions">
          <div className="topbar-kiosk-slot" ref={topbarSlotRef} />
          {kioskLocked ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={onRequestUnlock}>
              <LockKey size={18} aria-hidden="true" />
              <span>Buka Kunci</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                className="account-trigger"
                aria-controls="account-menu-popover"
                aria-label={`Menu akun ${currentUser.name} (${roleLabel})`}
                title={`${currentUser.name} • ${roleLabel}`}
                {...({ popoverTarget: 'account-menu-popover', popoverTargetAction: 'toggle' } as Record<string, string>)}
              >
                <AccountAvatar
                  photoUrl={teacherPhotoUrl}
                  logoUrl={schoolLogoUrl}
                  initials={initials}
                  alt={currentUser.name}
                />
              </button>

              <div
                id="account-menu-popover"
                className="account-popover"
                {...({ popover: 'auto' } as Record<string, string>)}
              >
                <div className="account-popover-header">
                  <AccountAvatar
                    photoUrl={teacherPhotoUrl}
                    logoUrl={schoolLogoUrl}
                    initials={initials}
                    alt={currentUser.name}
                    className="account-popover-avatar"
                  />
                  <div style={{ minInlineSize: 0 }}>
                    <div className="user-chip-name">{currentUser.name}</div>
                    <div className="user-chip-role" style={{ overflowWrap: 'anywhere' }}>
                      {currentUser.username}
                    </div>
                    <div className="user-chip-role">{roleLabel}</div>
                  </div>
                </div>
                <hr className="menu-divider" />
                <div style={{ paddingTop: '0.5rem' }}>
                  <button
                    type="button"
                    className="nav-link"
                    onClick={() => {
                      const pop = document.getElementById('account-menu-popover') as HTMLElement & {
                        hidePopover?: () => void;
                      };
                      pop?.hidePopover?.();
                      flushAll();
                      void mutate('POST', '/api/logout');
                    }}
                  >
                    <SignOut size={18} className="icon-red" aria-hidden="true" />
                    <span>Keluar</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
