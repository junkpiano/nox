/**
 * Splitting a post into the parts that are not text.
 *
 * A note's content is a single string with references buried in it: links,
 * `nostr:npub…` mentions, `nostr:nevent…` quotes. The web app finds them while
 * building HTML, which is 2,300 lines of DOM work the phone cannot use - so
 * what is shared is the finding, and each build renders the result its own way.
 *
 * Everything here is pure and takes no view on presentation. A segment says
 * what a run of characters *is*; whether that becomes an anchor, a Pressable
 * or a preview card is the caller's business.
 *
 * Only `nostr:`-prefixed references are recognised, which is what the web app
 * does. A bare npub in prose is usually somebody quoting a key, not linking to
 * one, and turning every mention of a key into a link makes a post about keys
 * unreadable.
 */

import { nip19 } from 'nostr-tools';
import type { PubkeyHex } from '../../types/nostr';
import { SHORTCODE_IN_TEXT } from './custom-emoji.js';
import { classifyMediaUrl, type MediaKind } from './media-type.js';

export type ContentSegment =
  | { kind: 'text'; text: string }
  | {
      kind: 'url';
      text: string;
      url: string;
      /** Set when the extension names a picture or a video. */
      media: MediaKind | null;
    }
  /** A person. `pubkey` is null when the identifier will not decode. */
  | { kind: 'mention'; text: string; pubkey: PubkeyHex | null }
  /**
   * A quoted note. `eventId` is null when the identifier will not decode.
   * `relays` are the hints an `nevent` carries - where the author says the
   * note lives, which for a note that lives nowhere else is the only way
   * to find it. A bare `note` has none.
   */
  | { kind: 'event'; text: string; eventId: string | null; relays: string[] }
  /** A hashtag. `tag` is the word without the `#`, lowercased, as NIP-12 `t`. */
  | { kind: 'hashtag'; text: string; tag: string }
  /**
   * A custom emoji (NIP-30): `:shortcode:` that one of the event's `emoji`
   * tags gives a picture for. A shortcode with no tag stays text.
   */
  | { kind: 'emoji'; text: string; shortcode: string; url: string };

/** Shortcodes to pictures, as `readEmojiTags` reads them off an event. */
export type EmojiMap = ReadonlyMap<string, string>;

/**
 * One pass, so the parts cannot overlap or be found twice.
 *
 * Ordered by how specific each pattern is: a `nostr:` reference is matched
 * before a bare URL, because `nostr:` is a scheme and a naive URL pattern that
 * ran first would have to know to leave it alone.
 */
const PATTERN =
  /nostr:(npub1[0-9a-z]+|nprofile1[0-9a-z]+|note1[0-9a-z]+|nevent1[0-9a-z]+|naddr1[0-9a-z]+)|(https?:\/\/[^\s<]+)|(?:^|[^\p{L}\p{N}_/])#([\p{L}\p{N}_]+)/giu;

/**
 * Where an `naddr` opens. nox has no screen for addressable events - articles,
 * app handlers, calendars - so they go to a viewer that has one, rather than
 * staying text nobody can follow.
 */
export function naddrViewerUrl(naddr: string): string {
  return `https://njump.me/${naddr.toLowerCase()}`;
}

/** Trailing punctuation is sentence, not URL. */
function trimUrlTail(url: string): string {
  let end: number = url.length;
  while (end > 0) {
    const character: string = url[end - 1] ?? '';
    if (!'.,;:!?)]}"\''.includes(character)) {
      break;
    }
    // A closing bracket is only punctuation when nothing opened it inside the
    // URL - "…/wiki/Foo_(bar)" is a real link and losing its tail breaks it.
    if (character === ')' && url.slice(0, end).includes('(')) {
      break;
    }
    if (character === ']' && url.slice(0, end).includes('[')) {
      break;
    }
    end -= 1;
  }
  return url.slice(0, end);
}

