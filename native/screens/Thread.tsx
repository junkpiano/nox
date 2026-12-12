import { readTopicTags } from '../../src/common/content-segments';
import type { ReactionAggregate } from '../../src/common/reaction-interactions';
import { fetchReposters } from '../../src/common/reaction-summary';
import { getSession } from '../../src/common/session';
import { canWrite } from '../../src/common/signer';
import ActionButton from '../components/ActionButton';
import EmojiPickerSheet from '../components/EmojiPickerSheet';
import { guardWrite, hasViewer, signInPrompt } from '../lib/read-only';
import { TYPE } from '../lib/type';
/**
 * One post and its replies.
 *
 * This screen is almost entirely shared code: `fetchEventById`,
 * `fetchRepliesForEvent` and `isEventDeleted` all come from the web app's
 * events-queries.ts, unchanged. What is written here is the arrangement.
 *
 * Deletion is checked rather than assumed. NIP-09 is a request, not an
 * erasure - the event is still on relays that chose to keep it - and a client
 * that ignores the request shows people something they asked to withdraw.
 */

import type { RouteProp } from '@react-navigation/native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { readClientName } from '../../src/common/client-tag';
import {
  contentWarningSummary,
  getContentWarning,
} from '../../src/common/content-warning';
import {
  cacheDeletionStatus,
  getCachedDeletionStatus,
} from '../../src/common/deletion-gate';
import {
  fetchRepliesForEvent,
  isEventDeleted,
} from '../../src/common/events-queries';
import { isMachineContent } from '../../src/common/machine-content';
import { fetchReferencedEvent } from '../../src/common/referenced-event';
import { replyParentOf } from '../../src/common/reply-target';
import { unwrapRepost } from '../../src/common/repost';
import { getRelays } from '../../src/features/relays/relays';
import type { NostrEvent, PubkeyHex } from '../../types/nostr';
import type { RootStackParamList } from '../App';
import EmojiText from '../components/EmojiText';
import PostBody from '../components/PostBody';
import { PostRow } from '../components/PostList';
import ReactionSummary from '../components/ReactionSummary';
import ReportSheet from '../components/ReportSheet';
import { customEmojiOf } from '../lib/avatar';
import { column } from '../lib/column';
import {
  decorateEvents,
  fetchProfilesForPubkeys,
  type ProfileMeta,
  type TimelinePost,
} from '../lib/home-timeline';
import {
  NotSignedInError,
  quickReaction,
  reactWith,
  replyToEvent,
  repostEvent,
  undoRepost,
} from '../lib/interact';
import { useOwnReactions } from '../lib/use-own-reactions';
import {
  countOwnReaction,
  useReactionSummaries,
} from '../lib/use-reaction-summaries';
import { useSessionVersion } from '../lib/use-session-version';
import { useUserStatuses } from '../lib/use-user-statuses';

type ThreadRoute = RouteProp<RootStackParamList, 'Thread'>;
type Nav = NativeStackNavigationProp<RootStackParamList>;

interface ThreadData {
  root: NostrEvent | null;
  deleted: boolean;
  /** Decorated like a timeline, so the same card draws them. */
  replies: TimelinePost[];
}

