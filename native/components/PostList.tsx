import { readTopicTags } from '../../src/common/content-segments';
import { getSession } from '../../src/common/session';
import { canWrite } from '../../src/common/signer';
import { guardWrite, hasViewer } from '../lib/read-only';
import { TYPE } from '../lib/type';
import ActionButton from './ActionButton';
import EmojiPickerSheet from './EmojiPickerSheet';
/**
 * The list both timelines draw.
 *
 * Home and Global differ only in which events they ask for, so they share the
 * list rather than each keeping their own copy of it - the same reasoning that
 * keeps the protocol layer shared with the web app, applied one level up.
 *
 * The HUD reports how many rows are actually mounted against the total. It is
 * the one claim about React Native a screenshot can settle: the web build
 * holds every card in the DOM, and this does not.
 */

import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  type FlatListProps,
  Image,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { onAppEvent } from '../../src/common/app-events';
import { contentWarningSummary } from '../../src/common/content-warning';
import { getCachedDeletionStatus } from '../../src/common/deletion-gate';
import { isMuted, isMutedContent } from '../../src/common/mute-state';
import { newPostsLabel } from '../../src/common/new-posts';
import type { ReactionAggregate } from '../../src/common/reaction-interactions';
import type { UserStatus } from '../../src/features/profile/user-status';
import type { PubkeyHex } from '../../types/nostr';
import type { RootStackParamList } from '../App';
import { customEmojiOf } from '../lib/avatar';
import { column } from '../lib/column';
import type { TimelinePost } from '../lib/home-timeline';
import {
  NotSignedInError,
  quickReaction,
  reactWith,
  repostEvent,
  undoRepost,
} from '../lib/interact';
import {
  type OwnReactionState,
  useOwnReactions,
} from '../lib/use-own-reactions';
import {
  countOwnReaction,
  useReactionSummaries,
} from '../lib/use-reaction-summaries';
import { useSessionVersion } from '../lib/use-session-version';
import { useUserStatuses } from '../lib/use-user-statuses';
import EmojiText from './EmojiText';
import Icon from './Icon';
import PostBody from './PostBody';
import PostMenu from './PostMenu';
import QuoteCard from './QuoteCard';
import ReactionSummary from './ReactionSummary';

type Nav = NativeStackNavigationProp<RootStackParamList>;

