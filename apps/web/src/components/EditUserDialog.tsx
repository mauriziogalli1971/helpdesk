import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { PencilIcon } from 'lucide-react';
import { Role, updateUserSchema, type UpdateUserInput, type UserSummary } from '@ticket/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useUpdateUser } from '@/hooks/use-users';

const roleItems = [
  { label: 'Admin', value: Role.Admin },
  { label: 'Agent', value: Role.Agent },
];

const valuesFor = (user: UserSummary): UpdateUserInput => ({
  name: user.name,
  email: user.email,
  role: user.role,
  password: '',
});

/** Row "Edit" button + modal form prefilled with the user's data. */
export function EditUserDialog({ user }: { user: UserSummary }) {
  const [open, setOpen] = useState(false);
  const updateUser = useUpdateUser();
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<UpdateUserInput>({
    resolver: zodResolver(updateUserSchema),
    defaultValues: valuesFor(user),
  });

  const handleOpenChange = (next: boolean) => {
    // Opening: start from the latest data; closing: drop errors and edits.
    reset(valuesFor(user));
    updateUser.reset();
    setOpen(next);
  };

  const onSubmit = ({ password, ...rest }: UpdateUserInput) => {
    // A blank password means "keep the current one": don't send it.
    const input: UpdateUserInput = password ? { ...rest, password } : rest;
    updateUser.mutate({ id: user.id, input }, { onSuccess: () => handleOpenChange(false) });
  };

  const fieldId = (name: string) => `edit-user-${user.id}-${name}`;
  const formId = `edit-user-form-${user.id}`;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger
        render={<Button variant="outline" size="sm" aria-label={`Edit ${user.name}`} />}
      >
        <PencilIcon />
        Edit
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit user</DialogTitle>
          <DialogDescription>
            Update {user.name}'s details. Setting a new password signs them out everywhere.
          </DialogDescription>
        </DialogHeader>

        <form id={formId} onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-4">
          {updateUser.isError && (
            <Alert variant="destructive">
              <AlertDescription>{updateUser.error.message}</AlertDescription>
            </Alert>
          )}

          <div className="grid gap-2">
            <Label htmlFor={fieldId('name')}>Name</Label>
            <Input
              id={fieldId('name')}
              autoComplete="off"
              aria-invalid={!!errors.name}
              aria-describedby={errors.name ? fieldId('name-error') : undefined}
              {...register('name')}
            />
            {errors.name && (
              <p id={fieldId('name-error')} className="text-xs text-destructive">
                {errors.name.message}
              </p>
            )}
          </div>

          <div className="grid gap-2">
            <Label htmlFor={fieldId('email')}>Email</Label>
            <Input
              id={fieldId('email')}
              type="email"
              autoComplete="off"
              aria-invalid={!!errors.email}
              aria-describedby={errors.email ? fieldId('email-error') : undefined}
              {...register('email')}
            />
            {errors.email && (
              <p id={fieldId('email-error')} className="text-xs text-destructive">
                {errors.email.message}
              </p>
            )}
          </div>

          <div className="grid gap-2">
            <Label htmlFor={fieldId('role')}>Role</Label>
            <Controller
              name="role"
              control={control}
              render={({ field }) => (
                <Select
                  items={roleItems}
                  name={field.name}
                  value={field.value}
                  onValueChange={(value) => field.onChange(value)}
                >
                  <SelectTrigger id={fieldId('role')} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roleItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor={fieldId('password')}>New password</Label>
            <Input
              id={fieldId('password')}
              type="password"
              autoComplete="new-password"
              aria-invalid={!!errors.password}
              aria-describedby={
                errors.password
                  ? `${fieldId('password-hint')} ${fieldId('password-error')}`
                  : fieldId('password-hint')
              }
              {...register('password')}
            />
            <p id={fieldId('password-hint')} className="text-xs text-muted-foreground">
              Leave blank to keep the current password.
            </p>
            {errors.password && (
              <p id={fieldId('password-error')} className="text-xs text-destructive">
                {errors.password.message}
              </p>
            )}
          </div>
        </form>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button type="submit" form={formId} disabled={updateUser.isPending}>
            {updateUser.isPending ? 'Saving…' : 'Save changes'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
