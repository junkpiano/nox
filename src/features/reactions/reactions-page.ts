import { nip19 } from 'nostr-tools';
import type { NostrEvent, PubkeyHex } from '../../../types/nostr';
import { renderEmojiHtml } from '../../common/content-html.js';
import { deleteEvents } from '../../common/db/index.js';
import { requestDeletion } from '../../common/delete-event.js';
import { isMuted } from '../../common/mute-state.js';
import { setActiveNav } from '../../common/navigation.js';
import { refreshOwnReactions } from '../../common/own-reactions-dom.js';
import { filterDeletedReactionEvents } from '../../common/reaction-interactions.js';
import { queryRelays } from '../../common/relay-query.js';
import { canWrite } from '../../common/signer.js';

interface LoadReactionsPageOptions {
  relays: string[];
  limit: number;
  isRouteActive?: () => boolean;
}

function formatEventTimeLabel(createdAtSeconds: number): string {
  const nowSeconds: number = Math.floor(Date.now() / 1000);
  const diffSeconds: number = Math.max(0, nowSeconds - createdAtSeconds);
  if (diffSeconds < 60) return `${diffSeconds}s ago`;
  if (diffSeconds < 60 * 60) return `${Math.floor(diffSeconds / 60)}m ago`;
  if (diffSeconds < 60 * 60 * 24)
    return `${Math.floor(diffSeconds / (60 * 60))}h ago`;
  if (diffSeconds < 60 * 60 * 24 * 7)
    return `${Math.floor(diffSeconds / (60 * 60 * 24))}d ago`;
  return new Date(createdAtSeconds * 1000).toLocaleDateString();
}

function getTargetEventId(event: NostrEvent): string | null {
  const eTag: string[] | undefined = event.tags.find(
    (tag: string[]): boolean => tag[0] === 'e',
  );
  return eTag?.[1] || null;
}

async function fetchMyReactions(
  relays: string[],
  authorPubkey: PubkeyHex,
  limit: number,
): Promise<NostrEvent[]> {
  const events: NostrEvent[] = await queryRelays(relays, {
    kinds: [7],
    authors: [authorPubkey],
    limit,
  });
  if (events.length === 0) return [];
  const deletionEvents: NostrEvent[] = await queryRelays(relays, {
    kinds: [5],
    authors: [authorPubkey],
    '#e': events.map((event: NostrEvent): string => event.id),
    limit: Math.max(50, events.length * 2),
  });
  const visibleEvents: NostrEvent[] = filterDeletedReactionEvents(
    events,
    deletionEvents,
  );
  visibleEvents.sort(
    (a: NostrEvent, b: NostrEvent): number => b.created_at - a.created_at,
  );
  return visibleEvents.slice(0, limit);
}

