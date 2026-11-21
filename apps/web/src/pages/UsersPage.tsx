import { useState } from 'react';
import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { Role, type UserSummary } from '@ticket/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { DeleteUserDialog } from '@/components/DeleteUserDialog';
import { LoadingStatus } from '@/components/PageSkeleton';
import { UserDialog, type UserDialogMode } from '@/components/UserDialog';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useUsers } from '@/hooks/use-users';

const roleLabel: Record<Role, string> = {
  [Role.Admin]: 'Admin',
  [Role.Agent]: 'Agent',
};

const SKELETON_ROWS = 3;

const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function UsersPage() {
  const { data, isPending, isError, error } = useUsers();
  // One dialog for both actions; `open` is kept apart from `mode` so the
  // content stays put while the close animation runs.
  const [dialogMode, setDialogMode] = useState<UserDialogMode>({ type: 'create' });
  const [dialogOpen, setDialogOpen] = useState(false);
  const openDialog = (mode: UserDialogMode) => {
    setDialogMode(mode);
    setDialogOpen(true);
  };
  // Same pattern for the delete confirmation.
  const [deleteTarget, setDeleteTarget] = useState<UserSummary | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const confirmDelete = (user: UserSummary) => {
    setDeleteTarget(user);
    setDeleteOpen(true);
  };
  // Deleted users are hidden unless asked for (the API always returns them).
  const [showDeleted, setShowDeleted] = useState(false);
  const visibleUsers = data?.users.filter((user) => showDeleted || user.deletedAt === null) ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Users</h1>
        <div className="flex items-center gap-4">
          <Label className="font-normal">
            <Checkbox
              checked={showDeleted}
              onCheckedChange={(checked) => setShowDeleted(checked)}
            />
            Show deleted users
          </Label>
          <Button onClick={() => openDialog({ type: 'create' })}>
            <PlusIcon />
            New user
          </Button>
        </div>
      </div>
      {isPending && <LoadingStatus label="Loading users…" />}

      {isError ? (
        <Alert variant="destructive">
          <AlertDescription>Could not load users: {error.message}</AlertDescription>
        </Alert>
      ) : (
        <Table aria-busy={isPending}>
          <TableCaption className="sr-only">Users</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Updated</TableHead>
              <TableHead className="text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isPending ? (
              Array.from({ length: SKELETON_ROWS }, (_, i) => (
                <TableRow key={i} aria-hidden="true">
                  <TableCell>
                    <Skeleton className="h-4 w-28" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-44" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-5 w-14 rounded-full" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-36" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-36" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="ml-auto h-7 w-36" />
                  </TableCell>
                </TableRow>
              ))
            ) : visibleUsers.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-muted-foreground">
                  {data.users.length === 0 ? 'No users yet.' : 'No active users.'}
                </TableCell>
              </TableRow>
            ) : (
              visibleUsers.map((user) => {
                const deleted = user.deletedAt !== null;
                return (
                  <TableRow key={user.id} className={deleted ? 'text-muted-foreground' : undefined}>
                    <TableCell className="font-medium">
                      <span className="inline-flex items-center gap-2">
                        {user.name}
                        {deleted && <Badge variant="outline">Deleted</Badge>}
                      </span>
                    </TableCell>
                    <TableCell>{user.email}</TableCell>
                    <TableCell>
                      <Badge variant={user.role === Role.Admin ? 'default' : 'secondary'}>
                        {roleLabel[user.role]}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <time dateTime={user.createdAt}>
                        {dateTimeFormat.format(new Date(user.createdAt))}
                      </time>
                    </TableCell>
                    <TableCell>
                      <time dateTime={user.updatedAt}>
                        {dateTimeFormat.format(new Date(user.updatedAt))}
                      </time>
                    </TableCell>
                    <TableCell className="text-right">
                      {/* Deleted users are read-only; admins can't be deleted. */}
                      {!deleted && (
                        <div className="inline-flex gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={`Edit ${user.name}`}
                            onClick={() => openDialog({ type: 'edit', user })}
                          >
                            <PencilIcon />
                            Edit
                          </Button>
                          {user.role !== Role.Admin && (
                            <Button
                              variant="destructive"
                              size="sm"
                              aria-label={`Delete ${user.name}`}
                              onClick={() => confirmDelete(user)}
                            >
                              <Trash2Icon />
                              Delete
                            </Button>
                          )}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      )}

      <UserDialog open={dialogOpen} mode={dialogMode} onOpenChange={setDialogOpen} />
      <DeleteUserDialog open={deleteOpen} user={deleteTarget} onOpenChange={setDeleteOpen} />
    </div>
  );
}
