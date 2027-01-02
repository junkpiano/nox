import { nip19 } from 'nostr-tools';
import type {
  NostrEvent,
  NostrProfile,
  Npub,
  PubkeyHex,
} from '../../../types/nostr';
import { setAvatar } from '../../common/avatar-dom.js';
import { displayNameHtml } from '../../common/content-html.js';
import { getProfile as getCachedProfile } from '../../common/db/index.js';
import { withoutDeleted } from '../../common/deleted-events.js';
import { findDeletedIds } from '../../common/deletion-gate.js';
import { getCachedEvent, setCachedEvent } from '../../common/event-cache.js';
import {
  closeReactionDetails,
  getTagMarker,
  loadReactionsForEvent,
  renderEvent,
  showVerifiedNip05,
} from '../../common/event-render.js';
import {
  fetchEventById,
  fetchRepliesForEvent,
  isEventDeleted,
} from '../../common/events-queries.js';
import { setEventMeta } from '../../common/meta.js';
import { setActiveNav } from '../../common/navigation.js';
import { fetchProfiles } from '../../common/profile-fetch.js';
import { fetchReposters, type Reactor } from '../../common/reaction-summary.js';
import { getDisplayName } from '../../utils/utils.js';
import { fetchProfile, getAuthoritativeProfile } from '../profile/profile.js';
import { normalizeRelayUrl } from '../relays/relays.js';

interface LoadEventPageOptions {
  eventRef: string;
  relays: string[];
  output: HTMLElement | null;
  profileSection: HTMLElement | null;
  closeAllWebSockets: () => void;
  stopBackgroundFetch: () => void;
  clearNotification: () => void;
  isRouteActive?: () => boolean;
}

function normalizeRelayList(relays: string[]): string[] {
  const seen = new Set<string>();
  const normalizedRelays: string[] = [];
  for (const relayUrl of relays) {
    const normalizedRelay: string | null = normalizeRelayUrl(relayUrl);
    if (!normalizedRelay || seen.has(normalizedRelay)) {
      continue;
    }
    seen.add(normalizedRelay);
    normalizedRelays.push(normalizedRelay);
  }
  return normalizedRelays;
}

function resolveAllowedRelays(
  relayHints: string[],
  userRelays: string[],
): string[] {
  const normalizedUserRelays: string[] = normalizeRelayList(userRelays);
  if (relayHints.length === 0) {
    return normalizedUserRelays;
  }
  const userRelaySet: Set<string> = new Set(normalizedUserRelays);
  return normalizeRelayList(relayHints).filter((relayUrl: string): boolean =>
    userRelaySet.has(relayUrl),
  );
}

