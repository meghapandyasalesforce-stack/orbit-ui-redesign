'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, logout } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { relative } from '@/lib/format';
import type { Notification } from '@/lib/types';
import { Avatar } from './ui';
import { GlobalSearch } from './global-search';
import { QuickCreate } from './quick-create';
import { ConsoleIcon } from './console/console-icon';
import styles from './app-shell.module.css';

interface NavItem {
  href: string;
  label: string;
  iconPath: string;
  permission?: string;
}

interface NavGroup {
  title: string | null;
  items: NavItem[];
}

/**
 * The sidebar is the product's answer to "what is this tool for?", so it holds
 * project work and nothing else.
 *
 * Messaging is not missing — it is an action rather than a destination. You
 * send from the task that needed it, and the contact book, templates and
 * message history sit in Settings, where the things you configure once belong.
 */

const NAV: NavGroup[] = [
  {
    title: null,
    items: [
      { href: '/dashboard', label: 'Dashboard', iconPath: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z' },
      { href: '/my-work', label: 'My Work', iconPath: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M5 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2 M9 19l2 2 4-4' },
    ],
  },
  {
    title: 'Deliver',
    items: [
      { href: '/projects', label: 'Projects', iconPath: 'M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7z M3 10h18', permission: 'projects.read' },
      { href: '/tasks', label: 'Tasks', iconPath: 'M8 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3 M8 3h8v4H8z M8 14l3 3 5-6', permission: 'tasks.read' },
      { href: '/flight-plan', label: 'Flight Plan', iconPath: 'M3 11h14 M7 7h14 M11 15h10 M3 18h5 M3 21h18', permission: 'tasks.read' },
      { href: '/sprints', label: 'Sprints', iconPath: 'M10 2h4 M12 6a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M12 10v4l3 2 M18 6l2-2', permission: 'sprints.read' },
    ],
  },
  {
    title: 'Understand',
    items: [
      { href: '/reports', label: 'Reports', iconPath: 'M3 3v18h18 M8 16v-4 M13 16V8 M18 16V5', permission: 'reports.read' },
      { href: '/team', label: 'Team', iconPath: 'M15 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M5 20v-1a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v1 M5 5a3 3 0 0 0 0 6 M19 5a3 3 0 0 1 0 6 M3 14a4 4 0 0 0-2 4 M21 14a4 4 0 0 1 2 4', permission: 'team.read' },
    ],
  },
  {
    title: 'Configure',
    items: [
      { href: '/settings', label: 'Settings', iconPath: 'M4 6h5m4 0h7M9 4v4 M4 12h9m4 0h3m-7-2v4 M4 18h2m4 0h10m-14-2v4' },
      { href: '/admin', label: 'Admin', iconPath: 'M12 22s7-3 7-9V5l-7-3-7 3v8c0 6 7 9 7 9z M9 13h6v4H9z M10 13v-2a2 2 0 0 1 4 0v2', permission: 'settings.manage' },
    ],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, hydrated, can } = useAuthStore();
  const [searchOpen, setSearchOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (hydrated && !user) router.replace('/login');
  }, [hydrated, user, router]);

  // Keyboard shortcuts, ignored while the user is typing somewhere.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (sidebar.current?.contains(document.activeElement)) {
          const toggle = sidebarToggle.current;
          (toggle?.getClientRects().length ? toggle : searchButton.current)?.focus();
        }
        setSidebarOpen(false);
        setSidebarHovered(false);
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable === true;
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key === '/') {
        event.preventDefault();
        setSearchOpen(true);
      } else if (event.key.toLowerCase() === 'c' || event.key.toLowerCase() === 'q') {
        event.preventDefault();
        setCreateOpen(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => setSidebarOpen(false), [pathname]);

  useEffect(() => {
    if (sidebarOpen) {
      sidebar.current?.querySelector<HTMLAnchorElement>('a[aria-current="page"], a')?.focus();
    }
  }, [sidebarOpen]);

  if (!hydrated || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <span className="label">Loading Orbit…</span>
      </div>
    );
  }

  return (
    <div className={clsx("flex min-h-screen", styles.shell, pathname === "/dashboard" && styles.dashboardShell)}>
      {sidebarOpen ? (
        <button
          type="button"
          className={styles.backdrop}
          aria-label="Close navigation"
          tabIndex={-1}
          onPointerMove={(event) => {
            if (event.pointerType === 'mouse' && sidebar.current && event.clientX >= sidebar.current.offsetWidth) {
              setSidebarOpen(false);
            }
          }}
          onClick={() => {
            setSidebarOpen(false);
            const toggle = sidebarToggle.current;
            (toggle?.getClientRects().length ? toggle : searchButton.current)?.focus();
          }}
        />
      ) : null}
      <aside
        ref={sidebar}
        id="workspace-sidebar"
        className={clsx(styles.sidebar, sidebarOpen && styles.drawerOpen, sidebarHovered && styles.pointerOver)}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse' && matchMedia('(48rem <= width < 87.5rem) and (pointer: coarse)').matches) {
            setSidebarHovered(true);
          }
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse' && matchMedia('(min-width: 48rem)').matches) {
            setSidebarHovered(false);
            setSidebarOpen(false);
          }
        }}
      >
        <div className={styles.brand}>
          <span
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[16px] font-bold"
            style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
          >
            O
          </span>
          <button
            type="button"
            className={styles.brandToggle}
            aria-label="Toggle navigation"
            aria-controls="workspace-sidebar"
            aria-expanded={sidebarOpen || sidebarHovered}
            onClick={() => setSidebarOpen((open) => !open)}
          >
            O
          </button>
          <div className={clsx('min-w-0', styles.brandText)}>
            <p className="truncate text-[15px] font-bold leading-tight">Orbit</p>
            <p className="truncate text-[10px] text-ink-3">{user.organization.name}</p>
          </div>
          <button
            type="button"
            className={styles.closeDrawer}
            aria-label="Close navigation menu"
            onClick={() => {
              setSidebarOpen(false);
              sidebarToggle.current?.focus();
            }}
          >
            ×
          </button>
        </div>

        <nav aria-label="Workspace" className={styles.navigation}>
          {NAV.map((group) => {
            const items = group.items.filter((item) => !item.permission || can(item.permission));
            if (items.length === 0) return null;
            return (
              <div key={group.title ?? 'root'} className={styles.group}>
                {group.title ? <p className={styles.caption}>{group.title}</p> : null}
                {items.map((item) => {
                  const active =
                    pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={styles.destination}
                      aria-label={item.label}
                      title={item.label}
                      aria-current={active ? 'page' : undefined}
                    >
                      <span className={styles.glyph} aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" focusable="false">
                        <path d={item.iconPath} />
                      </svg>
                    </span>
                      <span className={styles.destinationLabel}>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className={styles.shortcuts}>
          <span>Shortcuts</span>
          <span><kbd>/</kbd> Search</span>
          <span><kbd>C</kbd> Create</span>
        </div>
      </aside>

      <div className={clsx("flex min-w-0 flex-1 flex-col", styles.workspace)}>
        <header className={clsx("sticky top-0 z-30 flex h-16 items-center gap-2 border-b bg-surface px-4 xl:px-8", styles.topbar)}>
          <button
            ref={sidebarToggle}
            type="button"
            className={clsx("btn btn-ghost btn-sm", styles.navigationToggle)}
            onClick={() => setSidebarOpen((open) => !open)}
            aria-label="Toggle navigation"
            aria-controls="workspace-sidebar"
            aria-expanded={sidebarOpen}
          >
            ☰
          </button>

          <button
            ref={searchButton}
            className={clsx("flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border bg-surface-2 px-3 text-[13px] text-ink-3 hover:bg-surface-2 md:max-w-md", styles.searchButton)}
            onClick={() => setSearchOpen(true)}
          >
            {pathname === '/dashboard' ? <ConsoleIcon name="search" /> : <span>⌕</span>}
            <span className="truncate">Search issues, contacts, messages…</span>
            <kbd className="figure ml-auto hidden text-[10px] md:inline">/</kbd>
          </button>

          <div className="ml-auto flex items-center gap-1.5">
            <button className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}>
              + Create
            </button>
            <NotificationBell />
            <ProfileMenu />
          </div>
        </header>

        <main className={clsx(
          "mx-auto w-full min-w-0 flex-1 px-[clamp(12px,2vw,32px)] py-[clamp(12px,1.6vw,24px)]",
          pathname !== "/sprints" && "max-w-[1720px]",
        )}>{children}</main>
      </div>

      {searchOpen ? <GlobalSearch onClose={() => setSearchOpen(false)} /> : null}
      {createOpen ? <QuickCreate onClose={() => setCreateOpen(false)} /> : null}
    </div>
  );
}

function NotificationBell() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const queryClient = useQueryClient();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const { data } = useQuery({
    queryKey: ['notifications', 'unread-count'],
    queryFn: () => api<{ unread: number }>('/notifications/unread-count'),
    refetchInterval: 60_000,
  });
  const { data: list, isPending, isError } = useQuery({
    queryKey: ['notifications', 'list'],
    queryFn: () => api<Notification[]>('/notifications'),
    enabled: open,
    refetchInterval: open ? 60_000 : false,
  });
  const markRead = useMutation({
    mutationFn: () => api('/notifications/read', { method: 'POST', body: {} }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  const unread = data?.unread;

  return (
    <div ref={container} className="relative" onKeyDown={(event) => {
      if (open && event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
      <button
        ref={trigger}
        type="button"
        className="btn btn-ghost btn-sm relative"
        onClick={() => setOpen((value) => !value)}
        aria-label="Notifications"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
      >
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M18 9a6 6 0 0 0-12 0c0 6-2 6.5-2 8h16c0-1.5-2-2-2-8" />
          <path d="M10 20a2 2 0 0 0 4 0" />
        </svg>
        {data && data.unread > 0 ? (
          <span
            className="figure absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold"
            aria-hidden="true"
            style={{ background: 'var(--red)', color: 'white' }}
          >
            {data.unread > 9 ? '9+' : data.unread}
          </span>
        ) : null}
      </button>

      {open ? (
        <section id={panelId} className={styles.notificationPanel} aria-label="Notifications">
          <header className={styles.notificationHeader}>
            <div>
              <h2>Notifications</h2>
              <p aria-live="polite">
                {unread === undefined ? 'Unread count unavailable' : unread > 0 ? `${unread} unread` : 'All caught up'}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => markRead.mutate()}
              disabled={unread === 0 || markRead.isPending}
            >
              {markRead.isPending ? 'Marking…' : 'Mark all read'}
            </button>
          </header>
          {markRead.isError ? (
            <p className={styles.notificationError} role="alert">Could not mark notifications as read. Try again.</p>
          ) : null}
          <div className={styles.notificationScroll} role="region" aria-label="Notification list" tabIndex={0}>
            {isPending || isError || !list?.length ? (
              <p className={styles.notificationEmpty}>
                {isPending ? 'Loading notifications…' : isError ? 'Could not load notifications.' : 'No notifications yet.'}
              </p>
            ) : (
              <ul>
                {list.map((item) => (
                  <li key={item.id} className={styles.notificationRow} data-unread={!item.readAt}>
                    <p className={styles.notificationTitle}>{item.title}</p>
                    {item.body ? <p className={styles.notificationBody}>{item.body}</p> : null}
                    <p className={styles.notificationMeta}>
                      <time dateTime={item.createdAt}>{relative(item.createdAt)}</time>
                      {!item.readAt ? <span>Unread</span> : null}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function ProfileMenu() {
  const router = useRouter();
  const { user } = useAuthStore();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  if (!user) return null;

  return (
    <div ref={container} className="relative" onKeyDown={(event) => {
      if (open && event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
      <button
        ref={trigger}
        type="button"
        className={styles.profileTrigger}
        onClick={() => setOpen((value) => !value)}
        aria-label="Account"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
      >
        <Avatar name={user.name} hue={user.avatarHue} size={28} />
      </button>
      {open ? (
        <div id={panelId} className={styles.profilePanel}>
          <div className={styles.profileIdentity}>
            <Avatar name={user.name} hue={user.avatarHue} size={38} />
            <div className={styles.profileDetails}>
              <p>{user.name}</p>
              <p>{user.email}</p>
              <span>{user.role.replaceAll('_', ' ')}</span>
            </div>
          </div>
          <div className={styles.profileActions}>
            <Link href="/settings" onClick={() => setOpen(false)}>
              <ConsoleIcon name="settings" />
              Settings
            </Link>
            <a
              href={`${process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3201'}/docs`}
              target="_blank"
              rel="noreferrer"
              onClick={() => setOpen(false)}
            >
              <ConsoleIcon name="book" />
              API documentation
              <span className={styles.profileExternal} aria-hidden="true">↗</span>
            </a>
          </div>
          <div className={styles.profileActions}>
            <button
              type="button"
              className={styles.profileSignOut}
              onClick={async () => {
                await logout();
                router.replace('/login');
              }}
            >
              <ConsoleIcon name="logout" />
              Sign out
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
