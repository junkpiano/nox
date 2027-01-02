import { nip19 } from 'nostr-tools';
import type {
  NostrEvent,
  NostrProfile,
  Npub,
  PubkeyHex,
} from '../../../types/nostr';
import { setAvatar } from '../../common/avatar-dom.js';
import { displayNameHtml, renderEmojiHtml } from '../../common/content-html.js';
import { isMuted } from '../../common/mute-state.js';
import {
  type NotificationScope,
  readNotificationScope,
  type ScopedNotifications,
  saveNotificationScope,
  scopeNotifications,
} from '../../common/notification-filter.js';
import {
  classifyNotification,
  fetchNotificationEvents,
  notificationTarget,
} from '../../common/notifications-query.js';
import { fetchProfile, getAuthoritativeProfile } from '../profile/profile.js';

interface LoadNotificationsOptions {
  relays: string[];
  limit: number;
  force?: boolean;
  isRouteActive?: () => boolean;
}

let lastFetchedAt: number = 0;
let cachedEvents: NostrEvent[] = [];

function renderNotifications(
  events: NostrEvent[],
  targetPubkey: PubkeyHex,
  container: HTMLElement,
  displayNames: Map<PubkeyHex, NostrProfile | null>,
  emptyText: string = 'No notifications yet.',
): void {
  container.innerHTML = '';

  // A muted account should not be able to reach the viewer by replying to or
  // reacting to their posts. Applied whatever the scope: a muted account you
  // still follow is muted.
  events = events.filter(
    (event: NostrEvent): boolean => !isMuted(event.pubkey),
  );

  if (events.length === 0) {
    const empty: HTMLDivElement = document.createElement('div');
    empty.className = 'text-sm text-gray-500';
    empty.textContent = emptyText;
    container.appendChild(empty);
    return;
  }

  events.forEach((event: NostrEvent): void => {
    const type = classifyNotification(event, targetPubkey);
    if (!type) {
      return;
    }

    const row: HTMLAnchorElement = document.createElement('a');
    row.className =
      'flex gap-3 px-1 py-3 text-sm border-b border-white/10 last:border-b-0';

    const authorNpub: Npub = nip19.npubEncode(event.pubkey);
    const profile: NostrProfile | null = displayNames.get(event.pubkey) ?? null;

    let label: string = '';
    let content: string = '';
    if (type === 'reaction') {
      label = 'reacted';
      content = event.content ? event.content : '❤';
    } else if (type === 'repost') {
      label = 'reposted';
      content = '';
    } else if (type === 'reply') {
      label = 'replied';
      content = event.content || '';
    } else {
      label = 'mentioned you';
      content = event.content || '';
    }
    // Escaped, with the custom emoji of the event drawn as pictures.
    const contentHtml: string = renderEmojiHtml(content, event.tags);

    const eventId: string | null = notificationTarget(event);
    if (eventId) {
      const note: string = nip19.noteEncode(eventId);
      row.href = `/${note}`;
    } else {
      row.href = `/${authorNpub}`;
    }

    // Who, first and largest. A list of notifications is scanned for people,
    // not for verbs, and the previous layout led with "Reacted" while the name
    // sat below in grey and the raw npub repeated it in the corner.
    const avatar: HTMLImageElement = document.createElement('img');
    avatar.className = 'h-10 w-10 flex-none rounded-full object-cover';
    avatar.loading = 'lazy';
    avatar.alt = '';
    setAvatar(avatar, event.pubkey, profile);

    const body: HTMLDivElement = document.createElement('div');
    body.className = 'min-w-0 flex-1';

    const line: HTMLDivElement = document.createElement('div');
    line.className = 'flex items-baseline gap-1';

    const nameEl: HTMLSpanElement = document.createElement('span');
    nameEl.className = 'truncate font-semibold';
    nameEl.innerHTML = displayNameHtml(authorNpub, profile);

    const labelEl: HTMLSpanElement = document.createElement('span');
    labelEl.className = 'flex-none text-xs opacity-60';
    labelEl.textContent = label;

    line.append(nameEl, labelEl);

    const contentEl: HTMLDivElement = document.createElement('div');
    contentEl.className = 'mt-1 break-words opacity-80';
    contentEl.innerHTML = contentHtml;

    body.append(line, contentEl);
    row.append(avatar, body);

    container.appendChild(row);
  });
}

export async function loadNotifications(
  options: LoadNotificationsOptions,
): Promise<NostrEvent[]> {
  const storedPubkey: string | null = localStorage.getItem('nostr_pubkey');
  if (!storedPubkey) {
    return [];
  }

  const now: number = Date.now();
  if (
    !options.force &&
    cachedEvents.length > 0 &&
    now - lastFetchedAt < 10000
  ) {
    return cachedEvents;
  }

  const events: NostrEvent[] = await fetchNotificationEvents(
    options.relays,
    storedPubkey as PubkeyHex,
    options.limit,
  );
  cachedEvents = events;
  lastFetchedAt = now;
  return events;
}