export async function loadEventPage(
  options: LoadEventPageOptions,
): Promise<void> {
  const isRouteActive: () => boolean = options.isRouteActive || (() => true);
  if (!isRouteActive()) {
    return;
  }
  options.closeAllWebSockets();
  options.stopBackgroundFetch();
  options.clearNotification();

  const homeButton: HTMLElement | null = document.getElementById('nav-home');
  const globalButton: HTMLElement | null =
    document.getElementById('nav-global');
  const relaysButton: HTMLElement | null =
    document.getElementById('nav-relays');
  const profileLink: HTMLElement | null =
    document.getElementById('nav-profile');
  const settingsButton: HTMLElement | null =
    document.getElementById('nav-settings');
  setActiveNav(
    homeButton,
    globalButton,
    relaysButton,
    profileLink,
    settingsButton,
    null,
  );

  const postsHeader: HTMLElement | null =
    document.getElementById('posts-header');
  if (postsHeader) {
    postsHeader.textContent = 'Thread';
    postsHeader.style.display = '';
  }

  if (options.profileSection) {
    options.profileSection.innerHTML = '';
    options.profileSection.className = '';
  }

  try {
    const decoded = nip19.decode(options.eventRef);
    let eventId: string | undefined;
    let relayHints: string[] = [];
    if (decoded.type === 'nevent') {
      const data: any = decoded.data;
      eventId = data?.id || (typeof data === 'string' ? data : undefined);
      relayHints = Array.isArray(data?.relays)
        ? data.relays.filter(
            (value: unknown): value is string => typeof value === 'string',
          )
        : [];
    } else if (decoded.type === 'note') {
      eventId = typeof decoded.data === 'string' ? decoded.data : undefined;
    } else {
      throw new Error('Invalid event format');
    }
    if (!eventId) {
      throw new Error('Missing event id');
    }

    const relaysToUse: string[] = resolveAllowedRelays(
      relayHints,
      options.relays,
    );
    if (relaysToUse.length === 0) {
      if (!isRouteActive()) return;
      if (options.output) {
        options.output.innerHTML =
          "<p class='text-gray-600'>Event relay hints are outside your trusted relay list.</p>";
      }
      return;
    }

    // Cache-first: all event reads go through the main IndexedDB-backed cache.
    let event: NostrEvent | null = await getCachedEvent(eventId);

    // Only show loading spinner if not in cache
    if (!event && options.output) {
      if (!isRouteActive()) return; // Guard before DOM update
      options.output.innerHTML = `
        <div class="text-center py-12">
          <div class="inline-block animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600 mb-4"></div>
          <p class="text-gray-700 font-semibold">Loading event...</p>
        </div>
      `;
    }

    // If not in cache, fetch from relays
    if (!event) {
      event = await fetchEventById(eventId, relaysToUse);
    }

    if (!isRouteActive()) {
      return;
    }

    if (!options.output) return;
    if (!isRouteActive()) return; // Guard before DOM update
    options.output.innerHTML = '';

    if (!event) {
      if (!isRouteActive()) return; // Guard before DOM update
      options.output.innerHTML = `
        <section class="nox-gate">
          <p class="nox-gate-copy">Could not load this note from your relays.</p>
          <p class="nox-gate-hint">Add the author's relay under Relays, or open the link where you found it.</p>
          <a href="/relays" class="nox-secondary-button py-2 px-5">Relays</a>
        </section>
      `;
      return;
    }

    const npubStr: Npub = nip19.npubEncode(event.pubkey);
    setEventMeta(event, npubStr);

    // Try to get profile from IndexedDB cache first for instant render
    const cachedProfile: NostrProfile | null = await getCachedProfile(
      event.pubkey,
    );
    if (!isRouteActive()) return; // Guard before render
    // The notes this page shows in full, marked before anything is drawn:
    // a card decides its quote cards while it renders, so the mark has to
    // be there first. Ancestors join the list as they arrive.
    options.output.dataset.threadIds = event.id;
    renderEvent(
      event,
      getAuthoritativeProfile(event.pubkey as PubkeyHex, cachedProfile),
      npubStr,
      event.pubkey,
      options.output,
    );

    // Insert ancestor section before the root card
    const rootCard = options.output.querySelector(
      `[data-event-id="${event.id}"]`,
    ) as HTMLElement | null;
    rootCard?.classList.add('event-root');
    const ancestorSection = document.createElement('div');
    ancestorSection.className = 'ancestor-chain mb-2';
    if (rootCard) {
      options.output.insertBefore(ancestorSection, rootCard);
    } else {
      options.output.prepend(ancestorSection);
    }

    // Start loading reactions immediately in parallel (don't wait)
    const reactionsContainer: HTMLElement | null = options.output.querySelector(
      '.reactions-container',
    );
    const reactionsPromise = reactionsContainer
      ? loadReactionsForEvent(event.id, reactionsContainer)
      : Promise.resolve();
    if (rootCard) {
      void showReposters(event.id, rootCard, relaysToUse, isRouteActive);
    }

    // Run slow checks/metadata fetches in parallel after first paint.
    // Always fetch profile from relays to get latest version
    const [deleted, eventProfile] = await Promise.all([
      isEventDeleted(event.id, event.pubkey as PubkeyHex, relaysToUse),
      fetchProfile(event.pubkey, relaysToUse),
    ]);
    if (!isRouteActive()) {
      return;
    }

    if (deleted) {
      if (!isRouteActive()) return; // Guard before DOM update
      options.output.innerHTML =
        "<p class='text-gray-600'>This event was deleted by the author.</p>";
      return;
    }

    // Update profile if we got one from relays (whether cached or not)
    if (eventProfile) {
      const renderProfile: NostrProfile | null = getAuthoritativeProfile(
        event.pubkey as PubkeyHex,
        eventProfile,
      );
      if (!isRouteActive()) return; // Guard before DOM update
      const eventCard: HTMLElement | null =
        options.output.querySelector('.event-container');
      const nameEl: HTMLElement | null = eventCard?.querySelector(
        '.event-username',
      ) as HTMLElement | null;
      const avatarEl: HTMLImageElement | null = eventCard?.querySelector(
        '.event-avatar',
      ) as HTMLImageElement | null;
      if (nameEl) {
        nameEl.innerHTML = displayNameHtml(npubStr, renderProfile);
        if (eventCard) {
          void showVerifiedNip05(
            eventCard,
            event.pubkey as PubkeyHex,
            renderProfile,
          );
        }
      }
      if (avatarEl) {
        setAvatar(avatarEl, event.pubkey, renderProfile);
      }
    }

    if (!isRouteActive()) {
      return;
    }

    // Wait for reactions, replies, and ancestors in parallel
    await Promise.all([
      reactionsPromise,
      renderReplyTree(event, relaysToUse, options.output, isRouteActive),
      (async (): Promise<void> => {
        const ancestors = await fetchAncestorChain(event, relaysToUse);
        if (!isRouteActive()) return;
        await renderAncestorChain(
          ancestors,
          ancestorSection,
          relaysToUse,
          isRouteActive,
        );
      })(),
    ]);
  } catch (error: unknown) {
    console.error('Failed to load nevent:', error);
    if (options.output) {
      options.output.innerHTML =
        "<p class='text-red-500'>Failed to load event.</p>";
    }
  }
}

