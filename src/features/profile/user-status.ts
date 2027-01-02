import { verifySignature } from '../../common/event-filter.js';
import { signWithSession } from '../../common/signer.js';
/**
 * NIP-38 user status: the line someone puts under their name about right now.
 *
 * The whole value of a status is that it is current, so most of this file is
 * about deciding when to stop believing one. An `expiration` tag settles it
 * when there is one. There usually is not, and nobody remembers to clear a
 * status by hand, so age settles the rest: a six month old "back in five
 * minutes" is worse than showing nothing at all.
 *
 * Only the general status is read. NIP-38 also describes a `music` one, which
 * is a different thing with a different lifetime - it means "playing now" and
 * is stale in minutes rather than days - and mixing them under one line would
 * make both wrong.
 */

import type { NostrEvent, PubkeyHex } from '../../../types/nostr';
import { SHORTCODE_IN_TEXT } from '../../common/custom-emoji.js';
import {
  NoRelayAnsweredError,
  queryRelaysDetailed,
  type SubscriptionOpener,
} from '../../common/relay-query.js';

export const USER_STATUS_KIND: number = 30315;

/** The status this reads. NIP-38 also defines `music`, deliberately not read. */
const GENERAL: string = 'general';

/**
 * How long a status without an expiration is believed.
 *
 * Long enough that "on holiday until Friday" survives the week, short enough
 * that an abandoned status stops speaking for someone. There is nothing in the
 * NIP to derive this from; it is a judgement about how people use the field.
 */
const STALE_AFTER_SECONDS: number = 7 * 86_400;

/** One line under a name has room for a sentence, not a paragraph. */
const MAX_TEXT_LENGTH: number = 140;

/**
 * The shape a status is stored in, before signing.
 *
 * Separate from publishing so the decisions - which `d`, whether an
 * `expiration`, what empty means - can be read and tested without a relay or a
 * key in the room.
 */
export function buildUserStatusEvent(params: {
  pubkeyHex: PubkeyHex;
  text: string;
  expiresInSeconds: number | null;
  now: number;
  /** NIP-30 `emoji` tags to keep: those whose shortcode is still in the text. */
  emoji?: string[][];
}): Omit<NostrEvent, 'id' | 'sig'> {
  const emoji: string[][] = params.emoji ?? [];
  // Held to the same shape this client imposes on everyone else's status.
  // Publishing something Oboro would refuse to display would be strange.
  const content: string = clip(flatten(params.text), emoji);
  const tags: string[][] = [['d', GENERAL], ...emojiTagsFor(content, emoji)];
  if (params.expiresInSeconds !== null) {
    // Absolute, because a reader compares it against its own clock and has no
    // way to know when a duration started.
    tags.push(['expiration', String(params.now + params.expiresInSeconds)]);
  }

  return {
    kind: USER_STATUS_KIND,
    pubkey: params.pubkeyHex,
    created_at: params.now,
    tags,
    content,
  };
}

export interface UserStatus {
  text: string;
  /** A link the author attached, when they attached one worth following. */
  url: string | null;
  /**
   * When to stop believing it, as a unix time: the `expiration` the author
   * set, or the age limit counted from when they published. A reader that
   * keeps statuses around needs this, or it would keep them past that.
   */
  until: number;
  /**
   * The NIP-30 `emoji` tags for the shortcodes in `text`, as the author
   * wrote them. Absent when there are none. Each renderer reads them with its
   * own image rule, as it does a post's.
   */
  emoji?: string[][];
}

/**
 * The `emoji` tags among `tags` whose `:shortcode:` appears in `text`.
 *
 * A status keeps only the pictures its line uses: one the author removed
 * from the text while editing goes with it, rather than being republished
 * unseen.
 */
export function emojiTagsFor(text: string, tags: string[][]): string[][] {
  const used: Set<string> = new Set(
    Array.from(text.matchAll(SHORTCODE_IN_TEXT), (match): string =>
      (match[1] ?? '').toLowerCase(),
    ),
  );
  return tags.filter(
    (tag: string[]): boolean =>
      tag[0] === 'emoji' &&
      typeof tag[1] === 'string' &&
      typeof tag[2] === 'string' &&
      used.has(tag[1].toLowerCase()),
  );
}