function decodeMention(identifier: string): PubkeyHex | null {
  try {
    const decoded = nip19.decode(identifier.toLowerCase());
    if (decoded.type === 'npub') {
      return decoded.data as PubkeyHex;
    }
    if (decoded.type === 'nprofile') {
      return (decoded.data as { pubkey: string }).pubkey as PubkeyHex;
    }
  } catch {
    // Somebody's typo, or an identifier from a spec this build predates.
  }
  return null;
}

function decodeEvent(
  identifier: string,
): { id: string; relays: string[]; author: string | null } | null {
  try {
    const decoded = nip19.decode(identifier.toLowerCase());
    if (decoded.type === 'note') {
      return { id: decoded.data as string, relays: [], author: null };
    }
    if (decoded.type === 'nevent') {
      const data = decoded.data as {
        id: string;
        relays?: string[];
        author?: string;
      };
      // Only relay URLs. A hint is a string the author chose, and it is
      // about to be connected to.
      const relays: string[] = (data.relays ?? []).filter(
        (relay: string): boolean => /^wss?:\/\//i.test(relay),
      );
      return { id: data.id, relays, author: data.author ?? null };
    }
  } catch {
    // As above.
  }
  return null;
}

/**
 * Splits `content` into segments, in order, covering every character.
 *
 * Concatenating every segment's `text` returns the original string. That is
 * worth relying on: it means a renderer cannot silently drop part of what
 * somebody wrote by failing to handle a kind.
 */
/**
 * The shortcodes in a line that is only a line: a name, a label.
 *
 * Not `parseContentSegments`: that one finds URLs and mentions first and
 * leaves their insides alone, which is right for a body and wrong here,
 * where a name that looks like a link is still just a name.
 */
export function parseEmojiSegments(
  text: string,
  emoji?: EmojiMap,
): ContentSegment[] {
  return withCustomEmoji([{ kind: 'text', text }], emoji);
}

/**
 * The hashtags a post declares: its `t` tags, lowercased as NIP-12 indexes
 * them. A client that supports hashtags writes one for each it sees.
 */