export async function loadReactionsPage(
  options: LoadReactionsPageOptions,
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
    document.getElementById('nav-reactions'),
  );
  const notificationsButton: HTMLElement | null =
    document.getElementById('nav-notifications');
  if (notificationsButton) {
    notificationsButton.classList.remove('bg-indigo-100', 'text-indigo-700');
    notificationsButton.classList.add('text-gray-700');
  }

  if (postsHeader) {
    // "Reactions" reads as reactions to you, which is what the Notifications
    // tab shows. This page is the opposite direction: posts you reacted to.
    postsHeader.textContent = 'Likes';
    postsHeader.style.display = '';
  }

  if (profileSection) {
    profileSection.innerHTML = '';
    profileSection.className = '';
  }

  if (!output) {
    return;
  }

  const storedPubkey: string | null = localStorage.getItem('nostr_pubkey');
  if (!storedPubkey) {
    output.innerHTML =
      '<p class="text-gray-600">Sign in to view reactions.</p>';
    return;
  }

  output.innerHTML =
    '<div class="text-sm text-gray-500">Loading reactions...</div>';
  const events: NostrEvent[] = await fetchMyReactions(
    options.relays,
    storedPubkey as PubkeyHex,
    options.limit,
  );
  if (!isRouteActive()) {
    return;
  }

  output.innerHTML = '';
  const list: HTMLDivElement = document.createElement('div');
  list.className = 'space-y-3';
  output.appendChild(list);

  // The reaction's `p` tag names the author of the post that was liked, so a
  // muted account stays out of this list too.
  const visibleEvents: NostrEvent[] = events.filter(
    (reactionEvent: NostrEvent): boolean => {
      const targetAuthor: string | undefined = reactionEvent.tags.find(
        (tag: string[]): boolean => tag[0] === 'p',
      )?.[1];
      return !targetAuthor || !isMuted(targetAuthor);
    },
  );

  if (visibleEvents.length === 0) {
    const empty: HTMLDivElement = document.createElement('div');
    empty.className = 'text-sm text-gray-500';
    empty.textContent = 'No likes yet.';
    list.appendChild(empty);
    return;
  }

  visibleEvents.forEach((reactionEvent: NostrEvent): void => {
    const targetEventId: string | null = getTargetEventId(reactionEvent);
    const timeLabel: string = formatEventTimeLabel(reactionEvent.created_at);
    const createdAt: string = new Date(
      reactionEvent.created_at * 1000,
    ).toLocaleString();

    const row: HTMLDivElement = document.createElement('div');
    row.className =
      'rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700 hover:bg-gray-100 transition-colors';

    const header: HTMLDivElement = document.createElement('div');
    header.className = 'flex items-center justify-between gap-4';

    const left: HTMLDivElement = document.createElement('div');
    left.className = 'min-w-0';

    const title: HTMLDivElement = document.createElement('div');
    title.className = 'font-semibold text-gray-800';
    // A custom emoji reaction is `:shortcode:` with its picture in a tag.
    title.innerHTML = `Reacted ${renderEmojiHtml(reactionEvent.content || '❤', reactionEvent.tags)}`;

    const meta: HTMLDivElement = document.createElement('div');
    meta.className = 'mt-1 text-xs text-gray-500 min-w-0 truncate';
    if (targetEventId) {
      const note: string = nip19.noteEncode(targetEventId);
      meta.innerHTML = `To <a href="/${note}" class="text-blue-600 underline">/${note.slice(0, 14)}…</a>`;
    } else {
      meta.textContent = 'Target event unknown';
    }

    left.appendChild(title);
    left.appendChild(meta);

    const right: HTMLDivElement = document.createElement('div');
    right.className = 'flex items-center gap-2 flex-none';

    const timeEl: HTMLSpanElement = document.createElement('span');
    timeEl.className = 'text-xs text-gray-500';
    timeEl.title = createdAt;
    timeEl.textContent = timeLabel;

    const deleteBtn: HTMLButtonElement = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className =
      'inline-flex items-center justify-center p-1 rounded text-red-600 hover:text-red-800 hover:bg-red-50 transition-colors';
    deleteBtn.title = 'Delete reaction';
    deleteBtn.setAttribute('aria-label', 'Delete reaction');
    deleteBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-4 h-4 block" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" d="M4 7h16" />
        <path stroke-linecap="round" stroke-linejoin="round" d="M10 11v6" />
        <path stroke-linecap="round" stroke-linejoin="round" d="M14 11v6" />
        <path stroke-linecap="round" stroke-linejoin="round" d="M6 7l1 14h10l1-14" />
        <path stroke-linecap="round" stroke-linejoin="round" d="M9 7V4h6v3" />
      </svg>
    `;
    deleteBtn.addEventListener(
      'click',
      async (e: MouseEvent): Promise<void> => {
        e.preventDefault();
        e.stopPropagation();
        const confirmed: boolean = window.confirm('Delete this reaction?');
        if (!confirmed) {
          return;
        }
        deleteBtn.disabled = true;
        deleteBtn.classList.add('opacity-60', 'cursor-not-allowed');
        try {
          await requestDeletion(reactionEvent, options.relays);
          await deleteEvents([reactionEvent.id]);
          // The cards elsewhere drew their ♡ from the book. The heart
          // stood for any reaction of yours on the post, and this list
          // holds only the newest hundred, so whether one remains is a
          // question for the relays: the book forgets and asks again.
          const target: string | null = getTargetEventId(reactionEvent);
          if (target) {
            refreshOwnReactions(reactionEvent.pubkey as PubkeyHex, target);
          }
          row.remove();
        } catch (error: unknown) {
          console.error('Failed to delete reaction:', error);
          alert('Failed to delete reaction. Please try again.');
          deleteBtn.disabled = false;
          deleteBtn.classList.remove('opacity-60', 'cursor-not-allowed');
        }
      },
    );

    right.appendChild(timeEl);
    // Browsing as a key shows that key's likes; none of them can be taken
    // back from here, so the bin is not in the row. (Not `hidden`: the
    // button's display utility outranks the attribute.)
    if (canWrite()) right.appendChild(deleteBtn);

    header.appendChild(left);
    header.appendChild(right);
    row.appendChild(header);

    list.appendChild(row);
  });
}