/**
 * Cuts a status to one line's worth, without cutting a custom emoji in half.
 *
 * Half a `:shortcode:` is neither the picture nor a word, so a cut that would
 * land inside one that has a picture falls before it instead.
 */
function clip(text: string, emoji: string[][]): string {
  if (text.length <= MAX_TEXT_LENGTH) {
    return text;
  }
  const pictured: Set<string> = new Set(
    emoji
      .filter((tag: string[]): boolean => tag[0] === 'emoji')
      .map((tag: string[]): string => (tag[1] ?? '').toLowerCase()),
  );
  let end: number = MAX_TEXT_LENGTH;
  for (const match of text.matchAll(SHORTCODE_IN_TEXT)) {
    const start: number = match.index ?? 0;
    if (start >= end) break;
    const spansCut: boolean = start + match[0].length > end;
    if (spansCut && pictured.has((match[1] ?? '').toLowerCase())) {
      end = start;
      break;
    }
  }
  return text.slice(0, end).trimEnd();
}

function firstTagValue(event: NostrEvent, name: string): string | null {
  const tag: string[] | undefined = event.tags.find(
    (candidate: string[]): boolean => candidate[0] === name,
  );
  const value: unknown = tag?.[1];
  return typeof value === 'string' ? value : null;
}

/**
 * Collapses whitespace and drops control characters.
 *
 * The status sits on one line under a name, so a newline or a tab in it is
 * either a mistake or an attempt to take more room than the line. Written by
 * whoever published the event, so it is not trusted to be either short or
 * single-line.
 */
