'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatDateTime, relative } from '@/lib/format';
import type { Comment } from '@/lib/types';
import { Avatar, Toggle } from './ui';

export function TaskComments({ taskId }: { taskId: string }) {
  const queryClient = useQueryClient();
  const { user, can } = useAuthStore();
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);

  const { data: comments } = useQuery({
    queryKey: ['comments', taskId],
    queryFn: () => api<Comment[]>(`/tasks/${taskId}/comments`),
  });

  const add = useMutation({
    mutationFn: () =>
      api(`/tasks/${taskId}/comments`, {
        method: 'POST',
        body: { body: body.trim(), isInternal: internal },
      }),
    onSuccess: () => {
      setBody('');
      void queryClient.invalidateQueries({ queryKey: ['comments', taskId] });
      void queryClient.invalidateQueries({ queryKey: ['activity'] });
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/comments/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['comments', taskId] }),
  });

  return (
    <section className="card p-4">
      <h2 className="label mb-3">Comments</h2>

      <div className="flex flex-col gap-3">
        {(comments ?? []).map((comment) => (
          <div key={comment.id} className="flex gap-2.5">
            <Avatar name={comment.author.name} hue={comment.author.avatarHue} size={26} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium">{comment.author.name}</span>
                <span className="text-[11px] text-ink-3" title={formatDateTime(comment.createdAt)}>
                  {relative(comment.createdAt)}
                </span>
                {comment.editedAt ? <span className="text-[11px] text-ink-3">edited</span> : null}
                {comment.isInternal ? (
                  <span className="badge" style={{ background: 'var(--amber-soft)', color: 'var(--amber)' }}>
                    Internal
                  </span>
                ) : null}
                {comment.author.id === user?.id ? (
                  <button
                    className="btn btn-ghost btn-sm ml-auto"
                    onClick={() => remove.mutate(comment.id)}
                    title="Delete comment"
                  >
                    ✕
                  </button>
                ) : null}
              </div>
              <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-ink-2">
                {highlightMentions(comment.body)}
              </p>
            </div>
          </div>
        ))}

        {(comments ?? []).length === 0 ? (
          <p className="text-[13px] text-ink-3">No comments yet.</p>
        ) : null}
      </div>

      {can('comments.write') ? (
        <div className="mt-4 border-t pt-3">
          <textarea
            className="textarea"
            placeholder="Add a comment. Type @ to mention someone."
            value={body}
            onChange={(event) => setBody(event.target.value)}
            style={{ minHeight: 74 }}
          />
          <div className="mt-2 flex items-center justify-between">
            {can('comments.internal') ? (
              <Toggle checked={internal} onChange={setInternal} label="Internal only" />
            ) : (
              <span />
            )}
            <button
              className="btn btn-primary btn-sm"
              disabled={body.trim().length === 0 || add.isPending}
              onClick={() => add.mutate()}
            >
              {add.isPending ? 'Posting…' : 'Comment'}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** Mentions are rendered in the accent colour so a name reads as a name. */
function highlightMentions(text: string): React.ReactNode[] {
  return text.split(/(@[\w.@+-]+)/g).map((part, index) =>
    part.startsWith('@') ? (
      <span key={index} style={{ color: 'var(--accent)', fontWeight: 500 }}>
        {part}
      </span>
    ) : (
      <span key={index}>{part}</span>
    ),
  );
}
