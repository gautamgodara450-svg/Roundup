import React, { memo, useEffect, useRef, useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Archive, Ban, BookmarkX, Check, Copy, Eraser, EyeOff, Flag, Forward, Info, Pencil, Pin, PinOff, Reply, SlidersHorizontal, ThumbsDown, Trash2, UserCheck } from 'lucide-react-native';

import { POPUP_MENU_WIDTH, popupMenuHeight, popupMenuStyles } from '../theme/popupMenu';
import Motion from '../theme/motion';
import useReducedMotion from '../hooks/useReducedMotion';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

export type PostOptionAction =
  | 'archive_chat'
  | 'block'
  | 'block_user'
  | 'copy_message'
  | 'delete'
  | 'delete_comment'
  | 'delete_chat'
  | 'delete_for_me'
  | 'edit'
  | 'edit_comment'
  | 'forward_message'
  | 'hide_post'
  | 'message_info'
  | 'manage'
  | 'not_interested'
  | 'pin_comment'
  | 'unpin_comment'
  | 'report'
  | 'report_comment'
  | 'report_message'
  | 'report_user'
  | 'reply_message'
  | 'select_message'
  | 'unsave'
  | 'unblock_user'
  | 'unsend_message';
export type PostOptionsAnchor = { right: number; top: number };
const POST_OPTIONS_WIDTH = POPUP_MENU_WIDTH;

export function createPostOptionsAnchor(
  pageX: number,
  pageY: number,
  screenWidth: number,
  screenHeight: number,
  estimatedHeight = 190,
): PostOptionsAnchor {
  const horizontalMargin = 12;
  const maxRight = Math.max(horizontalMargin, screenWidth - POST_OPTIONS_WIDTH - horizontalMargin);
  return {
    right: Math.min(maxRight, Math.max(horizontalMargin, screenWidth - pageX - 18)),
    top: Math.max(horizontalMargin, Math.min(pageY + 8, screenHeight - estimatedHeight - 16)),
  };
}

type Props = {
  anchor: PostOptionsAnchor | null;
  isOwner: boolean;
  onAction: (action: PostOptionAction) => void;
  onClose: () => void;
  actions?: PostOptionAction[];
  reactions?: string[];
  onReaction?: (emoji: string) => void;
};

const OPTIONS = {
  archive_chat: { Icon: Archive, label: 'Archive chat' },
  block_user: { Icon: Ban, label: 'Block user' },
  edit: { Icon: Pencil, label: 'Edit post' },
  copy_message: { Icon: Copy, label: 'Copy' },
  edit_comment: { Icon: Pencil, label: 'Edit comment' },
  forward_message: { Icon: Forward, label: 'Forward' },
  hide_post: { Icon: EyeOff, label: 'Hide post' },
  message_info: { Icon: Info, label: 'Message info' },
  manage: { Icon: SlidersHorizontal, label: 'Manage post' },
  not_interested: { Icon: ThumbsDown, label: 'Not interested' },
  pin_comment: { Icon: Pin, label: 'Pin comment' },
  unpin_comment: { Icon: PinOff, label: 'Unpin comment' },
  delete: { Icon: Trash2, label: 'Delete post' },
  delete_chat: { Icon: Trash2, label: 'Delete chat' },
  report: { Icon: Flag, label: 'Report post' },
  block: { Icon: Ban, label: 'Block user' },
  unsave: { Icon: BookmarkX, label: 'Remove from saved' },
  delete_comment: { Icon: Trash2, label: 'Delete comment' },
  delete_for_me: { Icon: Eraser, label: 'Delete for me' },
  report_comment: { Icon: Flag, label: 'Report comment' },
  select_message: { Icon: Check, label: 'Select message' },
  unsend_message: { Icon: Trash2, label: 'Unsend message' },
  report_message: { Icon: Flag, label: 'Report message' },
  report_user: { Icon: Flag, label: 'Report user' },
  reply_message: { Icon: Reply, label: 'Reply' },
  unblock_user: { Icon: UserCheck, label: 'Unblock user' },
} as const;

