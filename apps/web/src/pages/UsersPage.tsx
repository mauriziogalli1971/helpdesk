import { useState } from 'react';
import { PencilIcon, PlusIcon } from 'lucide-react';
import { Role } from '@ticket/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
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

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Users</h1>
        <Button onClick={() => openDialog({ type: 'create' })}>
          <PlusIcon />
          New user
        </Button>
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
                    <Skeleton className="ml-auto h-7 w-16" />
                  </TableCell>
                </TableRow>
              ))
            ) : data.users.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-muted-foreground">
                  No users yet.
                </TableCell>
              </TableRow>
            ) : (
              data.users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell className="font-medium">{user.name}</TableCell>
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
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Edit ${user.name}`}
                      onClick={() => openDialog({ type: 'edit', user })}
                    >
                      <PencilIcon />
                      Edit
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      )}

      <UserDialog open={dialogOpen} mode={dialogMode} onOpenChange={setDialogOpen} />
    </div>
  );
}
