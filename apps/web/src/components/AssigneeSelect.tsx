import { Role, type TicketDetail } from '@ticket/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { LoadingStatus } from '@/components/PageSkeleton';
import { useUpdateTicket } from '@/hooks/use-tickets';
import { useAssignees } from '@/hooks/use-users';

/** Select value for "nobody"; sent as `assigneeId: null`. */
const UNASSIGNED = 'unassigned';

interface Item {
  value: string;
  label: string;
  /** Shown next to the name in the list, e.g. "Admin". */
  hint?: string;
  /** The current assignee after they were deleted: shown, but can't be picked again. */
  disabled?: boolean;
}

/**
 * The ticket's assignee as an editable select (any active agent or admin, or nobody), plus
 * "Assign to me". Saves on change; the select stays on the old value until the server agrees.
 */
export function AssigneeSelect({
  ticket,
  currentUserId,
  id = 'ticket-assignee',
}: {
  ticket: Pick<TicketDetail, 'id' | 'assignee'>;
  /** The signed-in user; "Assign to me" is hidden without it. */
  currentUserId: string | undefined;
  /** For the `Label htmlFor` that names the select. */
  id?: string;
}) {
  const assignees = useAssignees();
  const update = useUpdateTicket(String(ticket.id));

  const current = ticket.assignee;
  const items: Item[] = [
    { value: UNASSIGNED, label: 'Unassigned' },
    ...(assignees.data ?? []).map((a) => ({
      value: a.id,
      label: a.name,
      hint: a.role === Role.Admin ? 'Admin' : undefined,
    })),
  ];
  // Keep the current assignee selectable as a value even when they aren't in the list:
  // still loading, or deleted since the ticket was assigned.
  if (current && !items.some((item) => item.value === current.id)) {
    // The AI agent isn't in the list on purpose (it can't be picked) but is never deleted.
    const deleted = assignees.isSuccess && !current.isAi;
    items.push({
      value: current.id,
      label: deleted ? `${current.name} (deleted)` : current.name,
      disabled: assignees.isSuccess,
    });
  }

  const assign = (assigneeId: string | null) => {
    if (assigneeId === (current?.id ?? null)) return;
    update.mutate({ assigneeId });
  };

  const saving = update.isPending;
  const canAssignToMe = currentUserId !== undefined && current?.id !== currentUserId;

  return (
    <div className="grid gap-2" aria-busy={saving}>
      {saving && <LoadingStatus label="Saving assignee…" />}
      <Select
        items={items}
        value={current?.id ?? UNASSIGNED}
        onValueChange={(value) => {
          if (value !== null) assign(value === UNASSIGNED ? null : value);
        }}
        disabled={saving || !assignees.isSuccess}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value} disabled={item.disabled}>
              {item.label}
              {item.hint && <span className="text-muted-foreground">· {item.hint}</span>}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {canAssignToMe && (
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          disabled={saving}
          onClick={() => assign(currentUserId)}
        >
          Assign to me
        </Button>
      )}

      {assignees.isError && (
        <Alert variant="destructive">
          <AlertDescription>Could not load agents: {assignees.error.message}</AlertDescription>
        </Alert>
      )}
      {update.isError && (
        <Alert variant="destructive">
          <AlertDescription>Could not change the assignee: {update.error.message}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