interface ReplyParentRef {
  id: string;
  relayHints: string[];
}

/**
 * How many reposted this post, as a count under its reactions that opens
 * the list of who - one row each, most recent first, as on the phone.
 * Nothing is drawn when nobody did, or when the relays cannot say.
 */
async function showReposters(
  eventId: string,
  card: HTMLElement,
  relays: string[],
  isRouteActive: () => boolean,
): Promise<void> {
  let reposters: Reactor[];
  try {
    reposters = await fetchReposters(eventId, relays);
  } catch {
    return;
  }
  if (!isRouteActive() || reposters.length === 0) return;
  const anchor: Element | null = card.querySelector('.reactions-container');
  if (!anchor) return;

  const button: HTMLButtonElement = document.createElement('button');
  button.type = 'button';
  button.className = 'nox-repost-count mt-2 text-xs text-gray-500';
  button.setAttribute('aria-expanded', 'false');
  const count: HTMLSpanElement = document.createElement('span');
  count.className = 'font-semibold text-gray-800';
  count.textContent = String(reposters.length);
  button.append(count, reposters.length === 1 ? ' repost' : ' reposts');
  const list: HTMLDivElement = document.createElement('div');
  list.className = 'nox-repost-list mt-2 space-y-2 max-h-48 overflow-auto';
  list.hidden = true;
  anchor.after(button, list);

  let drawn: boolean = false;
  button.addEventListener('click', (): void => {
    list.hidden = !list.hidden;
    button.setAttribute('aria-expanded', String(!list.hidden));
    // One list under a post at a time; who reacted would run into it.
    const reactions: HTMLElement | null =
      card.querySelector<HTMLElement>('.reactions-details');
    if (!list.hidden && reactions) closeReactionDetails(reactions);
    if (drawn) return;
    drawn = true;
    const paints: Map<PubkeyHex, (profile: NostrProfile | null) => void> =
      new Map();
    for (const { pubkey, count: times } of reposters) {
      const npub: Npub = nip19.npubEncode(pubkey);
      const row: HTMLAnchorElement = document.createElement('a');
      row.className =
        'flex items-center gap-2 text-sm text-gray-700 hover:text-blue-600 transition-colors';
      row.href = `/${npub}`;
      const img: HTMLImageElement = document.createElement('img');
      img.className = 'w-6 h-6 rounded-full object-cover';
      const name: HTMLSpanElement = document.createElement('span');
      row.append(img, name);
      if (times > 1) {
        const many: HTMLSpanElement = document.createElement('span');
        many.className = 'text-xs text-gray-500';
        many.textContent = `×${times}`;
        row.appendChild(many);
      }
      const paint = (profile: NostrProfile | null): void => {
        const shown: NostrProfile | null = getAuthoritativeProfile(
          pubkey,
          profile,
        );
        name.innerHTML = displayNameHtml(npub, shown);
        img.alt = getDisplayName(npub, shown);
        setAvatar(img, pubkey, shown);
      };
      paint(null);
      paints.set(pubkey, paint);
      list.appendChild(row);
    }
    void fetchProfiles(
      reposters.map((reposter: Reactor): PubkeyHex => reposter.pubkey),
      relays,
    )
      .then((found: Map<PubkeyHex, NostrProfile>): void => {
        for (const [pubkey, profile] of found) paints.get(pubkey)?.(profile);
      })
      .catch((): void => {});
  });
}