export function clearNotifications(): void {
  cachedEvents = [];
  lastFetchedAt = 0;
}

export async function loadNotificationsPage(
  options: LoadNotificationsOptions,
): Promise<void> {
  const isRouteActive: () => boolean = options.isRouteActive || (() => true);
  if (!isRouteActive()) {
    return;
  }
  const output: HTMLElement | null = document.getElementById('nostr-output');
  const profileSection: HTMLElement | null =
    document.getElementById('profile-section');
  const postsHeader: HTMLElement | null =
    document.getElementById('posts-header');
  const storedPubkey: string | null = localStorage.getItem('nostr_pubkey');

  if (postsHeader) {
    postsHeader.textContent = 'Notifications';
    postsHeader.style.display = '';
  }

  if (profileSection) {
    profileSection.innerHTML = '';
    profileSection.className = '';
  }

  if (!output) {
    return;
  }

  if (!storedPubkey) {
    output.innerHTML =
      '<p class="text-gray-600">Sign in to view notifications.</p>';
    return;
  }

  output.innerHTML =
    '<div class="text-sm text-gray-500">Loading notifications...</div>';
  const events: NostrEvent[] = await loadNotifications({
    ...options,
    force: true,
  });
  if (!isRouteActive()) {
    return;
  }
  const displayNames: Map<PubkeyHex, NostrProfile | null> =
    await loadDisplayNames(options.relays, events);
  if (!isRouteActive()) {
    return;
  }

  output.innerHTML = '';
  const viewer: PubkeyHex = storedPubkey as PubkeyHex;

  // All, or only the people you follow. The switch sits above the list and
  // says what the list is; the choice is kept on this device.
  const switcher: HTMLDivElement = document.createElement('div');
  switcher.className = 'nox-segment';
  switcher.setAttribute('role', 'group');
  switcher.setAttribute('aria-label', 'Show notifications from');
  const notice: HTMLParagraphElement = document.createElement('p');
  notice.className = 'nox-status-line notifications-notice';
  notice.hidden = true;
  const list: HTMLDivElement = document.createElement('div');
  list.id = 'notifications-list';
  output.append(switcher, notice, list);

  // Each draw is numbered, and only the newest one is allowed to touch
  // the list. Following takes a relay round trip; a tap back to All in
  // that time must not have its list overwritten when the round trip ends.
  let generation: number = 0;
  const draw = async (scope: NotificationScope): Promise<void> => {
    generation += 1;
    const mine: number = generation;
    saveNotificationScope(scope);
    for (const button of switcher.querySelectorAll<HTMLButtonElement>(
      'button',
    )) {
      const on: boolean = button.dataset.scope === scope;
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    // The follow list is a relay round trip; the list says so rather than
    // going blank for it. Everything else was fetched already.
    if (scope === 'following') {
      list.innerHTML =
        '<div class="text-sm text-gray-500">Reading your follow list...</div>';
    }
    const scoped: ScopedNotifications = await scopeNotifications(
      scope,
      viewer,
      events,
      options.relays,
    );
    if (!isRouteActive() || mine !== generation) return;
    notice.hidden = scoped.scope !== 'following-unavailable';
    notice.textContent =
      'Your follow list could not be read, so everything is shown.';
    const emptyText: string =
      scoped.scope === 'following'
        ? scoped.followCount === 0
          ? 'You do not follow anyone yet.'
          : 'No notifications from people you follow.'
        : 'No notifications yet.';
    renderNotifications(scoped.events, viewer, list, displayNames, emptyText);
  };

  for (const [scope, label] of [
    ['all', 'All'],
    ['following', 'Following'],
  ] as const) {
    const button: HTMLButtonElement = document.createElement('button');
    button.type = 'button';
    button.className = 'nox-segment-option';
    button.dataset.scope = scope;
    button.textContent = label;
    button.addEventListener('click', (): void => {
      void draw(scope);
    });
    switcher.appendChild(button);
  }

  await draw(readNotificationScope());
}

async function loadDisplayNames(
  relays: string[],
  events: NostrEvent[],
): Promise<Map<PubkeyHex, NostrProfile | null>> {
  const pubkeys: PubkeyHex[] = Array.from(
    new Set(events.map((event: NostrEvent): PubkeyHex => event.pubkey)),
  );
  const displayNames: Map<PubkeyHex, NostrProfile | null> = new Map();

  await Promise.allSettled(
    pubkeys.map(async (pubkey: PubkeyHex): Promise<void> => {
      try {
        const profile: NostrProfile | null = await fetchProfile(pubkey, relays);
        displayNames.set(pubkey, getAuthoritativeProfile(pubkey, profile));
      } catch (error: unknown) {
        console.warn(
          'Failed to load display name for notification author:',
          error,
        );
      }
    }),
  );

  return displayNames;
}
