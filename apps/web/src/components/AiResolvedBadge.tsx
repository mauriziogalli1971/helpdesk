import { Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

/**
 * Marks a ticket the AI answered from the knowledge base and resolved. `compact` (ticket list)
 * shows just the sparkles icon; the accessible name is always "Resolved by AI".
 */
export function AiResolvedBadge({ compact = false }: { compact?: boolean }) {
  return compact ? (
    <Badge
      className="bg-ai/10 px-1.5 text-ai"
      role="img"
      aria-label="Resolved by AI"
      title="Resolved by AI"
    >
      <Sparkles aria-hidden="true" />
    </Badge>
  ) : (
    <Badge className="bg-ai/10 text-ai">
      <Sparkles aria-hidden="true" data-icon="inline-start" />
      Resolved by AI
    </Badge>
  );
}
