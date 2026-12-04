import type { ReactNode } from 'react';
import { useLocation, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { AssigneeSelect } from '@/components/AssigneeSelect';
import { ConversationSummary } from '@/components/ConversationSummary';
import { ReplyForm } from '@/components/ReplyForm';
import { TicketFieldSelect } from '@/components/TicketFieldSelect';
import { TextLink } from '@/components/TextLink';
import { UserAvatar } from '@/components/UserAvatar';
import { Label } from '@/components/ui/label';
import { useSession } from '@/lib/auth-client';
import {
  CATEGORIES,
  MessageDirection,
  PRIORITIES,
  TICKET_STATUSES,
  type TicketDetail,
  type TicketMessage,
} from '@ticket/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { AiResolvedBadge } from '@/components/AiResolvedBadge';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { LoadingStatus } from '@/components/PageSkeleton';
import { useTicket } from '@/hooks/use-tickets';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  categoryLabel,
  formatDateTime,
  priorityLabel,
  statusLabel,
  statusVariant,
} from '@/lib/ticket-labels';

/** Router state set by the tickets list, so "Back to tickets" restores its sort/filters/page. */
export interface TicketListLocationState {
  listSearch: string;
}

function backToListHref(state: unknown): string {
  const search = (state as Partial<TicketListLocationState> | null)?.listSearch;
  return typeof search === 'string' && search.startsWith('?') ? `/tickets${search}` : '/tickets';
}

export function TicketDetailPage() {
  const { ticketId = '' } = useParams();
  const location = useLocation();
  const backHref = backToListHref(location.state);
  const { data: ticket, isPending, isError, error } = useTicket(ticketId);

  // 400 (not a number) and 404 (no such ticket) both mean the link points nowhere.
  const notFound = error instanceof ApiError && (error.status === 404 || error.status === 400);

  return (
    <div className="flex flex-col gap-6">
      <TextLink
        to={backHref}
        className="inline-flex w-fit items-center gap-1 text-base text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        Back to tickets
      </TextLink>

      {isPending ? (
        <TicketDetailSkeleton />
      ) : notFound ? (
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">Ticket not found</h1>
          <p className="text-muted-foreground">
            There is no ticket #{ticketId}. It may have been removed, or the link is wrong.
          </p>
        </div>
      ) : isError ? (
        <Alert variant="destructive">
          <AlertDescription>Could not load the ticket: {error.message}</AlertDescription>
        </Alert>
      ) : (
        <TicketView ticket={ticket} />
      )}
    </div>
  );
}

const ASSIGNEE_SELECT_ID = 'ticket-assignee';
const STATUS_SELECT_ID = 'ticket-status';
const CATEGORY_SELECT_ID = 'ticket-category';
const PRIORITY_SELECT_ID = 'ticket-priority';

const statusItems = TICKET_STATUSES.map((value) => ({ value, label: statusLabel[value] }));
const categoryItems = CATEGORIES.map((value) => ({ value, label: categoryLabel[value] }));
const priorityItems = PRIORITIES.map((value) => ({ value, label: priorityLabel[value] }));