function PostRowBody({
  post,
  status = null,
  own,
  reactions,
  onOpenThread,
  onOpenProfile,
  viaHashtag = null,
}: {
  post: TimelinePost;
  /**
   * The followed hashtag that brought a stranger's post into Home, said on
   * the card so the post is not there unexplained. Null everywhere else.
   */
  viaHashtag?: string | null;
  /** NIP-38: what the author says they are up to, when they said. */
  status?: UserStatus | null;
  /** What you already did to the posts on this screen. */
  own: OwnReactionState;
  /** Who reacted to this one, counted; absent while the relays are asked. */
  reactions?: ReactionAggregate[] | undefined;
  /** Handed the row's post, so one handler can serve every row. */
  onOpenThread: (post: TimelinePost) => void;
  onOpenProfile: (post: TimelinePost) => void;
}) {
  /**
   * NIP-36: the author asked for this not to be shown unasked.
   *
   * Revealing is per row and not remembered. A warning is about one post, and
   * carrying the decision to the next one would answer a question nobody was
   * asked.
   */
  const [revealed, setRevealed] = useState(false);
  const openThread = (): void => onOpenThread(post);
  const openProfile = (): void => onOpenProfile(post);
  const navigation = useNavigation<Nav>();

  /*
   * The whole row opens the post, and the parts that mean something else
   * say so first.
   *
   * Only the words used to carry it, which left the time, the address, the
   * status line and every piece of empty space doing nothing - and an
   * image-only post with no way in at all. A touch goes to the innermost
   * thing that claims it, so the face and the name still go to the person,
   * a picture still opens itself, and the actions still act; what is left
   * over now opens the post instead of nothing.
   *
   * `accessible={false}` because a pressable is one element to a screen
   * reader, and the row's children are exactly what a screen reader needs
   * to reach one at a time. It keeps the reader on the same path it had
   * before: the post's own words, which open the post when activated.
   */
  return (
    <Pressable style={styles.row} onPress={openThread} accessible={false}>
      <Pressable
        onPress={openProfile}
        hitSlop={6}
        style={[styles.avatarTap, post.repostedBy && styles.avatarUnderLabel]}
      >
        {post.picture ? (
          <Image source={{ uri: post.picture }} style={styles.avatar} />
        ) : (
          <View style={[styles.avatar, styles.avatarBlank]} />
        )}
      </Pressable>
      <View style={styles.rowBody}>
        {post.repostedBy ? (
          // Above the post, as X does: who passed it on, on a line of its
          // own. In the name row it was read as the author's name.
          <Pressable
            onPress={(): void =>
              navigation.push('Profile', {
                pubkey: post.repostedBy?.pubkey as PubkeyHex,
              })
            }
            hitSlop={6}
            style={styles.repostedBy}
            accessibilityRole="link"
          >
            <View style={styles.repostedByMark}>
              <Icon name="repost" size={TYPE.meta + 2} color="#8ea0c0" />
            </View>
            <EmojiText
              text={
                post.repostedBy.name || `${post.repostedBy.pubkey.slice(0, 8)}…`
              }
              emoji={post.repostedBy.emoji}
              style={styles.repostedByName}
              numberOfLines={1}
            />
            <Text style={styles.repostedByWord}>reposted</Text>
          </Pressable>
        ) : null}
        <View style={styles.rowHead}>
          <EmojiText
            text={post.name}
            emoji={post.nameEmoji}
            style={styles.name}
            numberOfLines={1}
            onPress={openProfile}
          />
          {viaHashtag ? (
            <Text
              style={styles.tagBadge}
              numberOfLines={1}
              onPress={(): void =>
                navigation.navigate('Hashtag', { tag: viaHashtag })
              }
              accessibilityRole="link"
              accessibilityLabel={`Here because you follow #${viaHashtag}`}
            >
              #{viaHashtag}
            </Text>
          ) : null}
          <Text style={styles.time} numberOfLines={1}>
            {timeAgo(post.createdAt)}
            {post.client ? ` · ${post.client}` : ''}
          </Text>
        </View>
        {post.nip05 ? (
          <Text style={styles.nip05} numberOfLines={1}>
            {post.nip05}
          </Text>
        ) : null}
        {status ? (
          <EmojiText
            text={status.text}
            emoji={customEmojiOf(status.emoji ?? [])}
            style={styles.status}
            numberOfLines={1}
          />
        ) : null}
        {post.warning.hasWarning && !revealed ? (
          <Pressable
            onPress={(): void => setRevealed(true)}
            style={styles.warning}
          >
            <Text style={styles.warningText}>
              ⚠️ {contentWarningSummary(post.warning)}
            </Text>
            <Text style={styles.warningHint}>Tap to show</Text>
          </Pressable>
        ) : (
          <PostBody
            content={post.content}
            textStyle={styles.content}
            linkStyle={styles.link}
            numberOfLines={12}
            onPressText={openThread}
            emoji={customEmojiOf(post.event.tags)}
            topics={readTopicTags(post.event.tags)}
          />
        )}
        {post.repostTargetId ? (
          <QuoteCard eventId={post.repostTargetId} />
        ) : null}
        <ReactionSummary eventId={post.id} entries={reactions} compact />
        <Actions post={post} own={own} />
      </View>
    </Pressable>
  );
}

/**
 * Drawn again only when something about this row changed.
 *
 * Every answer about the screen - a reaction count, a status, a like - draws
 * the list again, and each mounted row went with it: about a tenth of a second
 * on a phone, several times while a timeline loads, with a tap waiting behind
 * each. An unchanged row now gets the same props, so a shallow comparison
 * skips it.
 */
