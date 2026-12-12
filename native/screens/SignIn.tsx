import BrowseAsKey from '../components/BrowseAsKey';

/**
 * Signing in, and the fact that on a phone that means holding a key.
 *
 * The web build can lean on a NIP-07 extension and never see the secret. No
 * such thing exists here, so the choice is between pasting an `nsec` and
 * generating one - and either way the app holds the key. That is stated on
 * the screen rather than left to be inferred, because someone pasting their
 * real key deserves to know where it is about to live.
 *
 * The key goes to `setSessionPrivateKeyFromRaw`, shared with the web app,
 * which writes it through the secret store - the Android Keystore here, the
 * iOS Keychain when that build exists. It is never put in the ordinary
 * settings store, never logged, and never sent anywhere.
 */

import { generateSecretKey, nip19 } from 'nostr-tools';
import { useState } from 'react';
import {
  Alert,
  LayoutAnimation,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { emitAppEvent } from '../../src/common/app-events';
import {
  endSession,
  endSessionStored,
  getSessionNsec,
  storeSessionPrivateKey,
} from '../../src/common/session';
import type { PubkeyHex } from '../../types/nostr';
import { column } from '../lib/column';
import { showTimeline } from '../lib/navigation';

export default function SignIn({
  signedInAs,
  viewingAs,
  onChange,
}: {
  /** Holding this person's private key: posting is possible. */
  signedInAs: PubkeyHex | null;
  /** Reading this person's timeline with no key: posting is not. */
  viewingAs: PubkeyHex | null;
  onChange: (next: PubkeyHex | null) => void;
}) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<string | null>(null);
  // The secret-key box is folded: a screen whose first field asks for a
  // secret reads as a screen that wants your secret. Creating a key and
  // browsing as a public key ask for nothing, and come first.
  const [secretOpen, setSecretOpen] = useState(false);

  const adopt = async (raw: string): Promise<boolean> => {
    try {
      // Resolved only once the key is in the credential store: on a phone
      // "signed in" means "stored". Loading the key records the sign-in
      // itself, and ends any browsing.
      const next: PubkeyHex = await storeSessionPrivateKey(raw.trim());
      setDraft('');
      setError(null);
      onChange(next);
      // Every screen holding a viewer - the timeline above all - has to be
      // told. Without this, signing in as somebody else left the previous
      // account's following timeline on screen.
      emitAppEvent('session-changed');
      return true;
    } catch (e: any) {
      // The message is the library's or the store's, not the input:
      // echoing what was typed would put a private key on screen inside
      // an error.
      setError(`That key was not accepted: ${String(e?.message ?? e)}`);
      return false;
    }
  };

  const generate = async (): Promise<void> => {
    const nsec: string = nip19.nsecEncode(generateSecretKey());
    if (!(await adopt(nsec))) return;
    // The one sign-in that stays here: the backup is on this screen, and a
    // key nobody backed up is an account lost with the phone.
    Alert.alert(
      'A new key was created',
      'It exists only on this phone. Back it up now, or it is gone if the ' +
        'app is removed - there is nobody to reset it with.',
      [
        { text: 'Later', style: 'cancel', onPress: showTimeline },
        { text: 'Back up now' },
      ],
    );
  };

  const signOut = (): void => {
    Alert.alert('Sign out?', 'The key is deleted from this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: (): void => {
          // The session ends once the key is out of the store; a store
          // that refuses leaves the session standing and says so.
          void endSessionStored()
            .then((): void => {
              setRevealed(null);
              onChange(null);
              emitAppEvent('session-changed');
            })
            .catch((e: unknown): void => {
              Alert.alert(
                'Could not delete the key',
                `The credential store refused: ${String(
                  (e as Error)?.message ?? e,
                )}. You are still signed in.`,
              );
            });
        },
      },
    ]);
  };

  const stopBrowsing = (): void => {
    endSession();
    onChange(null);
    emitAppEvent('session-changed');
  };

  if (signedInAs) {
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[styles.content, column]}
      >
        <Text style={styles.title}>Signed in</Text>
        <Text style={styles.npub} selectable>
          {nip19.npubEncode(signedInAs)}
        </Text>

        <Text style={styles.section}>Back up your key</Text>
        <Text style={styles.body}>
          There is no account to recover. If this phone is lost and the key is
          not written down anywhere, the identity is gone.
        </Text>

        {revealed ? (
          <Text style={styles.secret} selectable>
            {revealed}
          </Text>
        ) : (
          <Pressable
            onPress={(): void => setRevealed(getSessionNsec())}
            style={styles.secondary}
          >
            <Text style={styles.secondaryText}>Show my nsec</Text>
          </Pressable>
        )}

        <Pressable onPress={signOut} style={styles.danger}>
          <Text style={styles.dangerText}>Sign out and delete the key</Text>
        </Pressable>
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, column]}
    >
      <Text style={styles.title}>Sign in</Text>

      {viewingAs ? (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>
            👁 Browsing as {nip19.npubEncode(viewingAs).slice(0, 16)}…{'\n'}
            Nothing can be posted. Sign in to write as yourself.
          </Text>
          <Pressable onPress={stopBrowsing} style={styles.noticeButton}>
            <Text style={styles.noticeButtonText}>Stop browsing</Text>
          </Pressable>
        </View>
      ) : null}
      <Text style={styles.body}>
        No account is needed. Your key is your identity.
      </Text>

      <Pressable onPress={(): void => void generate()} style={styles.button}>
        <Text style={styles.buttonText}>Create a new key</Text>
      </Pressable>

      {viewingAs ? null : (
        <BrowseAsKey
          onStarted={(pubkey: PubkeyHex): void => {
            onChange(pubkey);
            showTimeline();
          }}
        />
      )}

      <Pressable
        onPress={(): void => {
          LayoutAnimation.easeInEaseOut();
          setSecretOpen(!secretOpen);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: secretOpen }}
        style={styles.reveal}
      >
        <Text style={styles.revealText}>
          {secretOpen ? '▾' : '▸'} I have a secret key
        </Text>
      </Pressable>

      {secretOpen ? (
        <View style={styles.revealBody}>
          <Text style={styles.note}>Anyone with this key can post as you.</Text>
          {/* Announced to the platform as a password field so a password
              manager offers to fill it and, having taken one, to save it. An
              nsec is the only copy of an identity, and the people most likely
              to keep it somewhere sensible are exactly the ones using a
              manager - leaving the field anonymous means they have to go and
              find it by hand. */}
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="nsec1..."
            placeholderTextColor="#5b6b88"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            autoComplete="password"
            textContentType="password"
            importantForAutofill="yes"
            accessibilityLabel="Secret key"
            style={styles.input}
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Pressable
            onPress={(): void => {
              void adopt(draft).then((ok: boolean): void => {
                if (ok) showTimeline();
              });
            }}
            style={styles.secondary}
          >
            <Text style={styles.secondaryText}>Use this key</Text>
          </Pressable>
          <Text style={styles.note}>
            Stored in this phone's credential store. Signing out deletes it.
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0b1220' },
  content: { padding: 24, gap: 12 },
  title: { color: '#f5f8ff', fontSize: 22, fontWeight: '700' },
  section: {
    color: '#f5f8ff',
    fontSize: 15,
    fontWeight: '700',
    marginTop: 20,
  },
  body: { color: '#8ea0c0', fontSize: 13, lineHeight: 20 },
  npub: { color: '#89a8ff', fontSize: 12, marginTop: 4 },
  secret: {
    color: '#ffd79a',
    fontSize: 12,
    lineHeight: 18,
    backgroundColor: '#241b0f',
    borderRadius: 10,
    padding: 12,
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
    marginTop: 8,
  },
  error: { color: '#ff9a9a', fontSize: 12 },
  note: { color: '#5b6b88', fontSize: 12, lineHeight: 17 },
  reveal: {
    marginTop: 8,
    paddingTop: 18,
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(148,163,184,0.35)',
  },
  revealText: { color: '#cfd8ea', fontSize: 14, fontWeight: '700' },
  revealBody: { gap: 10 },
  notice: {
    backgroundColor: '#16233f',
    borderRadius: 10,
    padding: 12,
    gap: 10,
  },
  noticeText: { color: '#8ea0c0', fontSize: 12, lineHeight: 18 },
  noticeButton: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(207,216,234,0.45)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  noticeButtonText: { color: '#cfd8ea', fontSize: 12, fontWeight: '700' },
  button: {
    backgroundColor: '#89a8ff',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  buttonText: { color: '#0b1220', fontWeight: '700', fontSize: 15 },
  secondary: {
    borderWidth: 1,
    borderColor: '#25406e',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  secondaryText: { color: '#89a8ff', fontWeight: '700', fontSize: 15 },
  danger: {
    borderWidth: 1,
    borderColor: '#5c2733',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 24,
  },
  dangerText: { color: '#ff9a9a', fontWeight: '700', fontSize: 15 },
});