function resolveReplyParent(event: NostrEvent): ReplyParentRef | null {
  const eTags: string[][] = event.tags.filter(
    (tag: string[]): boolean => tag[0] === 'e' && Boolean(tag[1]),
  );
  if (eTags.length === 0) {
    return null;
  }

  const replyTag: string[] | undefined = eTags.find(
    (tag: string[]): boolean => getTagMarker(tag) === 'reply',
  );
  if (replyTag?.[1]) {
    return { id: replyTag[1], relayHints: replyTag[2] ? [replyTag[2]] : [] };
  }

  // Direct replies to a thread root use only a "root" marker (no "reply" tag).
  const rootTag: string[] | undefined = eTags.find(
    (tag: string[]): boolean => getTagMarker(tag) === 'root',
  );
  if (rootTag?.[1]) {
    return { id: rootTag[1], relayHints: rootTag[2] ? [rootTag[2]] : [] };
  }

  const legacyParentTags: string[][] = eTags.filter(
    (tag: string[]): boolean => getTagMarker(tag) === '',
  );
  const fallback: string[] | undefined =
    legacyParentTags[legacyParentTags.length - 1];
  if (fallback?.[1]) {
    return { id: fallback[1], relayHints: fallback[2] ? [fallback[2]] : [] };
  }

  return null;
}

async function fetchAncestorChain(
  rootEvent: NostrEvent,
  relays: string[],
  maxDepth: number = 10,
): Promise<NostrEvent[]> {
  const ancestors: NostrEvent[] = [];
  let current = rootEvent;
  const seen = new Set<string>([rootEvent.id]);

  for (let i = 0; i < maxDepth; i++) {
    const parentRef: ReplyParentRef | null = resolveReplyParent(current);
    if (!parentRef || seen.has(parentRef.id)) break;
    seen.add(parentRef.id);

    // Merge e-tag relay hints with configured relays so parent events on
    // hinted relays can be found even if not in the user's relay list.
    const relaySet: Set<string> = new Set(relays);
    const relaysToTry: string[] = [
      ...relays,
      ...parentRef.relayHints.filter(
        (url: string): boolean => !relaySet.has(url),
      ),
    ];

    let parent: NostrEvent | null = await getCachedEvent(parentRef.id);
    if (!parent) {
      parent = await fetchEventById(parentRef.id, relaysToTry);
      if (parent) void setCachedEvent(parent);
    }
    if (!parent) break;

    ancestors.unshift(parent);
    current = parent;
  }
  return ancestors;
}

async function renderAncestorChain(
  ancestors: NostrEvent[],
  section: HTMLElement,
  relays: string[],
  isRouteActive: () => boolean,
): Promise<void> {
  if (ancestors.length === 0) return;
  const output: HTMLElement | null = section.closest('#nostr-output');
  if (output) {
    const ancestorIds: string[] = ancestors.map(
      (ancestor: NostrEvent): string => ancestor.id,
    );
    output.dataset.threadIds = [
      ...(output.dataset.threadIds ?? '').split(',').filter(Boolean),
      ...ancestorIds,
    ].join(',');
    // The root was drawn before its ancestors were known, so a quote card
    // it made for one of them is on screen already. Now that the ancestor
    // itself is about to be, that card is a second copy.
    for (const id of ancestorIds) {
      for (const card of output.querySelectorAll(
        `.referenced-events-container [data-referenced-id="${id}"]`,
      )) {
        card.remove();
      }
    }
  }

  const profiles = new Map<PubkeyHex, NostrProfile | null>();
  await Promise.allSettled(
    [...new Set(ancestors.map((e) => e.pubkey as PubkeyHex))].map(
      async (pubkey): Promise<void> => {
        profiles.set(pubkey, await fetchProfile(pubkey, relays));
      },
    ),
  );

  if (!isRouteActive()) return;

  for (const ancestor of ancestors) {
    const profile = profiles.get(ancestor.pubkey as PubkeyHex) ?? null;
    const npub = nip19.npubEncode(ancestor.pubkey) as Npub;

    const temp = document.createElement('div');
    if (output?.dataset.threadIds)
      temp.dataset.threadIds = output.dataset.threadIds;
    renderEvent(ancestor, profile, npub, ancestor.pubkey as PubkeyHex, temp);
    const card = temp.firstElementChild as HTMLElement | null;
    if (!card) continue;

    const badge = card.querySelector(
      '.reply-badge-container',
    ) as HTMLElement | null;
    if (badge) badge.style.display = 'none';

    const wrapper = document.createElement('div');
    wrapper.className = 'border-l-2 border-gray-200 pl-2';
    wrapper.appendChild(card);
    section.appendChild(wrapper);
  }
}

