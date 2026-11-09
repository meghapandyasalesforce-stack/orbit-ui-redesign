import type { CommunicationStatus, Priority, StatusCategory } from './types';

export function initials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/** Deterministic pastel from the stored hue so a person looks the same everywhere. */
export function avatarStyle(hue: number): React.CSSProperties {
  return {
    background: `hsl(${hue} 45% 88%)`,
    color: `hsl(${hue} 55% 28%)`,
  };
}

export function formatDate(value?: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTime(value?: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

/** "3 days ago", "in 2 days" — relative wording, absolute on hover. */
export function relative(value?: string | null): string {
  if (!value) return '—';
  const diff = new Date(value).getTime() - Date.now();
  const days = Math.round(diff / 86_400_000);
  if (Math.abs(days) >= 1) {
    if (days === 1) return 'tomorrow';
    if (days === -1) return 'yesterday';
    return days > 0 ? `in ${days} days` : `${Math.abs(days)} days ago`;
  }
  const hours = Math.round(diff / 3_600_000);
  if (Math.abs(hours) >= 1) return hours > 0 ? `in ${hours}h` : `${Math.abs(hours)}h ago`;
  const minutes = Math.round(diff / 60_000);
  if (Math.abs(minutes) >= 1) return minutes > 0 ? `in ${minutes}m` : `${Math.abs(minutes)}m ago`;
  return 'just now';
}

export function isOverdue(dueDate: string | null, category: StatusCategory): boolean {
  if (!dueDate) return false;
  if (category === 'DONE' || category === 'CANCELLED') return false;
  return new Date(dueDate).getTime() < Date.now();
}

export function bytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

export const PRIORITY_STYLE: Record<Priority, { label: string; bg: string; color: string }> = {
  HIGHEST: { label: 'Highest', bg: 'var(--red-soft)', color: 'var(--red)' },
  HIGH: { label: 'High', bg: 'var(--red-soft)', color: 'var(--red)' },
  MEDIUM: { label: 'Medium', bg: 'var(--amber-soft)', color: 'var(--amber)' },
  LOW: { label: 'Low', bg: 'var(--surface-3)', color: 'var(--ink-2)' },
  LOWEST: { label: 'Lowest', bg: 'var(--surface-3)', color: 'var(--ink-3)' },
};

export const TYPE_GLYPH: Record<string, string> = {
  EPIC: '◆',
  STORY: '▣',
  TASK: '▢',
  BUG: '⬤',
  SUBTASK: '↳',
  CAMPAIGN: '✦',
  COMMUNICATION: '✉',
};

export const TYPE_COLOR: Record<string, string> = {
  EPIC: 'var(--violet)',
  STORY: 'var(--green)',
  TASK: 'var(--blue)',
  BUG: 'var(--red)',
  SUBTASK: 'var(--ink-3)',
  CAMPAIGN: 'var(--amber)',
  COMMUNICATION: 'var(--accent)',
};

export const COMM_STATUS_STYLE: Record<CommunicationStatus, { bg: string; color: string }> = {
  DRAFT: { bg: 'var(--surface-3)', color: 'var(--ink-3)' },
  SCHEDULED: { bg: 'var(--blue-soft)', color: 'var(--blue)' },
  QUEUED: { bg: 'var(--blue-soft)', color: 'var(--blue)' },
  SENT: { bg: 'var(--blue-soft)', color: 'var(--blue)' },
  DELIVERED: { bg: 'var(--green-soft)', color: 'var(--green)' },
  READ: { bg: 'var(--green-soft)', color: 'var(--green)' },
  OPENED: { bg: 'var(--green-soft)', color: 'var(--green)' },
  CLICKED: { bg: 'var(--green-soft)', color: 'var(--green)' },
  BOUNCED: { bg: 'var(--red-soft)', color: 'var(--red)' },
  FAILED: { bg: 'var(--red-soft)', color: 'var(--red)' },
  CANCELLED: { bg: 'var(--surface-3)', color: 'var(--ink-3)' },
};

export function statusStyle(category: StatusCategory): { bg: string; color: string } {
  switch (category) {
    case 'DONE':
      return { bg: 'var(--green-soft)', color: 'var(--green)' };
    case 'IN_PROGRESS':
      return { bg: 'var(--blue-soft)', color: 'var(--blue)' };
    case 'CANCELLED':
      return { bg: 'var(--surface-3)', color: 'var(--ink-3)' };
    default:
      return { bg: 'var(--surface-3)', color: 'var(--ink-2)' };
  }
}
