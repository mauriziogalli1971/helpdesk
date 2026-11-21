import { useId, type ComponentProps } from 'react';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  createUserSchema,
  Role,
  updateUserSchema,
  type UpdateUserInput,
  type UserSummary,
} from '@ticket/shared';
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
import { useCreateUser, useUpdateUser } from '@/hooks/use-users';

/** What the user dialog is doing: creating an agent or editing an existing user. */
export type UserDialogMode = { type: 'create' } | { type: 'edit'; user: UserSummary };

interface UserFormValues {
  name: string;
  email: string;
  password: string;
  role: Role;
}

const roleItems = [
  { label: 'Admin', value: Role.Admin },
  { label: 'Agent', value: Role.Agent },
];

const copy = {
  create: {
    title: 'New user',
    description: () => 'The user is created as an agent and can sign in right away.',
    passwordLabel: 'Password',
    passwordHint: undefined,
    submit: 'Create user',
    pending: 'Creating…',
  },
  edit: {
    title: 'Edit user',
    description: (name: string) =>
      `Update ${name}'s details. Setting a new password signs them out everywhere.`,
    passwordLabel: 'New password',
    passwordHint: 'Leave blank to keep the current password.',
    submit: 'Save changes',
    pending: 'Saving…',
  },
} as const;

// Create: role is not part of the schema (new users are always agents) and is stripped.
const resolvers = {
  create: zodResolver(createUserSchema) as unknown as Resolver<UserFormValues>,
  edit: zodResolver(updateUserSchema) as unknown as Resolver<UserFormValues>,
};

const initialValues = (mode: UserDialogMode): UserFormValues =>
  mode.type === 'edit'
    ? { name: mode.user.name, email: mode.user.email, password: '', role: mode.user.role }
    : { name: '', email: '', password: '', role: Role.Agent };

interface UserDialogProps {
  open: boolean;
  mode: UserDialogMode;
  onOpenChange: (open: boolean) => void;
}

/**
 * Modal form to create a user or edit one, depending on `mode`. Controlled by
 * the page, which opens it from the "New user" button or a row's "Edit" button.
 */
export function UserDialog({ open, mode, onOpenChange }: UserDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* Keyed + unmounted on close: every opening starts with a fresh form and mutation. */}
        <UserDialogBody
          key={mode.type === 'edit' ? `edit-${mode.user.id}` : 'create'}
          mode={mode}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function UserDialogBody({ mode, onDone }: { mode: UserDialogMode; onDone: () => void }) {
  const text = copy[mode.type];
  const createUser = useCreateUser();
  const updateUser = useUpdateUser();
  const mutation = mode.type === 'create' ? createUser : updateUser;
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<UserFormValues>({
    resolver: resolvers[mode.type],
    defaultValues: initialValues(mode),
  });

  const onSubmit = ({ name, email, password, role }: UserFormValues) => {
    if (mode.type === 'create') {
      createUser.mutate({ name, email, password }, { onSuccess: onDone });
      return;
    }
    // A blank password means "keep the current one": don't send it.
    const input: UpdateUserInput = password
      ? { name, email, role, password }
      : { name, email, role };
    updateUser.mutate({ id: mode.user.id, input }, { onSuccess: onDone });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{text.title}</DialogTitle>
        <DialogDescription>
          {text.description(mode.type === 'edit' ? mode.user.name : '')}
        </DialogDescription>
      </DialogHeader>

      <form id="user-form" onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-4">
        {mutation.isError && (
          <Alert variant="destructive">
            <AlertDescription>{mutation.error.message}</AlertDescription>
          </Alert>
        )}

        <TextField
          label="Name"
          autoComplete="off"
          error={errors.name?.message}
          {...register('name')}
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="off"
          error={errors.email?.message}
          {...register('email')}
        />

        {mode.type === 'edit' && (
          <div className="grid gap-2">
            <Label htmlFor="user-form-role">Role</Label>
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
                  <SelectTrigger id="user-form-role" className="w-full">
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
        )}

        <TextField
          label={text.passwordLabel}
          type="password"
          autoComplete="new-password"
          hint={text.passwordHint}
          error={errors.password?.message}
          {...register('password')}
        />
      </form>

      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" form="user-form" disabled={mutation.isPending}>
          {mutation.isPending ? text.pending : text.submit}
        </Button>
      </DialogFooter>
    </>
  );
}

interface TextFieldProps extends ComponentProps<typeof Input> {
  label: string;
  hint?: string;
  error?: string;
}

/** Labelled input with an optional hint and a field error wired up via aria-describedby. */
function TextField({ label, hint, error, ...inputProps }: TextFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} aria-invalid={!!error} aria-describedby={describedBy} {...inputProps} />
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
