'use client';

import clsx from 'clsx';
import { useEffect, useId, useRef, useState } from 'react';
import {
  avatarStyle,
  initials,
  PRIORITY_STYLE,
  statusStyle,
  TYPE_COLOR,
  TYPE_GLYPH,
} from '@/lib/format';
import type { Priority, StatusCategory } from '@/lib/types';

export function Avatar({
  name,
  hue,
  size = 24,
  title,
}: {
  name: string;
  hue: number;
  size?: number;
  title?: string;
}) {
  return (
    <span
      title={title ?? name}
      className="inline-flex items-center justify-center rounded-full font-semibold shrink-0"
      style={{ ...avatarStyle(hue), width: size, height: size, fontSize: size * 0.4 }}
    >
      {initials(name)}
    </span>
  );
}

export function StatusBadge({ name, category }: { name: string; category: StatusCategory }) {
  const style = statusStyle(category);
  return (
    <span className="badge" style={{ background: style.bg, color: style.color }}>
      {name}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  const style = PRIORITY_STYLE[priority];
  const arrow = priority === 'HIGHEST' || priority === 'HIGH' ? '▲' : priority === 'MEDIUM' ? '■' : '▼';
  return (
    <span className="badge" style={{ background: style.bg, color: style.color }}>
      {arrow} {style.label}
    </span>
  );
}

export function TypeIcon({ type, size = 13 }: { type: string; size?: number }) {
  return (
    <span title={type} style={{ color: TYPE_COLOR[type] ?? 'var(--ink-3)', fontSize: size }}>
      {TYPE_GLYPH[type] ?? '▢'}
    </span>
  );
}

export function LabelChip({ name, color }: { name: string; color: string }) {
  return (
    <span
      className="badge"
      style={{ background: `${color}1a`, color, border: `1px solid ${color}33` }}
    >
      {name}
    </span>
  );
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="card flex flex-col items-center gap-2 px-6 py-12 text-center">
      <p className="text-sm font-medium text-ink">{title}</p>
      {hint ? <p className="max-w-md text-[13px] text-ink-3">{hint}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="skeleton h-12 w-full" />
      ))}
    </div>
  );
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <div
      className="card px-4 py-3 text-[13px]"
      style={{ background: 'var(--red-soft)', borderColor: 'var(--red)', color: 'var(--red)' }}
    >
      {message}
    </div>
  );
}

/** Modal shell. Escape closes, the backdrop closes, and focus starts inside. */
export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  width = 560,
  appearance,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: number;
  appearance?: 'create';
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('input, textarea, select, button')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className={clsx(
        'fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4',
        appearance === 'create' ? 'orbit-create-backdrop' : 'pt-[6vh]',
      )}
      style={{ background: 'rgba(12, 15, 22, 0.45)' }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        className={clsx('card w-full min-w-0 [overflow-wrap:anywhere]', appearance === 'create' && 'orbit-create-dialog')}
        style={{ maxWidth: width, boxShadow: 'var(--shadow)' }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="flex items-start justify-between gap-4 border-b px-5 py-3.5">
          <div>
            <h2 id={titleId} className="text-[15px] font-semibold">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-[12px] text-ink-3">{subtitle}</p> : null}
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="px-5 py-4">{children}</div>
        {footer ? (
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3">{footer}</footer>
        ) : null}
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  required,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  required?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="label">
        {label}
        {required ? <span style={{ color: 'var(--red)' }}> *</span> : null}
      </span>
      {children}
      {hint ? <span className="text-[11px] text-ink-3">{hint}</span> : null}
    </label>
  );
}

export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
  className,
}: {
  tabs: { key: T; label: string; count?: number }[];
  active: T;
  onChange: (key: T) => void;
  className?: string;
}) {
  return (
    <div className={clsx('flex min-w-0 flex-wrap gap-x-1 gap-y-0.5 border-b', className)}>
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          aria-pressed={active === tab.key}
          onClick={() => onChange(tab.key)}
          className={clsx(
            'relative min-h-10 max-w-full px-2 py-2 text-[13px] font-medium break-words sm:px-3',
            active === tab.key ? 'text-ink' : 'text-ink-3 hover:text-ink-2',
          )}
        >
          {tab.label}
          {tab.count !== undefined ? (
            <span className="figure ml-1.5 text-[11px] text-ink-3">{tab.count}</span>
          ) : null}
          {active === tab.key ? (
            <span
              aria-hidden="true"
              className="absolute inset-x-2 -bottom-px h-0.5 rounded-full"
              style={{ background: 'var(--accent)' }}
            />
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex items-center gap-2 text-[13px]"
      role="switch"
      aria-checked={checked}
    >
      <span
        className="relative inline-block h-[18px] w-[32px] rounded-full"
        style={{ background: checked ? 'var(--accent)' : 'var(--line-strong)' }}
      >
        <span
          className="absolute top-0.5 h-[14px] w-[14px] rounded-full bg-white"
          style={{ left: checked ? 16 : 2 }}
        />
      </span>
      {label}
    </button>
  );
}

/** Confirmation for anything that sends, deletes or cannot be undone. */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  danger,
  onConfirm,
  onCancel,
  busy,
}: {
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      width={440}
      footer={
        <>
          <button className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            className={clsx('btn', danger ? 'btn-danger' : 'btn-primary')}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="text-[13px] leading-relaxed text-ink-2">{message}</div>
    </Modal>
  );
}

/** Transient feedback. Success fades; failure stays until dismissed. */
export function useToast() {
  const [toast, setToast] = useState<{ message: string; tone: 'ok' | 'error' } | null>(null);

  useEffect(() => {
    if (toast?.tone !== 'ok') return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const node = toast ? (
    <div
      className="card fixed bottom-5 left-1/2 z-[60] -translate-x-1/2 px-4 py-2.5 text-[13px]"
      style={{
        boxShadow: 'var(--shadow)',
        borderColor: toast.tone === 'ok' ? 'var(--green)' : 'var(--red)',
        color: toast.tone === 'ok' ? 'var(--green)' : 'var(--red)',
        background: toast.tone === 'ok' ? 'var(--green-soft)' : 'var(--red-soft)',
      }}
      onClick={() => setToast(null)}
      role="status"
    >
      {toast.message}
    </div>
  ) : null;

  return {
    toast: node,
    success: (message: string) => setToast({ message, tone: 'ok' }),
    failure: (message: string) => setToast({ message, tone: 'error' }),
  };
}
