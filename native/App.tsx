/**
 * Navigation: a bottom tab bar under a native stack.
 *
 * Tabs rather than a drawer, because the web build already moved to a tab bar
 * on narrow screens and because a tab bar is what the platform expects. The
 * stack sits above them, so opening a profile or a thread covers the tabs and
 * comes back with the system's own gesture.
 *
 * `@react-navigation/native-stack`, not expo-router. expo-router was the first
 * choice for its deep links - a Nostr client wants `nostr:` and npub URLs to
 * open a screen - and it had to go: it pulls react-native-reanimated 4.6,
 * which pulls react-native-worklets 0.12.1, outside the
 * `^0.7 || ^0.8 || ^0.9 || ^0.10` range expo-modules-core 57 declares. npm
 * only warns; the mismatch actually surfaces as a C++ error inside
 * expo-modules-core, `no member named 'executeSync'`, after two and a half
 * minutes of compiling. `expo-linking` still gives us the deep links.
 */

import {
  createNativeBottomTabNavigator,
  type NativeBottomTabIcon,
} from '@react-navigation/bottom-tabs/unstable';
import {
  getFocusedRouteNameFromRoute,
  type LinkingOptions,
  NavigationContainer,
  useNavigation,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { unstable_getMaterialSymbolSourceAsync } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { Image, Linking, Platform, Pressable, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { emitAppEvent, onAppEvent } from '../src/common/app-events';
import { ICONS, type IconName } from '../src/common/icons';
import { kvGet, kvRemove } from '../src/common/kv';
import { resolveNostrLink } from '../src/common/nostr-link';
import { hidesWallet } from '../src/common/platform';
import type { ReactionAggregate } from '../src/common/reaction-interactions';
import { getSession } from '../src/common/session';
import { hasAcceptedTerms } from '../src/common/terms';
import type { NostrEvent, PubkeyHex } from '../types/nostr';
import Icon from './components/Icon';
import ReactorsSheet from './components/ReactorsSheet';
import { fetchProfilesForPubkeys } from './lib/home-timeline';
import { navigationRef } from './lib/navigation';
import About from './screens/About';
import Chat from './screens/Chat';
import Compose from './screens/Compose';
import EditProfile from './screens/EditProfile';
import Feed from './screens/Feed';
import Hashtag from './screens/Hashtag';
import Likes from './screens/Likes';
import Messages from './screens/Messages';
import Notifications from './screens/Notifications';
import Profile from './screens/Profile';
import Relays from './screens/Relays';
import Search from './screens/Search';
import Settings from './screens/Settings';
import Terms from './screens/Terms';
import Thread from './screens/Thread';
import Wallet from './screens/Wallet';
import You from './screens/You';

/** What each tab is called on screen, which is not always its route name. */
const TAB_TITLES: Record<string, string> = {
  Feed: 'Home',
  Search: 'Search',
  Messages: 'DMs',
  Alerts: 'Alerts',
};

export type RootStackParamList = {
  Tabs: undefined;
  You: undefined;
  Settings: undefined;
  /** `quote`: the post being quoted (NIP-18), when composing a quote. */
  Compose: { quote?: NostrEvent } | undefined;
  Relays: undefined;
  /** `nip05`: a `name@domain` from a link, looked up on arrival. */
  Profile: { pubkey: PubkeyHex } | { nip05: string };
  /**
   * `reply` opens the thread with the composer already up. `relays` are the
   * hints an nevent carried: where the note is known to be, tried first.
   */
  Thread: { eventId: string; reply?: boolean; relays?: string[] };
  Chat: { peer: PubkeyHex; name: string };
  Wallet: undefined;
  Hashtag: { tag: string };
  /** Who gave one reaction to a post; `symbol` is the badge as drawn. */
  /** With no `entry`, who reposted the post instead of who reacted. */
  Reactors: {
    eventId: string;
    entry: ReactionAggregate | null;
    symbol: string;
  };
  Likes: undefined;
  About: undefined;
  EditProfile: undefined;
};

/**
 * Four tabs.
 *
 * A tab bar is a promise that these are the places you go often, and eight of
 * them was not that - it was a menu wearing a tab bar's clothes, with labels
 * truncated to fit. Global moved in beside Home, which is where it belongs;
 * the relay list, the account and the shared-code checks moved behind the
 * header button, because they are visited on purpose rather than by habit.
 */
export type TabParamList = {
  /** `which`: the list to show, when a link names one. */
  Feed: { which?: 'home' | 'global' } | undefined;
  Search: undefined;
  Messages: undefined;
  Alerts: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();
// The platform's own tab bar: UITabBarController on iOS, Material's bottom
// navigation on Android. One navigator for both; only where the icon comes
// from differs.
const Tabs = createNativeBottomTabNavigator<TabParamList>();

const TAB_ICONS: Record<keyof TabParamList, IconName> = {
  Feed: 'home',
  Search: 'search',
  Messages: 'messages',
  Alerts: 'alerts',
};

/**
 * The tab icons, from the shared table. iOS names an SF Symbol directly;
 * Android's tab bar takes images, so its Material Symbols are drawn once at
 * start-up. Null until they are.
 */
function useTabIcons(): Record<keyof TabParamList, NativeBottomTabIcon> | null {
  const sfIcons = (): Record<keyof TabParamList, NativeBottomTabIcon> =>
    Object.fromEntries(
      Object.entries(TAB_ICONS).map(([tab, name]) => [
        tab,
        // biome-ignore lint/suspicious/noExplicitAny: names from the shared table
        { type: 'sfSymbol', name: ICONS[name].sf as any },
      ]),
    ) as Record<keyof TabParamList, NativeBottomTabIcon>;
  const [icons, setIcons] = useState<Record<
    keyof TabParamList,
    NativeBottomTabIcon
  > | null>(Platform.OS === 'ios' ? sfIcons : null);
  useEffect((): void => {
    if (Platform.OS === 'ios') return;
    void Promise.all(
      Object.entries(TAB_ICONS).map(async ([tab, name]) => {
        const source = await unstable_getMaterialSymbolSourceAsync(
          // biome-ignore lint/suspicious/noExplicitAny: names from the shared table
          ICONS[name].material as any,
          24,
          '#ffffff',
        );
        return [tab, source ? { type: 'image', source } : undefined] as const;
      }),
    )
      .then((entries): void => {
        setIcons(
          Object.fromEntries(entries) as Record<
            keyof TabParamList,
            NativeBottomTabIcon
          >,
        );
      })
      // Undrawn icons are no reason to have no tabs: they go up without.
      .catch((): void => {
        setIcons({} as Record<keyof TabParamList, NativeBottomTabIcon>);
      });
  }, []);
  return icons;
}

const LAUNCH_URL_KEY: string = 'launch_url';

/**
 * Links into the app.
 *
 * A `nostr:` URI from another client, a `web+nostr:` one from a browser, a
 * link to nox.garden, or the app's own scheme: each names a person, a note
 * or a tag, and the shared resolver says which. The screen is pushed on top
 * of the tabs, so the back gesture returns to the timeline rather than to
 * nowhere. A link the resolver does not understand opens the front door.
 */
const linking: LinkingOptions<RootStackParamList> = {
  prefixes: ['nox://', 'nox:', 'nostr:', 'web+nostr:', 'https://nox.garden'],
  // A link left under `launch_url` opens once at the next launch, the way a
  // tapped link would. It is how store screenshots are taken in the
  // simulator, where opening a link from outside asks "Open in nox?" first
  // and nothing can answer it. Only the app's own storage can hold it.
  getInitialURL: async (): Promise<string | null> => {
    const url = await Linking.getInitialURL();
    if (url) return url;
    const staged: string | null = kvGet(LAUNCH_URL_KEY);
    if (staged) kvRemove(LAUNCH_URL_KEY);
    return staged;
  },
  getStateFromPath: (path: string) => {
    const target = resolveNostrLink(path);
    const home = { name: 'Tabs' as const };
    // The front door is the Following list, whichever tab was last open.
    if (!target) {
      return {
        routes: [
          {
            name: 'Tabs',
            state: { routes: [{ name: 'Feed', params: { which: 'home' } }] },
          },
        ],
      };
    }
    switch (target.kind) {
      case 'profile':
        return {
          routes: [
            home,
            { name: 'Profile', params: { pubkey: target.pubkey } },
          ],
        };
      case 'event':
        return {
          routes: [
            home,
            {
              name: 'Thread',
              params: { eventId: target.eventId, relays: target.relays },
            },
          ],
        };
      case 'hashtag':
        return {
          routes: [home, { name: 'Hashtag', params: { tag: target.tag } }],
        };
      case 'nip05':
        return {
          routes: [
            home,
            { name: 'Profile', params: { nip05: target.address } },
          ],
        };
      case 'global':
        return {
          routes: [
            {
              name: 'Tabs',
              state: {
                routes: [{ name: 'Feed', params: { which: 'global' } }],
              },
            },
          ],
        };
    }
  },
};

const theme = {
  dark: true,
  colors: {
    primary: '#89a8ff',
    background: '#0b1220',
    card: '#0b1220',
    text: '#f5f8ff',
    border: '#25406e',
    notification: '#ff9a9a',
  },
  fonts: {
    regular: { fontFamily: 'System', fontWeight: '400' as const },
    medium: { fontFamily: 'System', fontWeight: '500' as const },
    bold: { fontFamily: 'System', fontWeight: '700' as const },
    heavy: { fontFamily: 'System', fontWeight: '900' as const },
  },
};

/** An emoji stands in for an icon set until the app has one of its own. */
/**
 * Your profile, which the tab bar no longer has room to name.
 *
 * Shows your own face once there is one. A generic glyph in the corner is the
 * same button whoever is signed in, which is exactly the thing this button is
 * for telling you.
 */
function AccountButton() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [picture, setPicture] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState<boolean>(false);

  useEffect((): (() => void) => {
    const load = (): void => {
      const stored = kvGet('nostr_pubkey');
      setBrowsing(getSession().kind === 'read-only');
      if (!stored || !/^[0-9a-f]{64}$/i.test(stored)) {
        setPicture(null);
        return;
      }
      void fetchProfilesForPubkeys([stored.toLowerCase() as PubkeyHex])
        .then((profiles): void => {
          setPicture(profiles.get(stored.toLowerCase())?.picture ?? null);
        })
        .catch((): void => setPicture(null));
    };
    load();
    return onAppEvent('session-changed', load);
  }, []);

  return (
    <Pressable
      onPress={(): void => navigation.navigate('You')}
      hitSlop={12}
      style={{ paddingHorizontal: 16 }}
    >
      {picture ? (
        <Image
          source={{ uri: picture }}
          style={{
            width: 28,
            height: 28,
            borderRadius: 14,
            backgroundColor: '#25406e',
          }}
        />
      ) : (
        <Text style={{ fontSize: 20 }}>👤</Text>
      )}
      {/* Browsing as a key: the eye says so on every screen, so a read-only
          session is never mistaken for a sign-in. */}
      {browsing ? (
        <Text
          accessibilityLabel="Read-only session"
          style={{
            position: 'absolute',
            right: 8,
            bottom: -4,
            fontSize: 11,
            backgroundColor: '#0b1220',
            borderRadius: 8,
            paddingHorizontal: 2,
          }}
        >
          👁
        </Text>
      ) : null}
    </Pressable>
  );
}

/** Settings sit behind the profile, one step further in than the profile is. */
function SettingsButton() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  return (
    <Pressable
      onPress={(): void => navigation.navigate('Settings')}
      hitSlop={12}
      style={{ paddingHorizontal: 16 }}
    >
      <Icon name="settings" size={22} color="#f5f8ff" />
    </Pressable>
  );
}

function TabBar() {
  const icons = useTabIcons();
  if (!icons) return null;
  return (
    <Tabs.Navigator
      // iOS scrolls a list to the top when the status bar is tapped; Android
      // has no such gesture. Tapping the tab you are already on is the
      // gesture both platforms can share, and the one a reader reaches for.
      screenListeners={({ navigation, route }) => ({
        tabPress: (): void => {
          if (navigation.isFocused()) emitAppEvent('scroll-to-top', route.name);
        },
      })}
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: '#0b1220' },
        headerTintColor: '#f5f8ff',
        headerRight: () => <AccountButton />,
        // iOS 26 draws its own glass and ignores the background.
        tabBarStyle: { backgroundColor: '#0b1220' },
        tabBarActiveTintColor: '#89a8ff',
        tabBarInactiveTintColor: '#7283aa',
      }}
    >
      <Tabs.Screen
        name="Feed"
        component={Feed}
        options={{ title: 'Home', tabBarIcon: icons.Feed }}
      />
      <Tabs.Screen
        name="Search"
        component={Search}
        options={{ title: 'Search', tabBarIcon: icons.Search }}
      />
      <Tabs.Screen
        name="Messages"
        component={Messages}
        options={{ title: 'DMs', tabBarIcon: icons.Messages }}
      />
      <Tabs.Screen
        name="Alerts"
        component={Notifications}
        options={{ title: 'Alerts', tabBarIcon: icons.Alerts }}
      />
    </Tabs.Navigator>
  );
}

