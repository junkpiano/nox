import BrowseAsKey from '../components/BrowseAsKey';
import { openSignIn } from '../lib/navigation';
/**
 * The home timeline: the people you follow.
 *
 * Everything below the presentation is shared with the web app - the follow
 * list, the relay sockets, the relay list itself. The list itself is
 * `components/PostList`, shared in turn with the global timeline, because the
 * two differ only in which events they ask for.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { onAppEvent } from '../../src/common/app-events';
import type { TimelineKey } from '../../src/common/db/types';
import { rememberedFollows } from '../../src/common/events-queries';
import {
  followedHashtagOf,
  getFollowedHashtags,
} from '../../src/common/interests';
import { kvGet } from '../../src/common/kv';
import type { PubkeyHex } from '../../types/nostr';
import PostList from '../components/PostList';
import {
  loadHomeTimeline,
  loadNewerPosts,
  type TimelineFilter,
  type TimelinePost,
} from '../lib/home-timeline';
import { useNewPosts } from '../lib/use-new-posts';
import { mergeTimelinePosts, useOlderPosts } from '../lib/use-older-posts';
import { column } from '../lib/column';

/** The same key the web app stores the viewer's pubkey under. */
const PUBKEY_KEY = 'nostr_pubkey';

function readStoredPubkey(): PubkeyHex | null {
  const stored = kvGet(PUBKEY_KEY);
  return stored && /^[0-9a-f]{64}$/i.test(stored)
    ? (stored.toLowerCase() as PubkeyHex)
    : null;
}

/**
 * Nobody is here yet. Two ways in: sign in, or look around as a public key
 * - the shared read-only session, so every screen agrees about whose
 * timeline this is and that nothing can be posted.
 */
function IdentityPrompt({ onChosen }: { onChosen: (key: PubkeyHex) => void }) {
  return (
    <View style={[styles.prompt, column]}>
      <Text style={styles.promptTitle}>Whose timeline?</Text>
      <Text style={styles.promptSub}>
        Home shows posts from people you follow. Sign in, or browse as a public
        key.
      </Text>
      <Pressable onPress={openSignIn} style={styles.button}>
        <Text style={styles.buttonText}>Sign in</Text>
      </Pressable>
      <BrowseAsKey onStarted={onChosen} />
    </View>
  );
}