function flatten(text: string): string {
  return (
    text
      // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** Only a link a browser should follow. */
function readLink(event: NostrEvent): string | null {
  const raw: string | null = firstTagValue(event, 'r');
  if (!raw) {
    return null;
  }
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Returns the status worth showing, or null.
 *
 * `now` is passed in rather than read, so the staleness rule can be tested
 * without waiting a week.
 */
export function parseUserStatus(
  event: NostrEvent,
  now: number,
): UserStatus | null {
  if (event.kind !== USER_STATUS_KIND) {
    return null;
  }
  if (firstTagValue(event, 'd') !== GENERAL) {
    return null;
  }

  const expiration: string | null = firstTagValue(event, 'expiration');
  let until: number;
  if (expiration !== null) {
    until = Number.parseInt(expiration, 10);
    // An unreadable expiration is treated as expired: the author meant this to
    // stop being shown at some point, and we cannot tell when.
    if (!Number.isFinite(until)) {
      return null;
    }
  } else {
    until = event.created_at + STALE_AFTER_SECONDS;
  }
  if (until <= now) {
    return null;
  }

  // Clearing a status is publishing an empty one, so this is how a status
  // normally ends rather than a malformed event.
  const text: string = clip(flatten(event.content), event.tags);
  if (!text) {
    return null;
  }

  const status: UserStatus = { text, url: readLink(event), until };
  const emoji: string[][] = emojiTagsFor(text, event.tags);
  if (emoji.length > 0) {
    status.emoji = emoji;
  }
  return status;
}

/**
 * Reads someone's current status off the relays.
 *
 * Returns null when they have none, when theirs has expired, and when the
 * lookup fails - all of which render the same way on a profile, which is not
 * at all. A status is decoration there; a failure to fetch one is not worth
 * telling anyone about.
 */
export async function fetchUserStatus(params: {
  pubkeyHex: PubkeyHex;
  relays: string[];
}): Promise<UserStatus | null> {
  try {
    const statuses = await fetchUserStatuses({
      pubkeys: [params.pubkeyHex],
      relays: params.relays,
    });
    return statuses.get(params.pubkeyHex) ?? null;
  } catch {
    return null;
  }
}

/**
 * The statuses worth believing among what the relays sent.
 *
 * A relay is asked for these people's statuses, but what it sends is
 * whatever it chooses to. Each event is held to its own signature, and to
 * being from one of the people asked about - a status that says it is
 * someone's must be one they signed, or anybody could put words under
 * anybody's name. The newest per person wins, and only the general one is
 * read; a relay that ignores the `#d` filter sends the music one too.
 */
export function collectUserStatuses(
  authors: PubkeyHex[],
  events: NostrEvent[],
  now: number,
): Map<PubkeyHex, UserStatus> {
  const wanted: Set<PubkeyHex> = new Set(authors);
  const newest: Map<PubkeyHex, NostrEvent> = new Map();
  for (const event of events) {
    if (event?.kind !== USER_STATUS_KIND) continue;
    const author = event.pubkey as PubkeyHex;
    if (!wanted.has(author)) continue;
    if (firstTagValue(event, 'd') !== GENERAL) continue;
    if (!genuine(event)) continue;
    const held: NostrEvent | undefined = newest.get(author);
    if (!held || newerThan(event, held)) {
      newest.set(author, event);
    }
  }

  const result: Map<PubkeyHex, UserStatus> = new Map();
  for (const [author, event] of newest) {
    const status: UserStatus | null = parseUserStatus(event, now);
    if (status) {
      result.set(author, status);
    }
  }
  return result;
}

/**
 * Which of two revisions is current.
 *
 * Later `created_at` wins. For the same second, NIP-01 says the one with
 * the lexically smaller id is the one to keep - so every client that reads
 * the same two events agrees, whichever relay delivered which first.
 */
function newerThan(candidate: NostrEvent, held: NostrEvent): boolean {
  if (candidate.created_at !== held.created_at) {
    return candidate.created_at > held.created_at;
  }
  return candidate.id < held.id;
}

function genuine(event: NostrEvent): boolean {
  try {
    return verifySignature(event);
  } catch {
    return false;
  }
}

/**
 * Reads statuses for a whole timeline at once.
 *
 * A Nostr filter takes a list of authors, so everyone visible costs one
 * subscription rather than one each. Per author it would have been a socket
 * round trip per card, which is the reason a timeline was not worth showing
 * these on before.
 *
 * Authors with no status, an expired one, or one this refuses to read are
 * simply absent from the map. That is an answer, and a caller may remember
 * it. Silence from every relay is not: this throws `NoRelayAnsweredError`
 * then, so "nobody has a status" cannot be learned from a dead connection
 * and remembered after it comes back.
 */
export async function fetchUserStatuses(
  params: {
    pubkeys: PubkeyHex[];
    relays: string[];
  },
  open?: SubscriptionOpener,
): Promise<Map<PubkeyHex, UserStatus>> {
  const authors: PubkeyHex[] = Array.from(new Set(params.pubkeys));
  if (authors.length === 0) {
    return new Map();
  }
  if (params.relays.length === 0) {
    throw new NoRelayAnsweredError(params.relays);
  }

  const { events, answered } = await queryRelaysDetailed(
    params.relays,
    {
      kinds: [USER_STATUS_KIND],
      authors,
      '#d': [GENERAL],
      limit: authors.length,
    },
    open,
  );
  if (answered === 0) {
    throw new NoRelayAnsweredError(params.relays);
  }

  return collectUserStatuses(authors, events, Math.floor(Date.now() / 1000));
}

/**
 * Signs a status with whatever holds the key.
 *
 * An extension when there is one, the session key otherwise - the same two
 * routes every other published event takes.
 */
export async function signUserStatusEvent(params: {
  pubkeyHex: PubkeyHex;
  text: string;
  expiresInSeconds: number | null;
  emoji?: string[][];
}): Promise<NostrEvent> {
  const unsignedEvent: Omit<NostrEvent, 'id' | 'sig'> = buildUserStatusEvent({
    pubkeyHex: params.pubkeyHex,
    text: params.text,
    expiresInSeconds: params.expiresInSeconds,
    now: Math.floor(Date.now() / 1000),
    emoji: params.emoji ?? [],
  });

  return signWithSession(unsignedEvent);
}
