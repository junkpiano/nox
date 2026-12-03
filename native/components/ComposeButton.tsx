/**
 * The round ✎ button that opens a new note, on the timeline and on profiles.
 *
 * Only with a key. A compose button that opens a screen which can only say
 * "not signed in" is a worse answer than not offering it.
 */

import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { ReactElement } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { getSessionPrivateKey } from '../../src/common/session';
import type { RootStackParamList } from '../App';
import { useSessionVersion } from '../lib/use-session-version';

export default function ComposeButton({
  bottom,
}: {
  /** Distance from the screen's bottom edge, clear of any tab bar. */
  bottom: number;
}): ReactElement | null {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  // The key is read at render; this re-reads it once it arrives.
  useSessionVersion();
  if (!getSessionPrivateKey()) return null;
  return (
    <Pressable
      onPress={(): void => navigation.navigate('Compose')}
      accessibilityRole="button"
      accessibilityLabel="New note"
      style={[styles.fab, { bottom }]}
    >
      <Text style={styles.fabText}>✎</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#89a8ff',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    zIndex: 10,
  },
  fabText: { color: '#0b1220', fontSize: 24, fontWeight: '700' },
});