function TicketView({ ticket }: { ticket: TicketDetail }) {
  const { data: session } = useSession();
  return (
    <>
      <header className="flex flex-col gap-2">
        <div className="flex items-center gap-2 text-base text-muted-foreground">
          <span className="tabular-nums">#{ticket.id}</span>
          <Badge variant={statusVariant[ticket.status]}>{statusLabel[ticket.status]}</Badge>
          {ticket.resolvedByAi && <AiResolvedBadge />}
        </div>
        <h1 className="text-3xl font-semibold tracking-tight break-words">{ticket.subject}</h1>
      </header>

      {/* The summary sits in the main column, so the Details panel lines up with its top. */}
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <ConversationSummary key={ticket.id} ticketId={ticket.id} />
          <section aria-labelledby="messages-heading" className="flex flex-col gap-4">
            <h2 id="messages-heading" className="text-lg font-medium">
              Messages
            </h2>
            {ticket.messages.length === 0 ? (
              <p className="text-muted-foreground">No messages yet.</p>
            ) : (
              <ol className="flex flex-col gap-5">
                {ticket.messages.map((message) => (
                  <li key={message.id}>
                    <MessageCard message={message} />
                  </li>
                ))}
              </ol>
            )}
            <ReplyForm key={ticket.id} ticket={ticket} />
          </section>
        </div>

        {/* Two-column layout: Details stays in view while scrolling a long thread. */}
        <aside aria-labelledby="details-heading" className="lg:sticky lg:top-8">
          <Card>
            <CardHeader>
              <h2 id="details-heading" className="text-lg font-medium">
                Details
              </h2>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 text-base">
                <Detail term="Status" labelFor={STATUS_SELECT_ID}>
                  <TicketFieldSelect
                    id={STATUS_SELECT_ID}
                    ticket={ticket}
                    field="status"
                    items={statusItems}
                    noun="status"
                  />
                </Detail>
                <Detail term="Priority" labelFor={PRIORITY_SELECT_ID}>
                  <TicketFieldSelect
                    id={PRIORITY_SELECT_ID}
                    ticket={ticket}
                    field="priority"
                    items={priorityItems}
                    noun="priority"
                  />
                </Detail>
                <Detail term="Category" labelFor={CATEGORY_SELECT_ID}>
                  <TicketFieldSelect
                    id={CATEGORY_SELECT_ID}
                    ticket={ticket}
                    field="category"
                    items={categoryItems}
                    noun="category"
                  />
                </Detail>
                <Detail term="Assignee" labelFor={ASSIGNEE_SELECT_ID}>
                  <AssigneeSelect
                    id={ASSIGNEE_SELECT_ID}
                    ticket={ticket}
                    currentUserId={session?.user.id}
                  />
                </Detail>
                <Detail term="Student">
                  <div>{ticket.studentName}</div>
                  <div className="break-all text-muted-foreground">{ticket.studentEmail}</div>
                </Detail>
                <Detail term="Created">
                  <DateTime iso={ticket.createdAt} />
                </Detail>
                <Detail term="Last activity">
                  <DateTime iso={ticket.lastMessageAt} />
                </Detail>
                {ticket.resolvedAt && (
                  <Detail term="Resolved">
                    <DateTime iso={ticket.resolvedAt} />
                  </Detail>
                )}
              </dl>
            </CardContent>
          </Card>
        </aside>
      </div>
    </>
  );
}

/**
 * One message of the thread, read like a conversation: the sender's avatar beside a card;
 * agent replies are indented and tinted teal, student messages stay neutral.
 */
function MessageCard({ message }: { message: TicketMessage }) {
  const fromAgent = message.direction === MessageDirection.Outbound;
  const sender = message.fromName || message.fromEmail;
  return (
    <div className={cn('flex gap-3', fromAgent && 'sm:pl-10')}>
      <UserAvatar name={sender} tone={fromAgent ? 'team' : 'student'} className="mt-1" />
      <Card className={cn('min-w-0 flex-1', fromAgent && 'bg-primary/5 ring-primary/20')}>
        <CardHeader className="flex flex-row flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="font-medium">{sender}</span>
            <span className="break-all text-base text-muted-foreground">{message.fromEmail}</span>
            <Badge variant={fromAgent ? 'primary-outline' : 'outline'}>
              {fromAgent ? 'Agent' : 'Student'}
            </Badge>
          </div>
          <DateTime iso={message.sentAt} className="text-base text-muted-foreground tabular-nums" />
        </CardHeader>
        <CardContent>
          <p className="text-base break-words whitespace-pre-wrap">{message.body}</p>
        </CardContent>
      </Card>
    </div>
  );
}

/** One term + value of the Details list; `labelFor` makes the term the label of a control. */
function Detail({
  term,
  labelFor,
  children,
}: {
  term: string;
  labelFor?: string;
  children: ReactNode;
}) {
  return (
    // A control needs more room under its label than plain text does.
    <div className={cn('grid', labelFor ? 'gap-2' : 'gap-1')}>
      <dt className="text-muted-foreground">
        {labelFor ? (
          <Label htmlFor={labelFor} className="font-normal text-muted-foreground">
            {term}
          </Label>
        ) : (
          term
        )}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

function DateTime({ iso, className }: { iso: string; className?: string }) {
  return (
    <time dateTime={iso} className={className}>
      {formatDateTime(iso)}
    </time>
  );
}

/** Shaped like the loaded page: title, a couple of messages, the details card. */
function TicketDetailSkeleton() {
  return (
    <div aria-busy="true">
      <LoadingStatus label="Loading ticket…" />
      <div aria-hidden="true" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-8 w-full max-w-md" />
        </div>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="flex flex-col gap-4">
            <Skeleton className="h-6 w-28" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
          <Skeleton className="h-80 w-full" />
        </div>
      </div>
    </div>
  );
}