function timeAgo(createdAt: number): string {
  const seconds = Math.max(0, Math.floor(Date.now() / 1000) - createdAt);
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

/**
 * The name and face on a post.
 *
 * Fetched here rather than passed in, because a thread arrives as events and
 * the profiles are a separate question - the same one the timeline asks, so
 * the same cache answers it.
 */
function Author({
  pubkey,
  at,
  client,
  large = false,
}: {
  pubkey: PubkeyHex;
  at: number;
  /** NIP-89: what the event says it was posted with, if anything. */
  client: string | null;
  /** The subject of the page gets a larger face and name than a reply. */
  large?: boolean;
}) {
  const navigation = useNavigation<Nav>();
  const [meta, setMeta] = useState<ProfileMeta | null>(null);

  useEffect((): (() => void) => {
    let cancelled = false;
    void fetchProfilesForPubkeys([pubkey])
      .then((profiles): void => {
        if (!cancelled) {
          setMeta(profiles.get(pubkey) ?? null);
        }
      })
      .catch((): void => {});
    return (): void => {
      cancelled = true;
    };
  }, [pubkey]);

  return (
    <Pressable
      onPress={(): void => navigation.push('Profile', { pubkey })}
      style={styles.author}
      hitSlop={4}
    >
      {meta?.picture ? (
        <Image
          source={{ uri: meta.picture }}
          style={[styles.authorAvatar, large && styles.authorAvatarLarge]}
        />
      ) : (
        <View
          style={[
            styles.authorAvatar,
            large && styles.authorAvatarLarge,
            styles.authorAvatarBlank,
          ]}
        />
      )}
      <View style={styles.authorText}>
        <EmojiText
          text={meta?.name || `${pubkey.slice(0, 8)}...`}
          emoji={meta?.emoji}
          style={[styles.authorName, large && styles.authorNameLarge]}
          numberOfLines={1}
        />
        {meta?.nip05 ? (
          <Text style={styles.authorNip05} numberOfLines={1}>
            {meta.nip05}
          </Text>
        ) : null}
      </View>
      <Text style={styles.meta} numberOfLines={1}>
        {timeAgo(at)}
        {client ? ` · ${client}` : ''}
      </Text>
    </Pressable>
  );
}

export default function Thread({ route }: { route: ThreadRoute }) {
  const { eventId } = route.params;
  const [data, setData] = useState<ThreadData | null>(null);
  // The replies are a second round trip. Until it answers, the heading says
  // nothing rather than "No replies", which would be a claim the screen
  // cannot make yet.
  const [repliesLoading, setRepliesLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Whether you already liked or reposted this, from the shared book: the
  // relays are asked once, and a like made on a card shows here too.
  const own = useOwnReactions(
    data?.root
      ? [data.root.id, ...data.replies.map((reply): string => reply.id)]
      : [],
  );
  // Who reacted, for the root and every reply on screen, in one question.
  const reactions = useReactionSummaries(
    data?.root
      ? [data.root.id, ...data.replies.map((reply): string => reply.id)]
      : [],
  );
  const statuses = useUserStatuses(data?.replies ?? []);
  const liked: boolean = data?.root ? own.liked.has(data.root.id) : false;
  const reposted: boolean = data?.root ? own.reposted.has(data.root.id) : false;
  // How many reposted it: a number that opens the list of who.
  const [repostCount, setRepostCount] = useState<number>(0);
  // Asked again when your own repost of it changes, so reposting here shows.
  const countKey: string | null = data?.root
    ? `${data.root.id}:${reposted}`
    : null;
  useEffect((): (() => void) | undefined => {
    const rootId: string | undefined = countKey?.split(':')[0];
    if (!rootId) return undefined;
    let live: boolean = true;
    void fetchReposters(rootId, getRelays())
      .then((who): void => {
        if (live) setRepostCount(who.length);
      })
      .catch((): void => {});
    return (): void => {
      live = false;
    };
  }, [countKey]);
  const [liking, setLiking] = useState(false);
  const [picking, setPicking] = useState(false);
  // NIP-36: the author asked not to be shown unasked. The timeline and the
  // quote card cover such a post; opened directly - from a notification, a
  // link, a reply - the root was drawn in full. It is covered here too.
  const [revealed, setRevealed] = useState(false);
  // The screen is reused for the next thread; a reveal given to one post is
  // not given to the next.
  useEffect((): void => {
    setRevealed(false);
  }, [eventId]);
  const [reposting, setReposting] = useState(false);
  const [draft, setDraft] = useState('');
  const [reporting, setReporting] = useState(false);
  // The action row below is drawn from the session key, read at render.
  useSessionVersion();
  /**
   * The composer is behind the reply button rather than always up.
   *
   * A box asking you to write something, on every thread you open, is a
   * question nobody asked - and it pushed the replies themselves below the
   * fold on a phone. It opens straight away when the thread was reached by
   * tapping reply on a card, because there the question was asked.
   */
  const [replying, setReplying] = useState<boolean>(
    route.params.reply ?? false,
  );

  /**
   * The initial state is not enough on its own.
   *
   * `navigate` reuses a Thread already on the stack and only swaps its params,
   * so a screen opened once by the reply button kept its composer open for
   * every thread opened afterwards - a box appearing on a post nobody had
   * asked to answer.
   */
  // biome-ignore lint/correctness/useExhaustiveDependencies: eventId is the trigger - a different thread arriving in the same screen resets the box
  useEffect((): void => {
    setReplying(route.params.reply ?? false);
  }, [route.params.reply, route.params.eventId]);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(0);
  const navigation = useNavigation<Nav>();
  // One handler for every reply, so an unchanged reply is not drawn again.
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: `sent` is the trigger, not a read
  useEffect(() => {
    let cancelled = false;
    const relays = getRelays();

    (async (): Promise<void> => {
      try {
        // A link that arrived as an nevent says where the note is; those
        // relays are tried first, since ours may never have seen it.
        const fetched = await fetchReferencedEvent(eventId, relays, {
          hintRelays: route.params.relays ?? [],
        });
        if (cancelled) return;
        // A repost opened directly shows the note it reposted, never its
        // own content - which is that note as JSON. Without an embedded
        // copy the target is fetched, cache first.
        let root: NostrEvent | null = fetched;
        if (fetched) {
          const unwrapped = unwrapRepost(fetched);
          if (unwrapped.repostedBy) {
            root =
              unwrapped.event ??
              (unwrapped.targetId
                ? await fetchReferencedEvent(unwrapped.targetId, relays)
                : null);
            if (cancelled) return;
          }
        }
        if (!root) {
          setData({ root: null, deleted: false, replies: [] });
          setRepliesLoading(false);
          return;
        }

        // The post goes up now. It is usually already in the cache - you
        // tapped it in a list - and holding a spinner over it while two
        // more questions go out is what made opening a post feel slow.
        // What this session already learned about a withdrawal is applied
        // at once, so a post known to be gone is never drawn as present;
        // an answer from the relays replaces this a moment later.
        // What this session already learned. A later query that finds no
        // withdrawal does not undo it: `isEventDeleted` answers false for
        // a timeout as well as for a post nobody withdrew, and a post
        // known to be gone must not come back because a relay went quiet.
        const remembered: boolean = getCachedDeletionStatus(root.id) === true;
        setData({ root, deleted: remembered, replies: [] });
        setRepliesLoading(true);

        // Replies and the deletion check run together: neither depends on the
        // other, and the thread is not readable until both have answered.
        // Asked together, but applied as each answers: a withdrawal is
        // about the post and should not wait on a reply's avatar.
        const withdrawal: Promise<boolean> = isEventDeleted(
          root.id,
          root.pubkey as PubkeyHex,
          relays,
        );
        const repliesAnswer: Promise<NostrEvent[]> = fetchRepliesForEvent(
          root,
          relays,
        );
        void withdrawal.then((gone: boolean): void => {
          // Remembered for the session, so reopening this thread draws it
          // as withdrawn from the first frame instead of showing the body
          // again while the relays are asked - or leaving it up if they
          // have gone quiet since.
          if (gone) cacheDeletionStatus(root.id, true);
          if (cancelled || !gone) return;
          setData(
            (previous: ThreadData | null): ThreadData => ({
              root,
              deleted: true,
              replies: previous?.replies ?? [],
            }),
          );
        });
        const [deleted, replies] = await Promise.all([
          withdrawal,
          repliesAnswer,
        ]);
        if (cancelled) return;

        // Reached by a link or a notification, this screen bypasses the
        // timeline's filter, so it applies the same one - and then dresses
        // the replies the way the timeline dresses a post, so the same card
        // draws them: face, name, status, actions, quotes.
        const decorated = await decorateEvents(
          relays,
          replies.filter(
            (reply: NostrEvent): boolean => !isMachineContent(reply.content),
          ),
          { profiles: 'cached-then-relays' },
        );
        if (cancelled) return;
        setData({
          root,
          deleted: remembered || deleted,
          replies: [...decorated.posts].sort(
            (a: TimelinePost, b: TimelinePost): number =>
              a.createdAt - b.createdAt,
          ),
        });
        setRepliesLoading(false);
      } catch (e: any) {
        if (!cancelled) {
          setError(String(e?.message ?? e));
          setRepliesLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [eventId, sent]);

  if (error) {
    return (
      <View style={styles.centre}>
        <Text style={styles.error}>{error}</Text>
      </View>
    );
  }

  if (!data) {
    return (
      <View style={styles.centre}>
        <ActivityIndicator color="#89a8ff" />
      </View>
    );
  }

  if (!data.root) {
    return (
      <View style={styles.centre}>
        <Text style={styles.empty}>
          None of your relays has this event. It may exist elsewhere.
        </Text>
      </View>
    );
  }

  const root: NostrEvent = data.root;
  // What this note answers, when it answers something: the way up.
  const parent = replyParentOf(root);

  /** One place to report what a write actually did, rather than three. */
  const attempt = async (
    what: string,
    run: () => Promise<{ accepted: string[] }>,
    onDone: (by: PubkeyHex) => void,
  ): Promise<void> => {
    // Who is signing, taken now: the publish waits on the relays, and the
    // session may not be the same one when it comes back.
    const by: PubkeyHex | null = getSession().pubkey;
    try {
      const result = await run();
      if (result.accepted.length === 0) {
        Alert.alert('Not sent', `No relay accepted the ${what}.`);
        return;
      }
      if (by) onDone(by);
    } catch (e: any) {
      if (e instanceof NotSignedInError) {
        signInPrompt('Not signed in', 'Sign in to take part.');
      } else {
        Alert.alert(`Could not ${what}`, String(e?.message ?? e));
      }
    }
  };

  const like = async (
    reaction: ReactionAggregate = quickReaction(),
  ): Promise<void> => {
    setLiking(true);
    // Marked only once a relay has it: a like nobody stored is not a like, and
    // showing it as one would be a small lie that persists.
    await attempt(
      'reaction',
      () => reactWith(root, reaction),
      (by: PubkeyHex) => {
        own.mark(root.id, 'like', by);
        // The badge moves with the heart, as it does on a timeline card.
        countOwnReaction(root.id, reaction);
      },
    );
    setLiking(false);
  };

  // A custom emoji someone reacted with, offered for the viewer's own list.
  // The other badges are only counts: pressing them does nothing.
  const repost = async (): Promise<void> => {
    setReposting(true);
    await attempt(
      'repost',
      () => repostEvent(root),
      (by: PubkeyHex) => own.mark(root.id, 'repost', by),
    );
    setReposting(false);
  };

  // Asks the relays to delete your repost (NIP-09), after asking you.
  const unrepost = (): void => {
    Alert.alert('Undo repost?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Undo repost',
        style: 'destructive',
        onPress: (): void => {
          const by: PubkeyHex | null = getSession().pubkey;
          if (!by) return;
          setReposting(true);
          void undoRepost(root)
            .then(({ found, accepted }): void => {
              if (found > 0 && accepted === 0) {
                Alert.alert('Not sent', 'No relay accepted the request.');
              } else {
                own.unmark(root.id, 'repost', by);
              }
            })
            .catch((e: unknown): void => {
              Alert.alert(
                'Could not undo repost',
                String((e as Error)?.message ?? e),
              );
            })
            .finally((): void => setReposting(false));
        },
      },
    ]);
  };

  const reply = async (): Promise<void> => {
    const content = draft.trim();
    if (!content) return;
    setSending(true);
    await attempt(
      'reply',
      () => replyToEvent(root, content),
      (): void => {
        setDraft('');
        // Bumping this re-runs the thread load, so the reply appears where it
        // belongs rather than being pasted in optimistically at the end.
        setSent((n: number): number => n + 1);
      },
    );
    setSending(false);
  };

  return (
    <FlatList
      contentContainerStyle={column}
      style={styles.screen}
      data={data.replies}
      keyExtractor={(post: TimelinePost) => post.key}
      ListHeaderComponent={
        <View>
          <View style={styles.rootPost}>
            {/* Who wrote it. The screen showed a time and a body and nothing
                else, so an event page was a paragraph from nobody. The face
                and the name go to the person; the words are for reading. */}
            <Author
              pubkey={root.pubkey as PubkeyHex}
              at={root.created_at}
              client={readClientName(root.tags)}
              large
            />
            {parent ? (
              <Pressable
                onPress={(): void =>
                  navigation.push('Thread', {
                    eventId: parent.id,
                    relays: parent.relays,
                  })
                }
                hitSlop={6}
              >
                <Text style={styles.inReplyTo}>↩ In reply to another post</Text>
              </Pressable>
            ) : null}
            {data.deleted ? (
              <Text style={styles.deleted}>
                The author asked for this to be deleted.
              </Text>
            ) : isMachineContent(root.content) ? (
              <Text style={styles.deleted}>
                This note is data written for software, not text.
              </Text>
            ) : getContentWarning(root).hasWarning && !revealed ? (
              <Pressable
                onPress={(): void => setRevealed(true)}
                style={styles.warning}
                accessibilityRole="button"
              >
                <Text style={styles.warningText}>
                  ⚠️ {contentWarningSummary(getContentWarning(root))}
                </Text>
                <Text style={styles.warningHint}>Tap to show</Text>
              </Pressable>
            ) : (
              <PostBody
                content={root.content}
                textStyle={styles.rootContent}
                linkStyle={styles.link}
                emoji={customEmojiOf(root.tags)}
                topics={readTopicTags(root.tags)}
              />
            )}
          </View>
          {/* Who reacted, counted. Under the post and above the actions:
              it is about the post, not about what you can do to it. */}
          {data.deleted ? null : (
            <ReactionSummary
              eventId={root.id}
              entries={reactions.get(root.id)}
            />
          )}
          {!data.deleted && repostCount > 0 ? (
            <Pressable
              onPress={(): void =>
                navigation.navigate('Reactors', {
                  eventId: root.id,
                  entry: null,
                  symbol: '',
                })
              }
              hitSlop={8}
              style={styles.repostCount}
              accessibilityRole="button"
            >
              <Text style={styles.repostCountText}>
                <Text style={styles.repostCountNumber}>{repostCount}</Text>
                {repostCount === 1 ? ' repost' : ' reposts'}
              </Text>
            </Pressable>
          ) : null}
          {hasViewer() && !data.deleted ? (
            <View style={[styles.actions, !canWrite() && styles.actionsOff]}>
              <View style={styles.actionRow}>
                {/* The same button whether the box is open or shut. It
                    relabelled itself "Cancel", which reads as cancelling
                    the post rather than closing a composer. */}
                <ActionButton
                  icon="reply"
                  label="Reply"
                  done={replying}
                  onPress={(): void => {
                    if (!guardWrite()) return;
                    setReplying((open) => !open);
                  }}
                />
                <ActionButton
                  icon="repost"
                  label="Repost"
                  done={reposted}
                  busy={reposting}
                  disabled={reposting}
                  onPress={(): void => {
                    if (!guardWrite()) return;
                    if (reposted) unrepost();
                    else void repost();
                  }}
                />
                <ActionButton
                  icon={liked ? 'liked' : 'like'}
                  label={`React with ${quickReaction().content}`}
                  done={liked}
                  busy={liking}
                  disabled={liked}
                  onPress={(): void => {
                    if (guardWrite()) void like();
                  }}
                />
                <ActionButton
                  icon="react"
                  label="Add reaction"
                  disabled={liking}
                  onPress={(): void => {
                    if (guardWrite()) setPicking(true);
                  }}
                />
                <EmojiPickerSheet
                  visible={picking}
                  viewer={getSession().pubkey}
                  onClose={(): void => setPicking(false)}
                  onPick={(reaction: ReactionAggregate): void => {
                    void like(reaction);
                  }}
                />
                {/* A post can be reported by anyone who can sign, including
                    somebody who does not want to mute the author - so it sits
                    with the other post actions rather than on the profile. */}
                <ActionButton
                  icon="report"
                  label="Report"
                  onPress={(): void => {
                    if (guardWrite()) setReporting(true);
                  }}
                />
              </View>

              {replying ? (
                <>
                  <TextInput
                    value={draft}
                    onChangeText={setDraft}
                    placeholder="Write a reply"
                    placeholderTextColor="#5b6b88"
                    multiline
                    autoFocus
                    style={styles.replyInput}
                  />
                  <Pressable
                    onPress={reply}
                    disabled={sending || draft.trim().length === 0}
                    style={[
                      styles.replyButton,
                      (sending || draft.trim().length === 0) &&
                        styles.actionOff,
                    ]}
                  >
                    <Text style={styles.replyButtonText}>
                      {sending ? 'Sending...' : 'Send reply'}
                    </Text>
                  </Pressable>
                </>
              ) : null}
            </View>
          ) : null}

          <Text style={styles.replyHeading}>
            {repliesLoading
              ? 'Replies…'
              : data.replies.length === 0
                ? 'No replies'
                : `${data.replies.length} ${data.replies.length === 1 ? 'reply' : 'replies'}`}
          </Text>
        </View>
      }
      ListFooterComponent={
        <ReportSheet
          visible={reporting}
          target={root.pubkey as PubkeyHex}
          eventId={root.id}
          onClose={(): void => setReporting(false)}
        />
      }
      ItemSeparatorComponent={() => <View style={styles.sep} />}
      renderItem={({ item }: { item: TimelinePost }) => (
        <PostRow
          post={item}
          status={statuses.get(item.pubkey) ?? null}
          own={own}
          reactions={reactions.get(item.id)}
          onOpenThread={openThread}
          onOpenProfile={openProfile}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  repostCount: {
    alignSelf: 'flex-start',
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  repostCountText: { color: '#8ea0c0', fontSize: TYPE.meta },
  repostCountNumber: { color: '#e8eeff', fontWeight: '700' },
  screen: { flex: 1, backgroundColor: '#0b1220' },
  rootPost: { padding: 16 },
  rootContent: {
    color: '#e8eeff',
    fontSize: TYPE.lead,
    lineHeight: TYPE.leadLine,
    marginTop: 6,
  },
  warning: {
    borderWidth: 1,
    borderColor: '#4a3a1a',
    backgroundColor: '#221a0d',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 8,
  },
  warningText: { color: '#ffd79a', fontSize: TYPE.label, lineHeight: 20 },
  warningHint: { color: '#8a7550', fontSize: TYPE.small, marginTop: 4 },
  inReplyTo: { color: '#89a8ff', fontSize: TYPE.meta, marginBottom: 8 },
  deleted: {
    color: '#8ea0c0',
    fontSize: 14,
    fontStyle: 'italic',
    marginTop: 6,
  },
  author: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
  },
  authorAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#25406e',
  },
  authorAvatarLarge: { width: 44, height: 44, borderRadius: 22 },
  authorAvatarBlank: { opacity: 0.5 },
  authorText: { flex: 1 },
  authorName: { color: '#e8eeff', fontWeight: '700', fontSize: TYPE.name },
  authorNameLarge: { fontSize: TYPE.lead },
  authorNip05: { color: '#5b6b88', fontSize: TYPE.meta, marginTop: 1 },
  meta: { color: '#5b6b88', fontSize: TYPE.meta },
  likeButton: {
    marginHorizontal: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#25406e',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  actions: { paddingHorizontal: 16, paddingBottom: 12, gap: 10 },
  actionsOff: { opacity: 0.45 },
  // No box. Four boxed buttons across the width read as a toolbar louder
  // than the post; a card's row is bare marks, and this is a card's row.
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    maxWidth: 300,
    marginHorizontal: -11,
  },
  action: { paddingVertical: 6 },
  actionOff: { opacity: 0.5 },
  link: { color: '#89a8ff' },
  replyInput: {
    borderWidth: 1,
    borderColor: '#25406e',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#e8eeff',
    fontSize: 14,
    backgroundColor: '#101a2e',
    minHeight: 72,
    textAlignVertical: 'top',
  },
  replyButton: {
    backgroundColor: '#89a8ff',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  replyButtonText: { color: '#0b1220', fontWeight: '700', fontSize: 14 },
  replyHeading: {
    color: '#8ea0c0',
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: '#101a2e',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: 'rgba(148,163,184,0.14)',
  },
  reply: { paddingHorizontal: 16, paddingVertical: 14 },
  replyPressed: { backgroundColor: 'rgba(137,168,255,0.08)' },
  replyContent: {
    color: '#b9c6de',
    fontSize: 14,
    lineHeight: 20,
    marginTop: 4,
  },
  sep: { height: 1, backgroundColor: 'rgba(148,163,184,0.14)' },
  centre: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0b1220',
    padding: 24,
  },
  error: { color: '#ff9a9a', fontSize: 13 },
  empty: { color: '#5b6b88', fontSize: 13, textAlign: 'center' },
});
