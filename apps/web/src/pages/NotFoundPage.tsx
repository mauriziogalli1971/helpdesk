import { TextLink } from '@/components/TextLink';

export function NotFoundPage() {
  return (
    <main className="mx-auto flex max-w-lg flex-col gap-3 p-10">
      <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
      <p className="text-muted-foreground">This address doesn't match any page in Helpdesk.</p>
      <TextLink to="/" className="w-fit text-primary">
        Go to the dashboard
      </TextLink>
    </main>
  );
}
