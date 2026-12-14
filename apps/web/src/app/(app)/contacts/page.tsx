'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, buildUrl } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDate } from '@/lib/format';
import type { Contact, ContactList, Page } from '@/lib/types';
import {
  ConfirmDialog,
  EmptyState,
  ErrorNote,
  Field,
  Loading,
  Modal,
  Toggle,
  useToast,
} from '@/components/ui';
import styles from './contacts.module.css';

interface ImportPreview {
  total: number;
  valid: number;
  invalid: number;
  duplicatesInFile: number;
  willCreate: number;
  willUpdate: number;
  rows: { line: number; problems: string[]; duplicateInFile: boolean; data: Record<string, string> }[];
}

export default function ContactsPage() {
  const { can } = useAuthStore();
  const { toast, success, failure } = useToast();
  const queryClient = useQueryClient();

  const [filters, setFilters] = useState({ search: '', contactType: '', listId: '', tag: '' });
  const [editing, setEditing] = useState<Contact | null>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [deactivating, setDeactivating] = useState<Contact | null>(null);

  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeOutsideActions = (event: MouseEvent) => {
      const path = event.composedPath();
      resultsRef.current?.querySelectorAll<HTMLDetailsElement>(`.${styles.contactActions}[open]`).forEach((menu) => {
        if (!path.includes(menu)) menu.open = false;
      });
    };

    document.addEventListener('click', closeOutsideActions, true);
    return () => document.removeEventListener('click', closeOutsideActions, true);
  }, []);

  const { data, isLoading } = useQuery({
    queryKey: ['contacts', filters],
    queryFn: () =>
      api<Page<Contact>>('/contacts', {
        query: { ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), limit: 200 },
      }),
  });

  const { data: lists } = useQuery({
    queryKey: ['contact-lists'],
    queryFn: () => api<ContactList[]>('/contact-lists'),
  });

  const deactivate = useMutation({
    mutationFn: (id: string) => api(`/contacts/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      success('Contact deactivated — their message history is kept');
      setDeactivating(null);
      void queryClient.invalidateQueries({ queryKey: ['contacts'] });
    },
    onError: () => failure('Could not deactivate this contact'),
  });

  const exportCsv = () => {
    const { accessToken } = useAuthStore.getState();
    fetch(buildUrl('/contacts/export', filters), {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then((response) => response.text())
      .then((csv) => {
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'contacts.csv';
        link.click();
        URL.revokeObjectURL(url);
      })
      .catch(() => failure('Export failed'));
  };

  return (
    <div className={styles.page}>
      {toast}

      <header className={styles.header}>
        <div>
          <h1>Contacts</h1>
          <p className="mt-0.5 text-[13px] text-ink-3">
            {data ? `${data.total} contacts` : '—'} · consent is tracked per channel and checked on
            every send
          </p>
        </div>
        <div className={styles.actions}>
          {can('contacts.import') ? (
            <>
              <button className="btn" onClick={exportCsv}>
                Export CSV
              </button>
              <button className="btn" onClick={() => setImporting(true)}>
                Import
              </button>
            </>
          ) : null}
          {can('contacts.manage') ? (
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              + New contact
            </button>
          ) : null}
        </div>
      </header>

      <div className={styles.filters} role="group" aria-label="Contact filters">
        <input
          className="input"
          aria-label="Search contacts"
          placeholder="Name, email, company or number"
          value={filters.search}
          onChange={(event) => setFilters((f) => ({ ...f, search: event.target.value }))}
        />
        <select
          className="select"
          aria-label="Contact type"
          value={filters.contactType}
          onChange={(event) => setFilters((f) => ({ ...f, contactType: event.target.value }))}
        >
          <option value="">Any type</option>
          {['CUSTOMER', 'PROSPECT', 'PARTNER', 'VENDOR', 'INTERNAL'].map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <select
          className="select"
          aria-label="Contact list"
          value={filters.listId}
          onChange={(event) => setFilters((f) => ({ ...f, listId: event.target.value }))}
        >
          <option value="">Any list</option>
          {(lists ?? []).map((list) => (
            <option key={list.id} value={list.id}>
              {list.name} ({list._count?.members ?? 0})
            </option>
          ))}
        </select>
      </div>

      {isLoading ? (
        <Loading rows={8} />
      ) : (data?.items.length ?? 0) === 0 ? (
        <EmptyState title="No contacts match" hint="Import a CSV or add someone by hand." />
      ) : (
        <div className={styles.results} ref={resultsRef}>
          <table className="table" role="table" aria-label="Contacts">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">Name</th>
                <th role="columnheader" scope="col">Email</th>
                <th role="columnheader" scope="col">WhatsApp</th>
                <th role="columnheader" scope="col">Company</th>
                <th role="columnheader" scope="col">Type</th>
                <th role="columnheader" scope="col">Consent</th>
                <th role="columnheader" scope="col">Added</th>
                <th role="columnheader" scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {(data?.items ?? []).map((contact) => (
                <tr role="row" key={contact.id}>
                  <td role="cell" className={styles.contactName}>
                    {contact.firstName} {contact.lastName}
                    {contact.tags.length > 0 ? (
                      <span className={styles.tags}>
                        {contact.tags.slice(0, 2).map((tag) => (
                          <span
                            key={tag}
                            className="badge"
                            style={{ background: 'var(--surface-3)', color: 'var(--ink-3)' }}
                          >
                            {tag}
                          </span>
                        ))}
                      </span>
                    ) : null}
                  </td>
                  <td role="cell" data-label="Email" className={styles.contactEmail}>{contact.email ?? '—'}</td>
                  <td role="cell" data-label="WhatsApp" className="text-ink-2">{contact.whatsappNumber ?? '—'}</td>
                  <td role="cell" data-label="Company" className="text-ink-2">{contact.company ?? '—'}</td>
                  <td role="cell" data-label="Type">
                    <span className="badge" style={{ background: 'var(--surface-3)', color: 'var(--ink-2)' }}>
                      {contact.contactType}
                    </span>
                  </td>
                  <td role="cell" className={styles.contactConsent}>
                    <span className={styles.inlineItems}>
                      <ConsentPip label="Email" granted={contact.emailConsent} />
                      <ConsentPip label="WA" granted={contact.whatsappConsent} />
                      <ConsentPip label="Mktg" granted={contact.marketingConsent} />
                    </span>
                  </td>
                  <td role="cell" data-label="Added" className="text-[12px] text-ink-3">{formatDate(contact.createdAt)}</td>
                  <td role="cell" className={styles.rowActions}>
                    {can('contacts.manage') ? (
                      <details className={styles.contactActions}>
                        <summary aria-label={`Actions for ${contact.firstName} ${contact.lastName}`}>Actions</summary>
                        <div>
                          <button type="button" onClick={(event) => {
                            event.currentTarget.closest('details')?.removeAttribute('open');
                            setEditing(contact);
                          }}>
                            Edit
                          </button>
                          <button type="button" onClick={(event) => {
                            event.currentTarget.closest('details')?.removeAttribute('open');
                            setDeactivating(contact);
                          }}>
                            Deactivate
                          </button>
                        </div>
                      </details>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {creating || editing ? (
        <ContactModal
          contact={editing ?? undefined}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={(message) => {
            success(message);
            void queryClient.invalidateQueries({ queryKey: ['contacts'] });
          }}
        />
      ) : null}

      {importing ? (
        <ImportModal
          lists={lists ?? []}
          onClose={() => setImporting(false)}
          onDone={(message) => {
            success(message);
            void queryClient.invalidateQueries({ queryKey: ['contacts'] });
          }}
        />
      ) : null}

      {deactivating ? (
        <ConfirmDialog
          title={`Deactivate ${deactivating.firstName}?`}
          danger
          confirmLabel="Deactivate"
          busy={deactivate.isPending}
          onCancel={() => setDeactivating(null)}
          onConfirm={() => deactivate.mutate(deactivating.id)}
          message="They stop appearing in lists and audiences. Everything already sent to them is kept, because that record is what proves what was said and when."
        />
      ) : null}
    </div>
  );
}

function ConsentPip({ label, granted }: { label: string; granted: boolean }) {
  return (
    <span
      className="badge"
      style={{
        background: granted ? 'var(--green-soft)' : 'var(--surface-3)',
        color: granted ? 'var(--green)' : 'var(--ink-3)',
      }}
      title={granted ? `${label}: consented` : `${label}: no consent`}
    >
      {granted ? '✓' : '✕'} {label}
    </span>
  );
}

function ContactModal({
  contact,
  onClose,
  onSaved,
}: {
  contact?: Contact;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [form, setForm] = useState({
    firstName: contact?.firstName ?? '',
    lastName: contact?.lastName ?? '',
    email: contact?.email ?? '',
    mobile: contact?.mobile ?? '',
    whatsappNumber: contact?.whatsappNumber ?? '',
    company: contact?.company ?? '',
    city: contact?.city ?? '',
    country: contact?.country ?? 'India',
    contactType: contact?.contactType ?? 'PROSPECT',
    tags: contact?.tags.join(', ') ?? '',
  });
  const [consent, setConsent] = useState({
    emailConsent: contact?.emailConsent ?? false,
    whatsappConsent: contact?.whatsappConsent ?? false,
    marketingConsent: contact?.marketingConsent ?? false,
  });
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      api(contact ? `/contacts/${contact.id}` : '/contacts', {
        method: contact ? 'PATCH' : 'POST',
        body: {
          ...form,
          email: form.email || undefined,
          mobile: form.mobile || undefined,
          whatsappNumber: form.whatsappNumber || undefined,
          company: form.company || undefined,
          tags: form.tags ? form.tags.split(',').map((tag) => tag.trim()).filter(Boolean) : [],
          ...consent,
        },
      }),
    onSuccess: () => {
      onSaved(contact ? 'Contact updated' : 'Contact created');
      onClose();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not save'),
  });

  return (
    <Modal
      title={contact ? `Edit ${contact.firstName}` : 'New contact'}
      onClose={onClose}
      width={620}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!form.firstName || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? 'Saving…' : 'Save contact'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="First name" required>
            <input
              className="input"
              value={form.firstName}
              onChange={(event) => setForm((f) => ({ ...f, firstName: event.target.value }))}
            />
          </Field>
          <Field label="Last name">
            <input
              className="input"
              value={form.lastName}
              onChange={(event) => setForm((f) => ({ ...f, lastName: event.target.value }))}
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Email">
            <input
              type="email"
              className="input"
              value={form.email}
              onChange={(event) => setForm((f) => ({ ...f, email: event.target.value }))}
            />
          </Field>
          <Field label="WhatsApp number" hint="International form, e.g. +919820011223">
            <input
              className="input"
              value={form.whatsappNumber}
              onChange={(event) => setForm((f) => ({ ...f, whatsappNumber: event.target.value }))}
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Company">
            <input
              className="input"
              value={form.company}
              onChange={(event) => setForm((f) => ({ ...f, company: event.target.value }))}
            />
          </Field>
          <Field label="City">
            <input
              className="input"
              value={form.city}
              onChange={(event) => setForm((f) => ({ ...f, city: event.target.value }))}
            />
          </Field>
          <Field label="Type">
            <select
              className="select"
              value={form.contactType}
              onChange={(event) => setForm((f) => ({ ...f, contactType: event.target.value as Contact['contactType'] }))}
            >
              {['CUSTOMER', 'PROSPECT', 'PARTNER', 'VENDOR', 'INTERNAL'].map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field label="Tags" hint="Comma separated">
          <input
            className="input"
            value={form.tags}
            onChange={(event) => setForm((f) => ({ ...f, tags: event.target.value }))}
            placeholder="festive, vip"
          />
        </Field>

        <div className="card p-3">
          <p className="label mb-2">Consent</p>
          <p className="mb-2.5 text-[12px] leading-relaxed text-ink-2">
            Every send checks these. WhatsApp opt-in is a Meta requirement, not a preference — a
            business that messages without it risks the number.
          </p>
          <div className="flex flex-col gap-2">
            <Toggle
              checked={consent.emailConsent}
              onChange={(value) => setConsent((c) => ({ ...c, emailConsent: value }))}
              label="Email"
            />
            <Toggle
              checked={consent.whatsappConsent}
              onChange={(value) => setConsent((c) => ({ ...c, whatsappConsent: value }))}
              label="WhatsApp"
            />
            <Toggle
              checked={consent.marketingConsent}
              onChange={(value) => setConsent((c) => ({ ...c, marketingConsent: value }))}
              label="Marketing — required for bulk campaigns"
            />
          </div>
        </div>
      </div>
    </Modal>
  );
}

function ImportModal({
  lists,
  onClose,
  onDone,
}: {
  lists: ContactList[];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [csv, setCsv] = useState('');
  const [listId, setListId] = useState('');
  const [updateExisting, setUpdateExisting] = useState(true);
  const [previewData, setPreviewData] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const preview = useMutation({
    mutationFn: () => api<ImportPreview>('/contacts/import/preview', { method: 'POST', body: { csv } }),
    onSuccess: setPreviewData,
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not read that file'),
  });

  const commit = useMutation({
    mutationFn: () =>
      api<{ created: number; updated: number; skipped: number }>('/contacts/import', {
        method: 'POST',
        body: { csv, updateExisting, listId: listId || undefined },
      }),
    onSuccess: (result) => {
      onDone(`${result.created} created, ${result.updated} updated, ${result.skipped} skipped`);
      onClose();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Import failed'),
  });

  return (
    <Modal
      title="Import contacts"
      subtitle="Nothing is written until you have seen what the file contains."
      width={700}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          {previewData ? (
            <button
              className="btn btn-primary"
              disabled={commit.isPending || previewData.willCreate + previewData.willUpdate === 0}
              onClick={() => commit.mutate()}
            >
              {commit.isPending
                ? 'Importing…'
                : `Import ${previewData.willCreate + (updateExisting ? previewData.willUpdate : 0)} contacts`}
            </button>
          ) : (
            <button className="btn btn-primary" disabled={!csv.trim() || preview.isPending} onClick={() => preview.mutate()}>
              {preview.isPending ? 'Checking…' : 'Check the file'}
            </button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <ErrorNote message={error} /> : null}

        {!previewData ? (
          <>
            <Field
              label="CSV"
              hint="Header row required. Recognised: firstName, lastName, email, mobile, whatsappNumber, company, city, contactType, emailConsent, whatsappConsent, marketingConsent, tags"
            >
              <input
                type="file"
                accept=".csv,text/csv"
                className="input"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (file) setCsv(await file.text());
                }}
              />
            </Field>
            <Field label="Or paste it">
              <textarea
                className="textarea font-mono text-[12px]"
                value={csv}
                onChange={(event) => setCsv(event.target.value)}
                placeholder="firstName,lastName,email,whatsappNumber,emailConsent&#10;Ananya,Iyer,ananya@example.com,+919820011223,true"
              />
            </Field>
          </>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-2">
              {[
                ['Rows', previewData.total, 'var(--ink)'],
                ['Will create', previewData.willCreate, 'var(--green)'],
                ['Will update', previewData.willUpdate, 'var(--blue)'],
                ['Rejected', previewData.invalid + previewData.duplicatesInFile, 'var(--red)'],
              ].map(([label, value, color]) => (
                <div key={label as string} className="card px-3 py-2">
                  <p className="label">{label as string}</p>
                  <p className="figure mt-1 text-[18px] font-semibold" style={{ color: color as string }}>
                    {value as number}
                  </p>
                </div>
              ))}
            </div>

            <Toggle checked={updateExisting} onChange={setUpdateExisting} label="Update contacts that already exist" />

            <Field label="Add everyone to a list">
              <select className="select" value={listId} onChange={(event) => setListId(event.target.value)}>
                <option value="">No list</option>
                {lists.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name}
                  </option>
                ))}
              </select>
            </Field>

            {previewData.rows.some((row) => row.problems.length > 0 || row.duplicateInFile) ? (
              <div className="card max-h-[200px] overflow-y-auto p-3">
                <p className="label mb-2">Rows that will be skipped</p>
                {previewData.rows
                  .filter((row) => row.problems.length > 0 || row.duplicateInFile)
                  .map((row) => (
                    <p key={row.line} className="text-[12px]" style={{ color: 'var(--red)' }}>
                      Line {row.line}: {row.duplicateInFile ? 'duplicate in this file' : row.problems.join('; ')}
                    </p>
                  ))}
              </div>
            ) : null}
          </>
        )}
      </div>
    </Modal>
  );
}
