/**
 * The reading column. On a phone it is the whole width; on an iPad or a wide
 * Android window it stops at a line length close to a phone's and sits in the
 * middle, so a timeline is still read top to bottom, one post after another.
 *
 * Put on a list's content, not on the list: the list keeps the full width, so
 * it scrolls from anywhere on the screen and its scroll bar is at the edge.
 */

import type { ViewStyle } from 'react-native';

export const COLUMN_MAX_WIDTH = 640;

export const column: ViewStyle = {
  width: '100%',
  maxWidth: COLUMN_MAX_WIDTH,
  alignSelf: 'center',
};
