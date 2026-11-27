import type { TicketDetail, UpdateTicketInput } from '@ticket/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { LoadingStatus } from '@/components/PageSkeleton';
import { useUpdateTicket } from '@/hooks/use-tickets';

/** Ticket fields edited with a plain list of values (the assignee has `AssigneeSelect`). */
type Field = 'status' | 'category' | 'priority';

interface Item<F extends Field> {
  value: NonNullable<TicketDetail[F]>;
  label: string;
}

/**
 * One ticket field as a select that saves on change. The select stays on the server's value
 * until the PATCH answers; a `null` value (category / priority not classified yet) shows "Not set" and
 * can't be picked again.
 */
export function TicketFieldSelect<F extends Field>({
  ticket,
  field,
  items,
  id,
  noun,
}: {
  ticket: Pick<TicketDetail, 'id' | F>;
  field: F;
  items: Item<F>[];
  /** For the `Label htmlFor` that names the select. */
  id: string;
  /** Lower-case field name for the status and error texts, e.g. "status". */
  noun: string;
}) {
  const update = useUpdateTicket(String(ticket.id));
  const current = ticket[field];
  const saving = update.isPending;

  return (
    <div className="grid gap-2" aria-busy={saving}>
      {saving && <LoadingStatus label={`Saving ${noun}…`} />}
      <Select
        items={items}
        value={current}
        onValueChange={(value) => {
          if (value === null || value === current) return;
          update.mutate({ [field]: value } as UpdateTicketInput);
        }}
        disabled={saving}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Not set" />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {update.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            Could not change the {noun}: {update.error.message}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
