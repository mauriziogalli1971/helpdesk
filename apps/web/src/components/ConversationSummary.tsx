import { RefreshCw, Sparkles } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { LoadingStatus } from '@/components/PageSkeleton';
import { useConversationSummary } from '@/hooks/use-tickets';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * AI summary of a ticket's conversation, above the thread. Generated each time the page
 * opens; "Regenerate" asks for a new one (the old text stays, dimmed, until it arrives).
 * Without an OpenAI key on the server (503) it just says summaries aren't configured.
 */
export function ConversationSummary({ ticketId }: { ticketId: number }) {
  const {
    data: summary,
    error,
    isPending,
    isFetching,
    refetch,
  } = useConversationSummary(String(ticketId));
  const notConfigured = error instanceof ApiError && error.status === 503;

  return (
    <section aria-labelledby="summary-heading">
      {/* Accent border + tint: the first thing to read on the page. */}
      <Card className="border-l-4 border-ai bg-ai/10 ring-ai/25">
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <h2 id="summary-heading" className="flex items-center gap-2 text-xl font-semibold">
            <Sparkles aria-hidden="true" className="size-5 text-ai" />
            AI summary
          </h2>
          {!notConfigured && (
            <Button
              variant="outline"
              className="bg-background"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              <RefreshCw aria-hidden="true" className={cn(isFetching && 'animate-spin')} />
              Regenerate
            </Button>
          )}
        </CardHeader>
        <CardContent aria-busy={isFetching} className="flex flex-col gap-2">
          {isFetching && <LoadingStatus label="Summarizing conversation…" />}
          {notConfigured ? (
            <p className="text-base text-muted-foreground">AI summaries are not configured.</p>
          ) : error && !isFetching ? (
            <Alert variant="destructive">
              <AlertDescription>
                Could not summarize the conversation: {error.message}
              </AlertDescription>
            </Alert>
          ) : isPending || summary === undefined ? (
            <div aria-hidden="true" className="flex flex-col gap-2">
              <Skeleton className="h-6 w-full" />
              <Skeleton className="h-6 w-full" />
              <Skeleton className="h-6 w-2/3" />
            </div>
          ) : (
            <>
              <p
                className={cn(
                  'text-lg leading-relaxed break-words whitespace-pre-wrap transition-opacity',
                  isFetching && 'opacity-50',
                )}
              >
                {summary}
              </p>
              <p className="text-sm text-muted-foreground">
                AI-generated — check the messages for details.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
