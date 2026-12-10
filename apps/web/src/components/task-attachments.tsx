'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api, ApiError, buildUrl } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { bytes, relative } from '@/lib/format';
import type { Attachment } from '@/lib/types';
import { ErrorNote, useToast } from './ui';
import styles from './task-workspace.module.css';

const ICONS: Record<string, string> = {
  pdf: '▤',
  csv: '▦',
  xlsx: '▦',
  xls: '▦',
  doc: '▤',
  docx: '▤',
  png: '▣',
  jpg: '▣',
  jpeg: '▣',
  gif: '▣',
  zip: '▨',
};

export function TaskAttachments({ taskId }: { taskId: string }) {
  const queryClient = useQueryClient();
  const { can, user } = useAuthStore();
  const { toast, success } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);

  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  const { data: files } = useQuery({
    queryKey: ['attachments', taskId],
    queryFn: () => api<Attachment[]>(`/tasks/${taskId}/attachments`),
  });

  const { data: limits } = useQuery({
    queryKey: ['attachment-limits'],
    queryFn: () => api<{ maxMb: number; driver: string }>('/attachments/limits'),
  });

  /**
   * Uploads go through fetch directly rather than the JSON api() helper: the
   * body is multipart, and setting Content-Type by hand would strip the
   * boundary the server needs to parse it.
   */
  const upload = useMutation({
    mutationFn: async (fileList: File[]) => {
      const { accessToken } = useAuthStore.getState();

      for (const [index, file] of fileList.entries()) {
        setProgress(`Uploading ${file.name} (${index + 1} of ${fileList.length})…`);

        const form = new FormData();
        form.append('file', file);

        const response = await fetch(buildUrl(`/tasks/${taskId}/attachments`), {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}` },
          body: form,
        });

        if (!response.ok) {
          const body = (await response.json().catch(() => ({}))) as {
            error?: { message?: string | string[] };
          };
          const message = Array.isArray(body.error?.message)
            ? body.error?.message.join('; ')
            : body.error?.message;
          throw new ApiError(response.status, message ?? `Could not upload ${file.name}`);
        }
      }
    },
    onSuccess: () => {
      setProgress(null);
      success('Uploaded');
      void queryClient.invalidateQueries({ queryKey: ['attachments', taskId] });
      void queryClient.invalidateQueries({ queryKey: ['activity'] });
    },
    onError: (err) => {
      setProgress(null);
      setError(err instanceof ApiError ? err.message : 'The upload failed');
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/attachments/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['attachments', taskId] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not remove that file'),
  });

  /**
   * The download carries a bearer token, so it cannot be a plain link. Fetch it,
   * hand the browser a blob, and revoke the object URL afterwards.
   */
  const download = async (attachment: Attachment) => {
    try {
      const { accessToken } = useAuthStore.getState();
      const response = await fetch(buildUrl(`/attachments/${attachment.id}/download`), {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) throw new Error('Download failed');

      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = attachment.fileName;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setError(`Could not download ${attachment.fileName}`);
    }
  };

  const handleFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setError(null);
    upload.mutate(Array.from(list));
  };

  return (
    <section className="card p-4">
      {toast}

      {files?.length ? (
        <h2 className={styles.paneHeading}>Files <span>{files.length}</span></h2>
      ) : null}

      {error ? (
        <div className="mb-3">
          <ErrorNote message={error} />
        </div>
      ) : null}

      {(files ?? []).length > 0 ? (
        <div className="mb-3 flex flex-col gap-1.5">
          {(files ?? []).map((file) => {
            const extension = file.fileName.split('.').pop()?.toLowerCase() ?? '';
            const mine = file.uploadedBy.id === user?.id;

            return (
              <div key={file.id} className={styles.fileRow}>
                <span className={styles.iconTile} aria-hidden="true">{ICONS[extension] ?? '▢'}</span>

                <button
                  className="min-w-0 flex-1 text-left"
                  onClick={() => download(file)}
                  title="Download"
                >
                  <span className="block truncate text-[13px] font-medium hover:underline">
                    {file.fileName}
                  </span>
                  <span className="block text-[11px] text-ink-3">
                    <span className="figure">{bytes(file.sizeBytes)}</span> · {file.uploadedBy.name}{' '}
                    · {relative(file.createdAt)}
                  </span>
                </button>

                {can('attachments.write') && (mine || can('settings.manage')) ? (
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => remove.mutate(file.id)}
                    title="Remove"
                  >
                    ✕
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {can('attachments.write') ? (
        <div
          className={styles.upload}
          data-dragging={dragging}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            handleFiles(event.dataTransfer.files);
          }}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(event) => {
              handleFiles(event.target.files);
              event.target.value = '';
            }}
          />

          <span className={styles.iconTile} aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 15V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
            </svg>
          </span>
          {progress ? (
            <p role="status" className="min-w-0 text-sm text-ink-2">{progress}</p>
          ) : (
            <>
              <div className={styles.copy}>
                <h3>Upload attachments</h3>
                <p>
                  Drop files here{limits ? ` · Up to ${limits.maxMb} MB per file` : ''}
                </p>
                <p>Executable and HTML files are not accepted.</p>
              </div>
              <button type="button" className="btn btn-primary" onClick={() => inputRef.current?.click()}>
                Choose files
              </button>
            </>
          )}
        </div>
      ) : (files ?? []).length === 0 ? (
        <p className={styles.empty}>No files attached.</p>
      ) : null}
    </section>
  );
}
