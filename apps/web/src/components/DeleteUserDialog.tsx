import { useState, type FormEvent } from 'react';
import type { UserSummary } from '@ticket/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useDeleteUser } from '@/hooks/use-users';

interface DeleteUserDialogProps {
  open: boolean;
  /** The user to delete; kept by the page while the close animation runs. */
  user: UserSummary | null;
  onOpenChange: (open: boolean) => void;
}

/**
 * Confirmation for soft-deleting a user: the admin must type the user's name
 * before the delete button is enabled. Controlled by the page.
 */
export function DeleteUserDialog({ open, user, onOpenChange }: DeleteUserDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        {/* Keyed + unmounted on close: every opening starts empty. */}
        {user && <DeleteUserBody key={user.id} user={user} onDone={() => onOpenChange(false)} />}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeleteUserBody({ user, onDone }: { user: UserSummary; onDone: () => void }) {
  const [confirmation, setConfirmation] = useState('');
  const deleteUser = useDeleteUser();
  const confirmed = confirmation === user.name;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!confirmed) return;
    deleteUser.mutate(user.id, { onSuccess: onDone });
  };

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete user</AlertDialogTitle>
        <AlertDialogDescription>
          {user.name} will be signed out and can no longer sign in, and their tickets become
          unassigned. Their record is kept. Type{' '}
          <strong className="font-semibold text-foreground">{user.name}</strong> to confirm.
        </AlertDialogDescription>
      </AlertDialogHeader>

      <form id="delete-user-form" onSubmit={onSubmit} noValidate className="grid gap-4">
        {deleteUser.isError && (
          <Alert variant="destructive">
            <AlertDescription>{deleteUser.error.message}</AlertDescription>
          </Alert>
        )}
        <div className="grid gap-2">
          <Label htmlFor="delete-user-confirmation">Type the user's name to confirm</Label>
          <Input
            id="delete-user-confirmation"
            autoComplete="off"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </div>
      </form>

      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction
          type="submit"
          form="delete-user-form"
          variant="destructive"
          disabled={!confirmed || deleteUser.isPending}
        >
          {deleteUser.isPending ? 'Deleting…' : 'Delete user'}
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}
