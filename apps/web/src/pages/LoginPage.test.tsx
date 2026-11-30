import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { renderWithRouter } from '@/test/render';
import { LoginPage } from './LoginPage';

// Better Auth's client isn't plain `fetch`, so the session hook and `signIn.email` are stubbed.
type SignInResult = { error: { status: number; message?: string } | null };
const auth = vi.hoisted(() => ({
  session: null as null | { user: { name: string } },
  isPending: false,
  signInEmail: vi.fn<(values: unknown) => Promise<SignInResult>>(),
}));
vi.mock('@/lib/auth-client', () => ({
  useSession: () => ({ data: auth.session, isPending: auth.isPending }),
  signIn: { email: (values: unknown) => auth.signInEmail(values) },
}));

beforeEach(() => {
  auth.session = null;
  auth.isPending = false;
  auth.signInEmail.mockReset();
  auth.signInEmail.mockResolvedValue({ error: null });
});

function renderLogin() {
  return renderWithRouter(
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<h1>Dashboard</h1>} />
    </Routes>,
    { initialEntries: ['/login'] },
  );
}

const emailInput = () => screen.getByLabelText('Email');
const passwordInput = () => screen.getByLabelText('Password');
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

function fillIn(email: string, password: string) {
  fireEvent.change(emailInput(), { target: { value: email } });
  fireEvent.change(passwordInput(), { target: { value: password } });
}

describe('LoginPage', () => {
  it('renders an empty form with "Remember me" unchecked', () => {
    renderLogin();

    expect(emailInput()).toHaveValue('');
    expect(passwordInput()).toHaveValue('');
    expect(passwordInput()).toHaveAttribute('type', 'password');
    expect(screen.getByRole('checkbox', { name: 'Remember me' })).not.toBeChecked();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('toggles the password visibility', () => {
    renderLogin();

    const toggle = screen.getByRole('button', { name: 'Show password' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);

    expect(passwordInput()).toHaveAttribute('type', 'text');
    const hide = screen.getByRole('button', { name: 'Hide password' });
    expect(hide).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(hide);
    expect(passwordInput()).toHaveAttribute('type', 'password');
  });

  it('requires an email and a password without calling the server', async () => {
    renderLogin();

    submit();

    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(emailInput()).toHaveAttribute('aria-invalid', 'true');
    expect(passwordInput()).toHaveAttribute('aria-invalid', 'true');
    expect(auth.signInEmail).not.toHaveBeenCalled();
  });

  it('rejects a malformed email without calling the server', async () => {
    renderLogin();
    fillIn('not-an-email', 'password123');

    submit();

    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.queryByText('Password is required')).not.toBeInTheDocument();
    expect(passwordInput()).toHaveAttribute('aria-invalid', 'false');
    expect(auth.signInEmail).not.toHaveBeenCalled();
  });

  it('requires a password when the email is valid', async () => {
    renderLogin();
    fillIn('admin@example.com', '');

    submit();

    expect(await screen.findByText('Password is required')).toBeInTheDocument();
    expect(screen.queryByText('Enter a valid email address')).not.toBeInTheDocument();
    expect(auth.signInEmail).not.toHaveBeenCalled();
  });

  it('clears a field error once the value is corrected', async () => {
    renderLogin();
    fillIn('bad', 'password123');
    submit();
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();

    fireEvent.change(emailInput(), { target: { value: 'admin@example.com' } });

    await waitFor(() =>
      expect(screen.queryByText('Enter a valid email address')).not.toBeInTheDocument(),
    );
    expect(emailInput()).toHaveAttribute('aria-invalid', 'false');
  });

  it('signs in with the form values, including "Remember me", and goes to the dashboard', async () => {
    renderLogin();
    fillIn('admin@example.com', 'password123');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Remember me' }));

    submit();

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(auth.signInEmail).toHaveBeenCalledWith({
      email: 'admin@example.com',
      password: 'password123',
      rememberMe: true,
    });
  });

  it('shows "Invalid email or password" for a 401, then clears it after a successful sign-in', async () => {
    auth.signInEmail.mockResolvedValueOnce({ error: { status: 401, message: 'Unauthorized' } });
    renderLogin();
    fillIn('admin@example.com', 'wrong');

    submit();

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    fireEvent.change(passwordInput(), { target: { value: 'password123' } });
    submit();
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it("shows the server's message for other errors, or a generic one without a message", async () => {
    auth.signInEmail
      .mockResolvedValueOnce({ error: { status: 429, message: 'Too many requests' } })
      .mockResolvedValueOnce({ error: { status: 500 } });
    renderLogin();
    fillIn('admin@example.com', 'password123');

    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests');

    submit();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Sign in failed'));
    expect(screen.queryByRole('heading', { name: 'Dashboard' })).not.toBeInTheDocument();
  });

  it('disables the submit button while signing in', async () => {
    auth.signInEmail.mockReturnValue(new Promise<SignInResult>(() => {}));
    renderLogin();
    fillIn('admin@example.com', 'password123');

    submit();

    expect(await screen.findByRole('button', { name: 'Signing in…' })).toBeDisabled();
  });

  it('redirects to the dashboard when already signed in', () => {
    auth.session = { user: { name: 'Admin' } };

    renderLogin();

    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
  });
});
