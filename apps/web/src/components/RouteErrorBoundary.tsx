import { useEffect } from 'react';
import { useRouteError } from 'react-router';
import * as Sentry from '@sentry/react';
import { CircleAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { TextLink } from '@/components/TextLink';

/**
 * The router's error boundary (`errorElement` on the top-level routes): reports the error to
 * Sentry — without it React Router would swallow render errors in production — and shows a
 * way back instead of a blank page.
 */
export function RouteErrorBoundary() {
  const error = useRouteError();

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <main className="mx-auto flex max-w-lg flex-col gap-4 p-6">
      <Alert variant="destructive">
        <CircleAlert />
        <AlertTitle>Something went wrong</AlertTitle>
        <AlertDescription>
          This page hit an unexpected error. It has been reported. Try again, or go back to the
          dashboard.
        </AlertDescription>
      </Alert>
      <TextLink to="/" reloadDocument className="text-base">
        Go to the dashboard
      </TextLink>
    </main>
  );
}