export default memo(function PostOptionsPopover({ actions: customActions, anchor, isOwner, onAction, onClose, reactions, onReaction }: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const animation = useRef(new Animated.Value(0)).current;
  const transitionIdRef = useRef(0);
  const contentRef = useRef({ customActions, isOwner, reactions });
  contentRef.current = { customActions, isOwner, reactions };
  const [displayedAnchor, setDisplayedAnchor] = useState(anchor);
  const [displayedActions, setDisplayedActions] = useState<PostOptionAction[]>(
    () => customActions ?? (isOwner ? ['edit', 'manage', 'delete'] : ['hide_post', 'not_interested', 'report', 'block']),
  );
  const [displayedReactions, setDisplayedReactions] = useState(reactions);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [menuHeight, setMenuHeight] = useState(0);
  const reduceMotion = useReducedMotion();
  const { bottom, top } = useSafeAreaInsets();
  const estimatedMenuHeight = popupMenuHeight(displayedActions.length) + (displayedReactions?.length ? 50 : 0);
  const availableHeight = viewportHeight || 0;
  const safeMenuTop = displayedAnchor && availableHeight
    ? Math.max(top + 8, Math.min(displayedAnchor.top, availableHeight - Math.max(bottom, 12) - 64 - (menuHeight || estimatedMenuHeight)))
    : displayedAnchor?.top;

  useEffect(() => {
    const transitionId = ++transitionIdRef.current;
    animation.stopAnimation();
    if (anchor) {
      const { customActions: nextActions, isOwner: nextIsOwner, reactions: nextReactions } = contentRef.current;
      setDisplayedAnchor(anchor);
      setDisplayedActions(nextActions ?? (nextIsOwner ? ['edit', 'manage', 'delete'] : ['hide_post', 'not_interested', 'report', 'block']));
      setDisplayedReactions(nextReactions);
      animation.setValue(reduceMotion ? 1 : 0);
      if (!reduceMotion) {
        Animated.spring(animation, {
          ...Motion.spring,
          toValue: 1,
          useNativeDriver: true,
        }).start();
      }
    } else if (reduceMotion) {
      animation.setValue(0);
      setDisplayedAnchor(null);
    } else {
      Animated.timing(animation, {
        duration: Motion.fast,
        toValue: 0,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished && transitionIdRef.current === transitionId) setDisplayedAnchor(null);
      });
    }
    return () => animation.stopAnimation();
  }, [anchor, animation, reduceMotion]);

  return (
    <Modal
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={Boolean(displayedAnchor)}>
      <View style={styles.backdrop} onLayout={event => setViewportHeight(event.nativeEvent.layout.height)}>
        <Pressable accessibilityLabel="Close post options" accessibilityRole="button" disabled={!anchor} onPress={onClose} style={StyleSheet.absoluteFill} />
        {displayedAnchor ? (
          <Animated.View
            accessibilityViewIsModal
            pointerEvents={anchor ? 'auto' : 'none'}
            style={[
              styles.menu,
              { right: displayedAnchor.right, top: safeMenuTop },
              {
                opacity: animation,
                transform: [
                  { translateY: animation.interpolate({ inputRange: [0, 1], outputRange: [-5, 0] }) },
                  { scale: animation.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1] }) },
                ],
              },
            ]}
            onLayout={event => setMenuHeight(event.nativeEvent.layout.height)}>
            {displayedActions.map((action, index) => {
              const { Icon, label } = OPTIONS[action];
              const destructive = action === 'delete' || action === 'delete_chat' || action === 'delete_comment' || action === 'unsend_message' || action === 'block' || action === 'block_user';
              return (
                <React.Fragment key={action}>
                  {index > 0 && destructive ? <View style={styles.divider} /> : null}
                  <Pressable
                    accessibilityLabel={label}
                    accessibilityRole="button"
                    onPress={() => {
                      onClose();
                      requestAnimationFrame(() => onAction(action));
                    }}
                    style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}>
                    <Icon color={destructive ? palette.error : palette.onSurface} size={18} strokeWidth={2.1} />
                    <Text style={[styles.label, destructive && styles.dangerLabel]}>{label}</Text>
                  </Pressable>
                </React.Fragment>
              );
            })}
            {displayedReactions?.length ? (
              <View style={styles.reactionRow}>
                {displayedReactions.map(emoji => (
                  <Pressable
                    key={emoji}
                    accessibilityLabel={`React with ${emoji}`}
                    accessibilityRole="button"
                    onPress={() => {
                      onClose();
                      requestAnimationFrame(() => onReaction?.(emoji));
                    }}
                    style={({ pressed }) => [styles.reactionOption, pressed && styles.optionPressed]}>
                    <Text style={styles.reactionEmoji}>{emoji}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </Animated.View>
        ) : null}
      </View>
    </Modal>
  );
});

const createStyles = (palette: AppearanceColors) => {
  const shared = popupMenuStyles(palette);
  return StyleSheet.create({
  backdrop: { flex: 1 },
  menu: shared.menu,
  option: shared.item,
  reactionRow: { borderTopColor: palette.outlineVariant, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: 4, paddingVertical: 7 },
  reactionOption: { alignItems: 'center', borderRadius: 17, height: 34, justifyContent: 'center', flex: 1, minWidth: 0 },
  reactionEmoji: { fontSize: 21 },
  optionPressed: { backgroundColor: palette.secondaryContainer },
  label: shared.label,
  dangerLabel: { color: palette.error },
  divider: shared.divider,
});
};