export const PostRow = memo(
  PostRowBody,
  // A load swaps the whole array up to three times (cache, relays, names),
  // so every row arrives as a new object; the same post with the same
  // dressing keeps the drawing it has.
  (
    a: Parameters<typeof PostRowBody>[0],
    b: Parameters<typeof PostRowBody>[0],
  ) =>
    (Object.keys({ ...a, ...b }) as (keyof typeof a)[]).every(
      (k): boolean => k === 'post' || a[k] === b[k],
    ) &&
    (a.post === b.post || rowShape(a.post) === rowShape(b.post)),
);

/** What a row draws from. An event never changes under its id. */
function rowShape(post: TimelinePost): string {
  return JSON.stringify(post, (key: string, value: unknown): unknown =>
    key === 'event'
      ? (value as { id: string }).id
      : value instanceof Map
        ? [...value]
        : value,
  );
}

/**
 * Like, repost and reply, on the card.
 *
 * They were only on the thread screen, which meant the two things people do
 * most needed a screen change first. Reply still opens the thread, because a
 * reply wants to be written where the conversation is - it just opens with the
 * box already up rather than making you find it.
 *
 * Marked done only once a relay has it. A like nobody stored is not a like.
 * And a like the relays already had is shown as done from the start - the
 * ♡ used to begin empty on every card, offering to like again what was
 * liked yesterday.
 */
function Actions({ post, own }: { post: TimelinePost; own: OwnReactionState }) {
  const navigation = useNavigation<Nav>();
  const liked: boolean = own.liked.has(post.id);
  const reposted: boolean = own.reposted.has(post.id);
  const [busy, setBusy] = useState<'like' | 'repost' | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  // What the heart sends, read when the row is drawn.
  const heart: ReactionAggregate = quickReaction();
  const react = (reaction: ReactionAggregate): void =>
    run(
      'like',
      () => reactWith(post.event, reaction),
      (by: PubkeyHex) => {
        own.mark(post.id, 'like', by);
        // The count moves with the heart rather than at the next ask.
        countOwnReaction(post.id, reaction);
      },
    );

  if (!hasViewer()) {
    return null;
  }
  // Browsing as a key: the row is drawn dimmed rather than removed, so the
  // person sees what signing in would let them do, and a tap says so.
  const writable: boolean = canWrite();

  const run = (
    what: 'like' | 'repost',
    action: () => Promise<{ accepted: string[] }>,
    done: (by: PubkeyHex) => void,
  ): void => {
    if (!guardWrite()) return;
    // Who is signing, taken now: the publish waits on the relays, and the
    // session may not be the same one when it comes back.
    const by: PubkeyHex | null = getSession().pubkey;
    if (!by) return;
    setBusy(what);
    void action()
      .then((result): void => {
        if (result.accepted.length > 0) {
          done(by);
        } else {
          Alert.alert(`Could not ${what}`, 'No relay accepted it.');
        }
      })
      .catch((error: unknown): void => {
        if (error instanceof NotSignedInError) {
          Alert.alert('Not signed in', 'There is no key in this session.');
        } else {
          Alert.alert(
            `Could not ${what}`,
            String((error as Error)?.message ?? error),
          );
        }
      })
      .finally((): void => setBusy(null));
  };

  // Asks the relays to delete your repost (NIP-09). Done once one has the
  // request, or when they had no repost of yours to delete.
  const undo = (): void => {
    if (!guardWrite()) return;
    const by: PubkeyHex | null = getSession().pubkey;
    if (!by) return;
    setBusy('repost');
    void undoRepost(post.event)
      .then(({ found, accepted }): void => {
        if (found > 0 && accepted === 0) {
          Alert.alert('Could not undo repost', 'No relay accepted it.');
        } else {
          own.unmark(post.id, 'repost', by);
        }
      })
      .catch((error: unknown): void => {
        Alert.alert(
          'Could not undo repost',
          String((error as Error)?.message ?? error),
        );
      })
      .finally((): void => setBusy(null));
  };

  return (
    <View style={[styles.actions, !writable && styles.actionsOff]}>
      <PostMenu
        post={post}
        visible={menuOpen}
        onClose={(): void => setMenuOpen(false)}
      />
      <ActionButton
        icon="reply"
        label="Reply"
        onPress={(): void => {
          if (!guardWrite()) return;
          navigation.push('Thread', { eventId: post.id, reply: true });
        }}
      />
      <ActionButton
        icon="repost"
        label="Repost"
        done={reposted}
        busy={busy === 'repost'}
        disabled={busy !== null}
        // Repost as it is, or quote it with words of one's own (NIP-18).
        // Already reposted, it can be undone or quoted, not reposted again.
        onPress={(): void => {
          if (!guardWrite()) return;
          Alert.alert('Repost', undefined, [
            ...(reposted
              ? [
                  {
                    text: 'Undo repost',
                    style: 'destructive' as const,
                    onPress: undo,
                  },
                ]
              : [
                  {
                    text: 'Repost',
                    onPress: (): void =>
                      run(
                        'repost',
                        () => repostEvent(post.event),
                        (by: PubkeyHex) => own.mark(post.id, 'repost', by),
                      ),
                  },
                ]),
            {
              text: 'Quote',
              onPress: (): void =>
                navigation.navigate('Compose', { quote: post.event }),
            },
            { text: 'Cancel', style: 'cancel' },
          ]);
        }}
      />
      <ActionButton
        icon={liked ? 'liked' : 'like'}
        label={`React with ${heart.content}`}
        done={liked}
        busy={busy === 'like'}
        disabled={liked || busy !== null}
        onPress={(): void => react(heart)}
      />
      {/* Any emoji, custom ones included: the heart is one tap, this is a choice. */}
      <ActionButton
        icon="react"
        label="Add reaction"
        disabled={busy !== null}
        onPress={(): void => {
          if (guardWrite()) setPicking(true);
        }}
      />
      <EmojiPickerSheet
        visible={picking}
        viewer={getSession().pubkey}
        onClose={(): void => setPicking(false)}
        onPick={react}
      />
      {/* The rare and consequential things, one step further in. Deleting is
          irreversible and used to sit a stray tap from reply. */}
      <ActionButton
        icon="more"
        label="More"
        onPress={(): void => setMenuOpen(true)}
      />
    </View>
  );
}

