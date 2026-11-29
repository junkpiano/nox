import type { NostrEvent } from '../../types/nostr';
import { quoteContent } from './quote.js';

/**
 * A post's text: the words, then the image URL, each on its own line, then the
 * quoted post. The web and phone composers both write it this way.
 */
export function postContent(
  text: string,
  imageUrl: string | null,
  quoted: NostrEvent | null,
): string {
  const parts: string[] = [text, imageUrl ?? ''];
  return quoted
    ? quoteContent(parts, quoted)
    : parts.filter((part: string): boolean => part.length > 0).join('\n\n');
}
