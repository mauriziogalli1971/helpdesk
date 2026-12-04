import { useId, useState, type KeyboardEvent } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Info, Sparkles } from 'lucide-react';
import { createReplySchema, TicketStatus, type TicketDetail } from '@ticket/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { LoadingStatus } from '@/components/PageSkeleton';
import { useCreateReply, usePolishReply } from '@/hooks/use-tickets';

const replyBodySchema = createReplySchema.pick({ body: true });

interface ReplyFormValues {
  body: string;
}

/**
 * Composer under a ticket's thread: emails the reply to the student and adds it to the
 * thread. "Send & resolve" (open tickets only) also resolves the ticket. Ctrl/⌘+Enter sends.
 * On failure the text stays so nothing is lost. Closed tickets can't be answered: they show an
 * info notice instead of the form (reopen the ticket to reply).
 * "Polish" rewrites the draft with the AI (nothing is sent); "Undo polish" restores the
 * agent's own text until they edit the polished one.
 */
export function ReplyForm({
  ticket,
}: {
  ticket: Pick<TicketDetail, 'id' | 'status' | 'studentName' | 'studentEmail'>;
}) {
  const id = useId();
  const reply = useCreateReply(String(ticket.id));
  const polish = usePolishReply(String(ticket.id));
  /** The last polish: the agent's draft and what replaced it (for "Undo polish"). */
  const [polished, setPolished] = useState<{ before: string; after: string } | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    control,
    formState: { errors },
  } = useForm<ReplyFormValues>({
    resolver: zodResolver(replyBodySchema),
    defaultValues: { body: '' },
  });
  const draft = useWatch({ control, name: 'body' });

  if (ticket.status === TicketStatus.Closed) {
    return <ReplyNotAllowed />;
  }

  const sending = reply.isPending;
  const polishing = polish.isPending;
  const busy = sending || polishing;
  const send = (resolve: boolean) =>
    handleSubmit(({ body }) => {
      polish.reset();
      reply.mutate(
        { body, ...(resolve && { resolve: true }) },
        { onSuccess: () => reset({ body: '' }) },
      );
    });

  const polishDraft = handleSubmit(({ body: before }) => {
    reply.reset();
    polish.mutate(before, {
      onSuccess: (after) => {
        setValue('body', after, { shouldDirty: true });
        setPolished({ before, after });
      },
    });
  });
  const undoPolish = () => {
    if (!polished) return;
    setValue('body', polished.before, { shouldDirty: true });
    setPolished(null);
  };
  const canUndo = polished !== null && draft === polished.after;

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !busy) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const error = errors.body?.message;

  return (
    <form
      aria-labelledby={`${id}-label`}
      onSubmit={send(false)}
      noValidate
      // A card attached under the thread, so the reply reads as the next message.
      className="grid gap-2 rounded-xl border bg-card p-4 shadow-xs"
      aria-busy={busy}
    >
      {sending && <LoadingStatus label="Sending reply…" />}
      {polishing && <LoadingStatus label="Polishing reply…" />}
      <Label id={`${id}-label`} htmlFor={id}>
        Reply
      </Label>
      <Textarea
        id={id}
        rows={5}
        className="min-h-28"
        placeholder="Write your reply…"
        aria-invalid={!!error}
        aria-describedby={[hintId, error && errorId].filter(Boolean).join(' ')}
        readOnly={busy}
        onKeyDown={onKeyDown}
        {...register('body')}
      />
      <p id={hintId} className="text-sm text-muted-foreground">
        Emailed to {ticket.studentName} &lt;{ticket.studentEmail}&gt;. Ctrl/⌘+Enter to send.
      </p>
      {error && (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      )}
      {polish.isError && (
        <Alert variant="destructive">
          <AlertDescription>Could not polish the reply: {polish.error.message}</AlertDescription>
        </Alert>
      )}
      {reply.isError && (
        <Alert variant="destructive">
          <AlertDescription>Could not send the reply: {reply.error.message}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {canUndo && (
          <Button
            type="button"
            variant="ghost"
            className="mr-auto"
            disabled={busy}
            onClick={undoPolish}
          >
            Undo polish
          </Button>
        )}
        {ticket.status === TicketStatus.Open && (
          <Button type="button" variant="outline" disabled={busy} onClick={send(true)}>
            Send &amp; resolve
          </Button>
        )}
        <Button type="button" variant="outline" disabled={busy} onClick={polishDraft}>
          <Sparkles aria-hidden="true" />
          {polishing ? 'Polishing…' : 'Polish'}
        </Button>
        <Button type="submit" disabled={busy}>
          Send reply
        </Button>
      </div>
    </form>
  );
}

/**
 * Shown instead of the composer, at the end of a closed ticket's thread. A static notice, not
 * an urgent message: `role="note"` overrides the Alert's `role="alert"` so it isn't announced
 * on load.
 */
function ReplyNotAllowed() {
  return (
    <Alert variant="info" role="note" aria-label="Replying is not allowed">
      <Info aria-hidden="true" />
      <AlertTitle>Replying is not allowed</AlertTitle>
      <AlertDescription>This ticket is closed. Reopen it to reply.</AlertDescription>
    </Alert>
  );
}