/**
 * The row that says new posts are waiting.
 *
 * A row, not a banner: it sits between the header and the first post,
 * thinner and quieter than a card, and scrolls away with the list. Nothing
 * is added to the list until it is tapped, so the words somebody is reading
 * stay where they are.
 */
function NewPostsRow({
  count,
  onPress,
}: {
  count: number;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.newRow, pressed && styles.newRowPressed]}
    >
      <View style={styles.newRule} />
      <Text style={styles.newText}>{newPostsLabel(count)}</Text>
      <View style={styles.newRule} />
    </Pressable>
  );
}

/**
 * The list props that ask for older posts.
 *
 * `onEndReached` alone is not enough. The list reports its end only from a
 * scroll, a layout or a content-size change, and only once per content
 * length; a report made while a page was still loading is the last one at
 * that length, and cells that render later do not report at all. After a
 * fast fling that was every time: the page arrived, the list sat at its
 * end, and nothing asked for the next one. So the end of a fling or a drag
 * reads the scroll metrics itself and asks as well. Asking is idempotent -
 * one request at a time, whatever the count of askers.
 */
export function olderPostsListProps(
  older: OlderPostsState | undefined,
): Partial<FlatListProps<TimelinePost>> {
  if (!older) return {};
  // Within about a screen of the end.
  const nearEnd = (event: NativeSyntheticEvent<NativeScrollEvent>): boolean => {
    const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
    return contentOffset.y + layoutMeasurement.height * 2 >= contentSize.height;
  };
  return {
    onEndReached: (): void => older.loadOlder(),
    onEndReachedThreshold: 1,
    onMomentumScrollEnd: (event): void => {
      if (nearEnd(event)) older.loadOlder();
    },
    onScrollEndDrag: (event): void => {
      if (nearEnd(event)) older.loadOlder();
    },
  };
}

/**
 * The last row of a timeline that reads further back.
 *
 * A row in the list, not something over it. It says what the reading is
 * doing so an end that is merely slow is not mistaken for the end, and an
 * error leaves the posts above it alone and offers another try.
 */
