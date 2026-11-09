'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useRef, useState } from 'react';
import { api, ApiError, buildUrl } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { bytes, relative } from '@/lib/format';
import type { Attachment } from '@/lib/types';
import { ErrorNote, useToast } from './ui';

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

      <div className="mb-3 flex items-center justify-between">
        <h2 className="label">Attachments</h2>
        {limits ? (
          <span className="text-[11px] text-ink-3">Up to {limits.maxMb}MB per file</span>
        ) : null}
      </div>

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
              <div key={file.id} className="flex items-center gap-2.5 rounded-md border px-3 py-2">
                <span className="text-[15px] text-ink-3">{ICONS[extension] ?? '▢'}</span>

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
          className={clsx(
            'rounded-md border border-dashed px-4 py-5 text-center transition-colors',
            dragging && 'drop-target',
          )}
          style={{ background: dragging ? 'var(--accent-soft)' : 'var(--surface-2)' }}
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

          {progress ? (
            <p className="text-[13px] text-ink-2">{progress}</p>
          ) : (
            <>
              <p className="text-[13px] text-ink-2">
                Drop files here, or{' '}
                <button className="link" onClick={() => inputRef.current?.click()}>
                  choose them
                </button>
              </p>
              <p className="mt-1 text-[11px] text-ink-3">
                Executable and HTML files are refused — they would run in this workspace&apos;s
                origin when someone opened them.
              </p>
            </>
          )}
        </div>
      ) : (files ?? []).length === 0 ? (
        <p className="text-[13px] text-ink-3">No files attached.</p>
      ) : null}
    </section>
  );
}
