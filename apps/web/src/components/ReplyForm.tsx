import { useId, type KeyboardEvent } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { createReplySchema, TicketStatus, type TicketDetail } from '@ticket/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { LoadingStatus } from '@/components/PageSkeleton';
import { useCreateReply } from '@/hooks/use-tickets';

const replyBodySchema = createReplySchema.pick({ body: true });

interface ReplyFormValues {
  body: string;
}

/**
 * Composer under a ticket's thread: emails the reply to the student and adds it to the
 * thread. "Send & resolve" (open tickets only) also resolves the ticket. Ctrl/⌘+Enter sends.
 * On failure the text stays so nothing is lost. Closed tickets can't be answered.
 */
export function ReplyForm({
  ticket,
}: {
  ticket: Pick<TicketDetail, 'id' | 'status' | 'studentName' | 'studentEmail'>;
}) {
  const id = useId();
  const reply = useCreateReply(String(ticket.id));
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<ReplyFormValues>({
    resolver: zodResolver(replyBodySchema),
    defaultValues: { body: '' },
  });

  if (ticket.status === TicketStatus.Closed) {
    return (
      <p className="text-base text-muted-foreground">This ticket is closed. Reopen it to reply.</p>
    );
  }

  const sending = reply.isPending;
  const send = (resolve: boolean) =>
    handleSubmit(({ body }) =>
      reply.mutate(
        { body, ...(resolve && { resolve: true }) },
        { onSuccess: () => reset({ body: '' }) },
      ),
    );

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !sending) {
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
      className="grid gap-2"
      aria-busy={sending}
    >
      {sending && <LoadingStatus label="Sending reply…" />}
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
        readOnly={sending}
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
      {reply.isError && (
        <Alert variant="destructive">
          <AlertDescription>Could not send the reply: {reply.error.message}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {ticket.status === TicketStatus.Open && (
          <Button type="button" variant="outline" disabled={sending} onClick={send(true)}>
            Send &amp; resolve
          </Button>
        )}
        <Button type="submit" disabled={sending}>
          Send reply
        </Button>
      </div>
    </form>
  );
}