export function TimelineFooter({
  state,
  hasPosts,
}: {
  state: OlderPostsState;
  hasPosts: boolean;
}) {
  if (!hasPosts) return null;
  if (state.loadingOlder) {
    return (
      <View style={styles.footer}>
        <ActivityIndicator color="#89a8ff" />
        <Text style={styles.footerText}>Loading older posts…</Text>
      </View>
    );
  }
  if (state.loadOlderError) {
    return (
      <View style={styles.footer}>
        <Text style={styles.footerText}>Could not load older posts</Text>
        <Pressable
          onPress={(): void => state.loadOlder()}
          hitSlop={8}
          style={styles.footerButton}
        >
          <Text style={styles.footerButtonText}>Retry</Text>
        </Pressable>
      </View>
    );
  }
  if (!state.hasMore) {
    return (
      <View style={styles.footer}>
        <Text style={styles.footerText}>
          {state.atCap ? 'Display limit reached' : 'No older posts'}
        </Text>
      </View>
    );
  }
  return null;
}

/** How long ago, in the shape every timeline uses. */
function timeAgo(createdAt: number): string {
  const seconds = Math.max(0, Math.floor(Date.now() / 1000) - createdAt);
  if (seconds < 60) return 'now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d`;
  return new Date(createdAt * 1000).toLocaleDateString();
}

export interface PostListProps {
  posts: TimelinePost[];
  /** Home only: the followed hashtag that brought a post in, if one did. */
  hashtagFor?: ((post: TimelinePost) => string | null) | undefined;
  /**
   * True while a load is in flight. Without this, an empty result was
   * indistinguishable from a load that had not finished: the spinner and
   * the last stage text stayed up forever over a timeline that had
   * simply come back with nothing.
   */
  loading: boolean;
  /** What to say when the load finished and there is nothing to show. */
  emptyMessage: string;
  /**
   * Kept in the props and no longer drawn.
   *
   * "1036 events / 281 profiles / 4 relays / 5.7s" over a timeline, and a
   * live count of mounted rows above that, were how the prototype proved
   * virtualisation was real. They are instrumentation, and they had no
   * business still being on the screen of an app somebody uses.
   */
  stats: string;
  stage: string;
  error: string | null;
  refreshing: boolean;
  onRefresh: () => void;
  /**
   * Posts that arrived since the list was drawn and are waiting to be let
   * in. When there are any, a thin row at the top of the list says how many;
   * it scrolls with the list like any other row rather than floating over
   * it, and a tap calls `onShowNew`.
   */
  pendingCount?: number;
  onShowNew?: () => void;
  /**
   * Reading further back. When given, nearing the end of the list asks for
   * the page before it, and the last row says what is happening: loading,
   * failed with a retry, or nothing older. Absent for lists that end.
   */
  older?: OlderPostsState;
  /**
   * Whether this list is the pane on screen. Feed keeps Following and
   * Global both mounted under one tab, and both count as focused; only the
   * one showing answers a tap on the tab.
   */
  active?: boolean;
}

export interface OlderPostsState {
  loadingOlder: boolean;
  hasMore: boolean;
  loadOlderError: string | null;
  atCap: boolean;
  loadOlder: () => void;
}