export default function App() {
  /**
   * Read once, synchronously, before the first frame. An asynchronous answer
   * would mean either a flash of the timeline behind the gate or a blank
   * screen while it resolves, and the first of those defeats the gate.
   */
  const [accepted, setAccepted] = useState<boolean>(hasAcceptedTerms);

  if (!accepted) {
    // No navigator underneath: there is nothing to reach past this, by a deep
    // link or otherwise.
    return (
      <SafeAreaProvider>
        <StatusBar style="light" />
        <Terms onAccept={(): void => setAccepted(true)} />
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <NavigationContainer ref={navigationRef} theme={theme} linking={linking}>
        <Stack.Navigator>
          <Stack.Screen
            name="Tabs"
            component={TabBar}
            // iOS labels Back with the previous screen's title. Without one
            // it read "Tabs"; it names the tab that was open instead.
            options={({ route }) => ({
              headerShown: false,
              title:
                TAB_TITLES[getFocusedRouteNameFromRoute(route) ?? 'Feed'] ??
                'Home',
            })}
          />
          <Stack.Screen
            name="You"
            component={You}
            options={{ title: 'You', headerRight: () => <SettingsButton /> }}
          />
          <Stack.Screen
            name="Settings"
            component={Settings}
            options={{ title: 'Settings' }}
          />
          <Stack.Screen
            name="Compose"
            component={Compose}
            options={{ title: 'New note' }}
          />
          <Stack.Screen
            name="Relays"
            component={Relays}
            options={{ title: 'Relays' }}
          />
          <Stack.Screen
            name="Profile"
            component={Profile}
            options={{ title: 'Profile' }}
          />
          <Stack.Screen
            name="Thread"
            component={Thread}
            options={{ title: 'Thread' }}
          />
          <Stack.Screen
            name="Reactors"
            component={ReactorsSheet}
            // The platform's own sheet: a grabber, half height, draggable to
            // full, dismissed by a swipe.
            options={{
              presentation: 'formSheet',
              sheetAllowedDetents: [0.5, 1],
              sheetGrabberVisible: true,
              // Material 3's sheet corners; iOS draws its own either way.
              sheetCornerRadius: 24,
              headerShown: false,
            }}
          />
          <Stack.Screen
            name="Hashtag"
            component={Hashtag}
            options={({ route }) => ({ title: `#${route.params.tag}` })}
          />
          <Stack.Screen
            name="Chat"
            component={Chat}
            options={({ route }) => ({ title: route.params.name })}
          />
          <Stack.Screen
            name="Likes"
            component={Likes}
            options={{ title: 'Likes' }}
          />
          <Stack.Screen
            name="EditProfile"
            component={EditProfile}
            options={{ title: 'Edit profile' }}
          />
          <Stack.Screen
            name="About"
            component={About}
            options={{ title: 'About Oboro' }}
          />
          {/* Not registered at all on iOS. A route that exists but is not
              linked to is still a route, and this one must not be reachable
              there by any means. */}
          {hidesWallet() ? null : (
            <Stack.Screen
              name="Wallet"
              component={Wallet}
              options={{ title: 'Wallet' }}
            />
          )}
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}