export default function Home({ active = true }: { active?: boolean }) {
  const [pubkey, setPubkey] = useState<PubkeyHex | null>(readStoredPubkey);
  const [posts, setPosts] = useState<TimelinePost[]>([]);
  const [stage, setStage] = useState('');
  const [stats, setStats] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  // How many people the follow list named, once a load has read it. Null
  // until then: an empty timeline whose list was never read is not "you
  // follow nobody".
  const [follows, setFollows] = useState<number | null>(null);
  // Each load is numbered. A load still in flight when the account changes
  // must not land the previous account's posts, filter and cursor on top of
  // the new account's; only the latest load may write.
  const loadGeneration = useRef(0);
  // The question the load asked, so the poll for newer posts asks the same.
  const [filter, setFilter] = useState<TimelineFilter | null>(null);
  const { pendingCount, showNew, forget } = useNewPosts(
    filter,
    posts,
    setPosts,
  );
  const [oldestCreatedAt, setOldestCreatedAt] = useState<number | null>(null);
  const [cacheKey, setCacheKey] = useState<TimelineKey | null>(null);
  const older = useOlderPosts({
    filter,
    oldestCreatedAt,
    cacheKey,
    posts,
    setPosts,
    busy: loading || refreshing,
    active,
  });

  const load = useCallback(
    async (viewer: PubkeyHex): Promise<void> => {
      const mine: number = ++loadGeneration.current;
      const live = (): boolean => mine === loadGeneration.current;
      setLoading(true);
      // A full load shows everything, so nothing is waiting any more.
      forget();
      try {
        const result = await loadHomeTimeline(
          viewer,
          (stage: string): void => {
            if (live()) setStage(stage);
          },
          {
            // What the cache held goes up at once; the relays follow, and
            // the refresh spinner says so until they have.
            onCached: (cached: TimelinePost[]): void => {
              if (!live()) return;
              setPosts(cached);
              setLoading(false);
              setRefreshing(true);
            },
            // The relays have answered; the names and the withdrawal
            // check have not. The posts go up now and are replaced when
            // they are dressed.
            onFetched: (posts: TimelinePost[]): void => {
              if (!live()) return;
              setPosts(posts);
              setLoading(false);
              setRefreshing(true);
            },
          },
        );
        if (!live()) return;
        setFollows(result.stats.follows);
        setPosts(result.posts);
        setFilter(result.filter);
        setOldestCreatedAt(result.oldestCreatedAt);
        setCacheKey(result.cacheKey);
        setStats(
          `${result.stats.follows ?? '?'} follows / ${result.stats.events} events / ` +
            `${result.stats.profiles} profiles / ${result.stats.relays} relays / ` +
            `${(result.stats.ms / 1000).toFixed(1)}s` +
            (result.stats.muted > 0
              ? ` / ${result.stats.muted} muted hidden`
              : ''),
        );
        setError(null);
      } catch (e: any) {
        if (live()) setError(String(e?.message ?? e));
      } finally {
        if (live()) {
          setLoading(false);
          setRefreshing(false);
          setStage('');
        }
      }
    },
    [forget],
  );

  useEffect(() => {
    if (pubkey) void load(pubkey);
  }, [pubkey, load]);

  /**
   * Follow the account, not the first value that was in storage.
   *
   * Signing in as somebody else used to leave the previous account's timeline
   * on screen: this screen read the pubkey once at mount and nothing ever told
   * it otherwise. The posts are cleared as well as reloaded, so the gap shows
   * a spinner rather than the last person's following list.
   */
  useEffect(
    (): (() => void) =>
      onAppEvent('session-changed', (): void => {
        const next: PubkeyHex | null = readStoredPubkey();
        // Whatever load is still out belongs to the previous account.
        loadGeneration.current += 1;
        setPosts([]);
        setFilter(null);
        setFollows(null);
        forget();
        setStats('');
        setError(null);
        setPubkey(next);
      }),
    [forget],
  );

  /**
   * Pull-to-refresh asks for the newer side only. The pages already read
   * further back stay, and so does the cursor: a refresh is not a reload.
   * With nothing on screen yet there is nothing to be newer than, and the
   * first load runs instead.
   */
  const onRefresh = useCallback(async (): Promise<void> => {
    if (!pubkey) return;
    // A refresh is numbered like a load: one still out when the account
    // changes must not merge the previous account's posts into this one's.
    const mine: number = ++loadGeneration.current;
    const live = (): boolean => mine === loadGeneration.current;
    setRefreshing(true);
    try {
      if (!filter || posts.length === 0) {
        await load(pubkey);
        return;
      }
      const newest: number = Math.max(
        ...posts.map((post: TimelinePost): number => post.createdAt),
      );
      const fresh: TimelinePost[] = await loadNewerPosts(filter, newest + 1);
      if (!live()) return;
      setPosts((previous: TimelinePost[]): TimelinePost[] =>
        mergeTimelinePosts(previous, fresh),
      );
      forget();
    } catch {
      // The posts on screen are still the posts on screen.
    } finally {
      if (live()) setRefreshing(false);
    }
  }, [pubkey, filter, posts, load, forget]);

  // A hashtag followed or unfollowed changes the question, not just its answer.
  useEffect(
    (): (() => void) =>
      onAppEvent('interests-updated', (): void => {
        // The old question's poll stops first: a late answer to it would
        // put posts from an unfollowed tag back in the waiting row.
        setFilter(null);
        forget();
        if (pubkey) void load(pubkey);
      }),
    [pubkey, load, forget],
  );

  // The follow list on the relays differed from the one this load started
  // with: the question changes, so the timeline is asked again.
  useEffect(
    (): (() => void) =>
      onAppEvent('follows-updated', (): void => {
        setFilter(null);
        forget();
        if (pubkey) void load(pubkey);
      }),
    [pubkey, load, forget],
  );

  // A note just posted belongs at the top of this list, which includes the
  // viewer's own. An empty list is reloaded outright, since it has nothing
  // to be newer than and the poll does not run on it.
  useEffect(
    (): (() => void) =>
      onAppEvent('note-published', (): void => {
        void onRefresh();
      }),
    [onRefresh],
  );

  // Why a stranger's post is here, worked out once per load: Home loads
  // again whenever the follow list or the hashtags change.
  const reasons = useMemo((): Map<string, string> => {
    const out: Map<string, string> = new Map();
    const hashtags: string[] = getFollowedHashtags(pubkey);
    if (!pubkey || hashtags.length === 0) return out;
    const follows: Set<string> = new Set(rememberedFollows(pubkey) ?? []);
    for (const post of posts) {
      if (post.repostedBy) continue;
      const tag: string | null = followedHashtagOf(
        post.event,
        pubkey,
        follows,
        hashtags,
      );
      if (tag) out.set(post.key, tag);
    }
    return out;
  }, [pubkey, posts]);
  const hashtagFor = useCallback(
    (post: TimelinePost): string | null => reasons.get(post.key) ?? null,
    [reasons],
  );

  if (!pubkey) {
    return <IdentityPrompt onChosen={setPubkey} />;
  }

  return (
    <PostList
      active={active}
      posts={posts}
      hashtagFor={hashtagFor}
      stats={stats}
      stage={stage}
      error={error}
      refreshing={refreshing}
      onRefresh={onRefresh}
      loading={loading}
      emptyMessage={
        follows === 0
          ? 'You are not following anyone yet. Posts from people you follow appear here.'
          : follows === null
            ? 'No follow list was found on your relays.'
            : 'No recent posts from the people you follow.'
      }
      pendingCount={pendingCount}
      onShowNew={showNew}
      older={older}
    />
  );
}

const styles = StyleSheet.create({
  prompt: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
    gap: 12,
    backgroundColor: '#0b1220',
  },
  promptTitle: { color: '#f5f8ff', fontSize: 22, fontWeight: '700' },
  promptSub: {
    color: '#8ea0c0',
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 8,
  },
  input: {
    borderWidth: 1,
    borderColor: '#25406e',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#e8eeff',
    fontSize: 14,
    backgroundColor: '#101a2e',
  },
  error: { color: '#ff9a9a', fontSize: 13 },
  button: {
    backgroundColor: '#89a8ff',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 4,
  },
  buttonText: { color: '#0b1220', fontWeight: '700', fontSize: 15 },
});
