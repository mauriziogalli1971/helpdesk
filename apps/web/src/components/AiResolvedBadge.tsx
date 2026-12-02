import { Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

/**
 * Marks a ticket the AI answered from the knowledge base and resolved. `compact` (ticket list)
 * shows just "AI"; the accessible name is always "Resolved by AI".
 */
export function AiResolvedBadge({ compact = false }: { compact?: boolean }) {
  return (
    <Badge
      className="bg-ai/10 text-ai"
      aria-label={compact ? 'Resolved by AI' : undefined}
      title={compact ? 'Resolved by AI' : undefined}
    >
      <Sparkles aria-hidden="true" data-icon="inline-start" />
      {compact ? 'AI' : 'Resolved by AI'}
    </Badge>
  );
}
