// shadows.ts: every shadow the web app draws, by name. A component applies one with stylex.props(shadows.<name>);
// style/shadow-source refuses a boxShadow written anywhere else, so this file stays the whole list.
import * as stylex from '@stylexjs/stylex';
import { colors } from './theme.stylex.ts';

export const shadows = stylex.create({
  selectedControl: { boxShadow: `inset 2px 0 ${colors.cream}` },
  /** A review pin on the frame: a cream ring that holds on any footage, and a soft drop under it. */
  pinHalo: { boxShadow: `0 0 0 2px ${colors.cream}, 0 2px 8px ${colors.screen}` },
  /** The word being spoken in the voice lane: underlined in cobalt, the plan's colour for what's heard. */
  spokenUnderline: { boxShadow: `inset 0 -2px 0 ${colors.cobalt}` },
  /** A note dot ringed in the ground's dark, so it holds on a picture of its own colour. */
  groundRing: { boxShadow: `0 0 0 1px ${colors.ground}` },
  /** The tile the keys are on: a 2px accent ring past a 2px ground gap, which holds on bright artwork as on dark. */
  tileSelectedRing: { boxShadow: `0 0 0 2px ${colors.ground}, 0 0 0 4px ${colors.accent}` },
  /** A control floating over the page, as the plan's Comment button over a selection: lifted with a soft drop. */
  float: { boxShadow: `0 4px 14px ${colors.screen}` },
  /** The place you're in among siblings (a project's worktree switcher): a cream underline, the studio's mark for current. */
  currentUnderline: { boxShadow: `inset 0 -2px 0 ${colors.cream}` },
});