export function readTopicTags(tags: string[][]): Set<string> {
  const topics: Set<string> = new Set();
  for (const tag of tags) {
    // Without its `#`, as the NIP has it; some clients keep the mark.
    const topic: string =
      tag[0] === 't' && typeof tag[1] === 'string'
        ? tag[1].replace(/^#/, '').toLowerCase()
        : '';
    if (topic) topics.add(topic);
  }
  return topics;
}

/**
 * `topics` are the hashtags the post declares (`readTopicTags`). A number
 * on its own becomes a hashtag only when it is one of them.
 */
/**
 * What `parseReferences` asks of a topic list: whether it holds a tag, and,
 * when it can say, which tags it holds.
 */
type Topics = { has(tag: string): boolean; values?(): Iterable<string> };

/**
 * The longest declared topic that `rest` (the text after a `#`) starts with
 * and that ends where a word does, if it is longer than `typed`. A symbol
 * such as `×` ends a hashtag, but a `t` tag of `ねこ×いぬ` says the
 * author meant all of it.
 */
function declaredHashtag(rest: string, typed: string, topics?: Topics): string {
  let best: string = typed;
  for (const topic of topics?.values?.() ?? []) {
    if (topic.length <= best.length || /\s/u.test(topic)) continue;
    const head: string = rest.slice(0, topic.length);
    const next: string = rest.charAt(topic.length);
    if (head.toLowerCase() === topic && !/[\p{L}\p{N}_]/u.test(next)) {
      best = head;
    }
  }
  return best;
}

/**
 * The tags a post should carry for what is written in it.
 *
 * A `t` for every hashtag the writer typed, numbers included: writing one is
 * saying it is a topic, and the tag is what lets a client find the post
 * under it. A `q` (NIP-18) for every `nostr:note…` / `nostr:nevent…`
 * reference, so a note quoted by hand is a quote to every client, the same
 * as one quoted with the button. Tags already present are kept and not
 * repeated.
 */
export function withContentTags(content: string, tags: string[][]): string[][] {
  const topics: Set<string> = readTopicTags(tags);
  const quoted: Set<string> = new Set(
    tags
      .filter((tag: string[]): boolean => tag[0] === 'q')
      .map((tag: string[]): string => tag[1] ?? ''),
  );
  const added: string[][] = [];
  for (const segment of parseReferences(content, {
    has: (): boolean => true,
  })) {
    if (segment.kind === 'hashtag' && !topics.has(segment.tag)) {
      topics.add(segment.tag);
      added.push(['t', segment.tag]);
    }
    if (segment.kind === 'event' && segment.eventId) {
      const ref = decodeEvent(segment.text.replace(/^nostr:/i, ''));
      // A 32-byte id, as NIP-19 has it: a malformed note decodes to less.
      if (ref && /^[0-9a-f]{64}$/.test(ref.id) && !quoted.has(ref.id)) {
        quoted.add(ref.id);
        added.push([
          'q',
          ref.id,
          ref.relays[0] ?? '',
          ...(ref.author && /^[0-9a-f]{64}$/.test(ref.author)
            ? [ref.author]
            : []),
        ]);
      }
    }
  }
  return [...tags, ...added];
}

export function parseContentSegments(
  content: string,
  emoji?: EmojiMap,
  topics?: ReadonlySet<string>,
): ContentSegment[] {
  return withCustomEmoji(parseReferences(content, topics), emoji);
}

/**
 * The `:shortcode:` runs in the text segments, where the event gave them a
 * picture. Done after the references are found, so a shortcode inside a URL
 * is left to the URL.
 */
function withCustomEmoji(
  segments: ContentSegment[],
  emoji: EmojiMap | undefined,
): ContentSegment[] {
  if (!emoji || emoji.size === 0) {
    return segments;
  }
  const out: ContentSegment[] = [];
  for (const segment of segments) {
    if (segment.kind !== 'text') {
      out.push(segment);
      continue;
    }
    const text: string = segment.text;
    let cursor: number = 0;
    SHORTCODE_IN_TEXT.lastIndex = 0;
    let match: RegExpExecArray | null = SHORTCODE_IN_TEXT.exec(text);
    while (match !== null) {
      const shortcode: string = match[1] ?? '';
      const url: string | undefined = emoji.get(shortcode.toLowerCase());
      if (url === undefined) {
        // ":a:b:" with only b known: the closing colon of the unknown one
        // is the opening colon of the next, so look again from there.
        SHORTCODE_IN_TEXT.lastIndex = match.index + 1;
      } else {
        if (match.index > cursor) {
          out.push({ kind: 'text', text: text.slice(cursor, match.index) });
        }
        out.push({ kind: 'emoji', text: match[0], shortcode, url });
        cursor = match.index + match[0].length;
      }
      match = SHORTCODE_IN_TEXT.exec(text);
    }
    if (cursor < text.length) {
      out.push({ kind: 'text', text: text.slice(cursor) });
    }
  }
  return out;
}

function parseReferences(content: string, topics?: Topics): ContentSegment[] {
  if (!content) {
    return [];
  }

  const segments: ContentSegment[] = [];
  let cursor: number = 0;

  PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null = PATTERN.exec(content);
  while (match !== null) {
    const [whole, reference, rawUrl, typedHashtag] = match;
    const start: number = match.index;

    if (reference !== undefined) {
      if (start > cursor) {
        segments.push({ kind: 'text', text: content.slice(cursor, start) });
      }
      const lower: string = reference.toLowerCase();
      if (lower.startsWith('npub1') || lower.startsWith('nprofile1')) {
        segments.push({
          kind: 'mention',
          text: whole,
          pubkey: decodeMention(reference),
        });
      } else if (lower.startsWith('naddr1')) {
        segments.push({
          kind: 'url',
          text: whole,
          url: naddrViewerUrl(lower),
          media: null,
        });
      } else {
        const quoted = decodeEvent(reference);
        segments.push({
          kind: 'event',
          text: whole,
          eventId: quoted?.id ?? null,
          relays: quoted?.relays ?? [],
        });
      }
      cursor = start + whole.length;
    } else if (rawUrl !== undefined) {
      const url: string = trimUrlTail(rawUrl);
      if (url.length > 0) {
        if (start > cursor) {
          segments.push({ kind: 'text', text: content.slice(cursor, start) });
        }
        segments.push({
          kind: 'url',
          text: url,
          url,
          media: classifyMediaUrl(url),
        });
        cursor = start + url.length;
        // The trimmed tail is text, and the next search resumes from it.
        PATTERN.lastIndex = cursor;
      }
    }

    if (typedHashtag !== undefined) {
      // The pattern consumes the character before the `#` so a URL fragment
      // or a word ending in one is not a tag. That character is text.
      const hashStart: number = start + whole.indexOf('#');
      const hashtag: string = declaredHashtag(
        content.slice(hashStart + 1),
        typedHashtag,
        topics,
      );
      // A tag needs a letter in it, or the post's own `t` tag saying it is
      // one. "#695" in a Wordle score is a number somebody wrote, and
      // linking it sends the reader to an empty search; "#733" that the
      // author tagged is a topic. A rejected one leaves the cursor alone, so
      // its characters are picked up as text by whatever comes next.
      if (/\p{L}/u.test(hashtag) || topics?.has(hashtag.toLowerCase())) {
        if (hashStart > cursor) {
          segments.push({
            kind: 'text',
            text: content.slice(cursor, hashStart),
          });
        }
        segments.push({
          kind: 'hashtag',
          text: `#${hashtag}`,
          tag: hashtag.toLowerCase(),
        });
        cursor = hashStart + hashtag.length + 1;
      }
      PATTERN.lastIndex = hashStart + hashtag.length + 1;
    }

    match = PATTERN.exec(content);
  }

  if (cursor < content.length) {
    segments.push({ kind: 'text', text: content.slice(cursor) });
  }

  return segments;
}

export interface PartitionedContent {
  /** Everything that reads as prose, in order, media links removed. */
  segments: ContentSegment[];
  /** The pictures and videos, in the order they appeared. */
  media: Array<{ url: string; kind: MediaKind }>;
  /**
   * Quoted notes, deduplicated by id, each with the relay hints it came
   * with.
   *
   * Pulled out of the prose the way media is: a quote is a card under the
   * post, not thirty characters of bech32 in the middle of a sentence. An
   * undecodable reference stays in the text, where it renders as itself.
   */
  quotes: Array<{ id: string; relays: string[] }>;
}

/**
 * Separates the media from the sentence.
 *
 * A picture belongs under the post, not in the middle of a line as forty
 * characters of URL - which is what a phone was showing, because a `<Text>`
 * cannot hold an image and nothing had pulled the two apart. Whitespace left
 * behind by a removed link is collapsed so the text does not end in a gap
 * where a URL used to be.
 */
export function partitionContent(
  content: string,
  emoji?: EmojiMap,
): PartitionedContent {
  const all: ContentSegment[] = parseContentSegments(content, emoji);
  const media: Array<{ url: string; kind: MediaKind }> = [];
  const quotes: Array<{ id: string; relays: string[] }> = [];
  const segments: ContentSegment[] = [];

  for (const segment of all) {
    if (segment.kind === 'url' && segment.media) {
      media.push({ url: segment.url, kind: segment.media });
      continue;
    }
    if (segment.kind === 'event' && segment.eventId) {
      const id: string = segment.eventId;
      const known = quotes.find((quote) => quote.id === id);
      if (known) {
        // The same note twice, perhaps once as `note` and once as `nevent`:
        // one card, with every hint either mention gave.
        for (const relay of segment.relays) {
          if (!known.relays.includes(relay)) known.relays.push(relay);
        }
      } else {
        quotes.push({ id, relays: [...segment.relays] });
      }
      continue;
    }
    segments.push(segment);
  }

  // Trailing and doubled whitespace, once the links are gone.
  const text: string = segments
    .map((segment: ContentSegment): string => segment.text)
    .join('');
  if (text.trim().length === 0) {
    return { segments: [], media, quotes };
  }

  return { segments, media, quotes };
}

/** A short, safe label for a mention or a quote. */
export function shortIdentifier(identifier: string): string {
  const bare: string = identifier.replace(/^nostr:/i, '');
  return bare.length > 14 ? `${bare.slice(0, 12)}…` : bare;
}