async function renderReplyTree(
  rootEvent: NostrEvent,
  relays: string[],
  output: HTMLElement,
  isRouteActive: () => boolean,
): Promise<void> {
  // Check if route is still active before fetching
  if (!isRouteActive()) return;

  const fetched: NostrEvent[] = await fetchRepliesForEvent(rootEvent, relays);
  // A reply its author withdrew is not part of the conversation. Asked
  // once for the whole thread before any of it is drawn.
  const withdrawn: Set<string> = await findDeletedIds(relays, fetched);
  const replies: NostrEvent[] = withoutDeleted(fetched, withdrawn);
  // Warm event cache so parent cards can resolve from local cache first.
  void Promise.allSettled(
    [rootEvent, ...replies].map((event: NostrEvent) => setCachedEvent(event)),
  );
  if (!isRouteActive()) return; // Guard before DOM update
  // Every reply is about to be on this page in full, so a reply quoting
  // another reply gets no card for it either. Added before any of them
  // is drawn: a card decides its quotes while it renders.
  output.dataset.threadIds = [
    ...(output.dataset.threadIds ?? '').split(',').filter(Boolean),
    ...replies.map((reply: NostrEvent): string => reply.id),
  ].join(',');
  const section: HTMLDivElement = document.createElement('div');
  section.className = 'thread-replies';
  const count: number = replies.length;
  section.innerHTML = `<p class="nox-kicker thread-replies-kicker">${
    count === 0
      ? 'No replies yet'
      : `${count} ${count === 1 ? 'reply' : 'replies'}`
  }</p>`;
  output.appendChild(section);

  if (replies.length === 0) {
    return;
  }

  const byId: Map<string, NostrEvent> = new Map();
  replies.forEach((event: NostrEvent): void => {
    byId.set(event.id, event);
  });

  const children: Map<string, NostrEvent[]> = new Map();
  const roots: NostrEvent[] = [];

  replies.forEach((event: NostrEvent): void => {
    const parentId: string | null = resolveReplyParent(event)?.id ?? null;
    const attachTo: string =
      parentId && (parentId === rootEvent.id || byId.has(parentId))
        ? parentId
        : rootEvent.id;

    if (attachTo === rootEvent.id) {
      roots.push(event);
    } else {
      const list: NostrEvent[] = children.get(attachTo) || [];
      list.push(event);
      children.set(attachTo, list);
    }
  });

  const allPubkeys: PubkeyHex[] = Array.from(
    new Set(replies.map((event: NostrEvent): PubkeyHex => event.pubkey)),
  );
  const profiles: Map<PubkeyHex, NostrProfile | null> = new Map();

  // First, try to get profiles from IndexedDB cache
  await Promise.allSettled(
    allPubkeys.map(async (pubkey: PubkeyHex): Promise<void> => {
      const cached = await getCachedProfile(pubkey);
      if (cached) {
        profiles.set(pubkey, cached);
      }
    }),
  );

  // Then fetch missing profiles from relays
  const missingPubkeys = allPubkeys.filter((pk) => !profiles.has(pk));
  if (missingPubkeys.length > 0) {
    await Promise.allSettled(
      missingPubkeys.map(async (pubkey: PubkeyHex): Promise<void> => {
        const profile: NostrProfile | null = await fetchProfile(pubkey, relays);
        profiles.set(pubkey, profile);
      }),
    );
  }

  const renderNode = (event: NostrEvent, depth: number): void => {
    if (!isRouteActive()) return; // Guard before DOM operations
    const wrapper: HTMLDivElement = document.createElement('div');
    wrapper.className = 'mt-4';
    if (depth > 0) {
      wrapper.classList.add('thread-branch');
      wrapper.style.marginLeft = `${depth * 12}px`;
    }

    const temp: HTMLDivElement = document.createElement('div');
    // Rendered detached, so the card cannot see the page's thread ids
    // through the DOM; they travel on the scratch element instead.
    if (output.dataset.threadIds)
      temp.dataset.threadIds = output.dataset.threadIds;
    const npub: Npub = nip19.npubEncode(event.pubkey);
    const profile: NostrProfile | null = profiles.get(event.pubkey) || null;
    renderEvent(event, profile, npub, event.pubkey as PubkeyHex, temp);
    const card: Element | null = temp.firstElementChild;
    if (card instanceof HTMLElement) {
      const badgeContainer: HTMLElement | null = card.querySelector(
        '.reply-badge-container',
      );
      if (badgeContainer) {
        badgeContainer.style.display = 'none';
      }
      wrapper.appendChild(card);
    }
    section.appendChild(wrapper);

    const childEvents: NostrEvent[] = children.get(event.id) || [];
    childEvents.sort(
      (a: NostrEvent, b: NostrEvent): number => a.created_at - b.created_at,
    );
    childEvents.forEach((child: NostrEvent): void => {
      renderNode(child, depth + 1);
    });
  };

  roots.sort(
    (a: NostrEvent, b: NostrEvent): number => a.created_at - b.created_at,
  );
  roots.forEach((event: NostrEvent): void => {
    renderNode(event, 0);
  });
}