export default function PostList({
  posts,
  hashtagFor,
  stats,
  stage,
  error,
  refreshing,
  onRefresh,
  loading,
  emptyMessage,
  pendingCount = 0,
  onShowNew,
  older,
  active = true,
}: PostListProps) {
  const navigation = useNavigation<Nav>();
  // One handler for every row, so a row whose post did not change is not
  // drawn again just because the list was.
  const openThread = useCallback(
    (post: TimelinePost): void =>
      navigation.push('Thread', { eventId: post.id }),
    [navigation],
  );
  const openProfile = useCallback(
    (post: TimelinePost): void =>
      navigation.push('Profile', { pubkey: post.pubkey }),
    [navigation],
  );
  // Rows decide whether to draw their action row from the session key, and
  // FlatList only re-renders rows when the data or this changes.
  const sessionVersion = useSessionVersion();
  // Muting somebody, or a word, takes effect on what is already on screen.
  // The rows were filtered when they were loaded; the mute list can change
  // after that, and a list that kept showing a muted author until the next
  // load would be a mute that did not take.
  const [muteVersion, setMuteVersion] = useState(0);
  useEffect((): (() => void) => {
    const bump = (): void => setMuteVersion((v: number): number => v + 1);
    const offMute = onAppEvent('mute-list-updated', bump);
    // So does a repost you took back: its row goes with it.
    const offReposts = onAppEvent('reposts-withdrawn', bump);
    return (): void => {
      offMute();
      offReposts();
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the mute version is what makes the filter run again
  const visible: TimelinePost[] = useMemo(
    (): TimelinePost[] =>
      posts.filter(
        (post: TimelinePost): boolean =>
          !isMuted(post.pubkey) &&
          !(post.repostedBy && isMuted(post.repostedBy.pubkey)) &&
          // A repost row's key is the repost itself.
          !(post.repostedBy && getCachedDeletionStatus(post.key) === true) &&
          !isMutedContent(post.content),
      ),
    [posts, muteVersion],
  );
  const statuses = useUserStatuses(visible);
  const own = useOwnReactions(
    visible.map((post: TimelinePost): string => post.id),
  );
  // Who reacted to the posts on screen, asked once for all of them.
  const reactions = useReactionSummaries(
    visible.map((post: TimelinePost): string => post.id),
  );
  const list = useRef<FlatList<TimelinePost>>(null);
  // The tab tapped again goes back to the top - but only the list that is
  // on screen; the others keep their place.
  const focused: boolean = useIsFocused();
  useEffect(
    (): (() => void) =>
      onAppEvent('scroll-to-top', (): void => {
        if (focused && active) {
          list.current?.scrollToOffset({ offset: 0, animated: true });
        }
      }),
    [focused, active],
  );

  // The new posts go in at the top; the reader goes there with them. Once
  // they are in, too: the list holds its place by the top visible row, and
  // would otherwise keep the reader below what was just let in.
  const toTop = useRef(false);
  const showNew = (): void => {
    onShowNew?.();
    toTop.current = true;
    list.current?.scrollToOffset({ offset: 0, animated: true });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the new posts are in
  useEffect((): void => {
    if (!toTop.current) return;
    toTop.current = false;
    list.current?.scrollToOffset({ offset: 0, animated: true });
  }, [posts]);

  return (
    <View style={styles.screen}>
      {error ? (
        <View style={styles.centre}>
          <Text style={styles.error}>{error}</Text>
        </View>
      ) : posts.length === 0 && loading ? (
        <View style={styles.centre}>
          <ActivityIndicator color="#89a8ff" />
          <Text style={styles.stage}>{stage || 'loading...'}</Text>
        </View>
      ) : posts.length === 0 ? (
        // Finished, and empty. Said so, rather than left looking like a
        // load that never ends.
        <View style={styles.centre}>
          <Text style={styles.empty}>{emptyMessage}</Text>
        </View>
      ) : (
        <FlatList
          ref={list}
          data={visible}
          keyExtractor={(p: TimelinePost) => p.key}
          // Posts landing above the reader (a load's later stages, a
          // refresh) push the list down, not the reader back. At the very
          // top the newest stay in view.
          maintainVisibleContentPosition={{
            minIndexForVisible: 0,
            autoscrollToTopThreshold: 10,
          }}
          extraData={{ sessionVersion, statuses, own, reactions }}
          ListHeaderComponent={
            pendingCount > 0 ? (
              <NewPostsRow count={pendingCount} onPress={showNew} />
            ) : undefined
          }
          renderItem={({ item }: { item: TimelinePost }) => (
            <PostRow
              post={item}
              status={statuses.get(item.pubkey) ?? null}
              own={own}
              reactions={reactions.get(item.id)}
              onOpenThread={openThread}
              onOpenProfile={openProfile}
              viaHashtag={hashtagFor?.(item) ?? null}
            />
          )}
          // Room for the compose button to sit over, so the last card can be
          // scrolled out from under it rather than staying half-covered.
          contentContainerStyle={[styles.listContent, column]}
          // About a screen before the end, not at it, so the next page is
          // usually there before the last post is.
          {...olderPostsListProps(older)}
          ListFooterComponent={
            older ? (
              <TimelineFooter state={older} hasPosts={posts.length > 0} />
            ) : undefined
          }
          ItemSeparatorComponent={() => <View style={styles.sep} />}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor="#89a8ff"
              colors={['#89a8ff']}
              progressBackgroundColor="#16233f"
            />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0b1220' },
  row: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  rowPressed: { backgroundColor: 'rgba(137,168,255,0.08)' },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#25406e',
  },
  avatarBlank: { opacity: 0.5 },
  // The row stretches its children: without this the face's button is as tall
  // as the whole post, and the column beside a picture or a quoted card opens
  // the person rather than the post. It is the face that means the person, not
  // the space under it.
  avatarTap: { alignSelf: 'flex-start' },
  // Below the "reposted" line, as on X: that line's mark sits above the face.
  avatarUnderLabel: { marginTop: 22 },
  rowBody: { flex: 1 },
  // As X lays it out: the mark in the avatar's column, the words where the
  // post's own text starts. Pulled left by the avatar and the gap after it.
  repostedBy: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: -52,
    marginBottom: 4,
  },
  repostedByMark: { width: 40, alignItems: 'flex-end', marginRight: 12 },
  repostedByName: {
    color: '#8ea0c0',
    fontSize: TYPE.meta,
    fontWeight: '700',
    flexShrink: 1,
  },
  repostedByWord: {
    color: '#8ea0c0',
    fontSize: TYPE.meta,
    fontWeight: '700',
    marginLeft: 4,
  },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: {
    color: '#e8eeff',
    fontWeight: '700',
    fontSize: TYPE.name,
    flexShrink: 1,
  },
  tagBadge: {
    color: '#89a8ff',
    fontSize: TYPE.small,
    borderWidth: 1,
    borderColor: '#25406e',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
    maxWidth: 140,
  },
  nip05: { color: '#5b6b88', fontSize: TYPE.meta, marginTop: 1 },
  time: { color: '#5b6b88', fontSize: TYPE.meta, marginLeft: 'auto' },
  status: {
    color: '#8fa3c7',
    fontSize: TYPE.meta,
    fontStyle: 'italic',
    marginTop: 2,
  },
  content: {
    color: '#b9c6de',
    fontSize: TYPE.body,
    lineHeight: TYPE.bodyLine,
    marginTop: 5,
  },
  link: { color: '#89a8ff' },
  // The buttons carry their own 44-point targets and share out the width,
  // up to a point: on a narrow phone they close up rather than run off it.
  actions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    maxWidth: 300,
    marginTop: 4,
    marginHorizontal: -11,
  },
  actionsOff: { opacity: 0.45 },
  warning: {
    marginTop: 6,
    borderWidth: 1,
    borderColor: '#4a3a1a',
    backgroundColor: '#221a0d',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  warningText: { color: '#ffd79a', fontSize: TYPE.label, lineHeight: 20 },
  warningHint: { color: '#8a7550', fontSize: TYPE.small, marginTop: 4 },
  listContent: { paddingBottom: 96 },
  sep: { height: 1, backgroundColor: 'rgba(148,163,184,0.14)' },
  newRow: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    backgroundColor: 'rgba(137,168,255,0.06)',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(148,163,184,0.14)',
  },
  newRowPressed: { backgroundColor: 'rgba(137,168,255,0.14)' },
  newRule: { flex: 1, height: 1, backgroundColor: 'rgba(137,168,255,0.35)' },
  newText: { color: '#89a8ff', fontSize: 13, fontWeight: '600' },
  footer: {
    paddingVertical: 22,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  footerText: { color: '#8ea0c0', fontSize: 13 },
  footerButton: {
    borderWidth: 1,
    borderColor: '#25406e',
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 7,
  },
  footerButtonText: { color: '#89a8ff', fontSize: 13, fontWeight: '600' },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  stage: { color: '#8ea0c0', fontSize: 13 },
  empty: {
    color: '#8ea0c0',
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    paddingHorizontal: 32,
  },
  error: { color: '#ff9a9a', fontSize: 13, paddingHorizontal: 24 },
});
