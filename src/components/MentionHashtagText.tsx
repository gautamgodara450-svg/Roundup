import React, { memo } from 'react';
import { Linking, type StyleProp, type TextStyle, type TextProps } from 'react-native';
import { Text } from './AppText';

type Props = {
  children: string;
  numberOfLines?: number;
  onTextLayout?: TextProps['onTextLayout'];
  onMention?: (username: string) => void;
  onHashtag?: (hashtag: string) => void;
  onLink?: (url: string) => void;
  style?: StyleProp<TextStyle>;
  tokenStyle?: StyleProp<TextStyle>;
};

const TOKEN_PATTERN = /((?:https?:\/\/|www\.)[^\s<]+[^\s<.,!?;:)'"\]]|@[a-z0-9._]{1,32}|#[\p{L}\p{N}_]{1,64})/giu;

export default memo(function MentionHashtagText({
  children,
  numberOfLines,
  onTextLayout,
  onHashtag,
  onLink,
  onMention,
  style,
  tokenStyle,
}: Props) {
  const parts = children.split(TOKEN_PATTERN);
  return (
    <Text numberOfLines={numberOfLines} onTextLayout={onTextLayout} style={style}>
      {parts.map((part, index) => {
        if (!part) return null;
        const isMention = part.startsWith('@');
        const isHashtag = part.startsWith('#');
        const isLink = /^(?:https?:\/\/|www\.)/i.test(part);
        if (!isMention && !isHashtag && !isLink) return <React.Fragment key={`${index}-${part}`}>{part}</React.Fragment>;
        const handlePress = isMention && onMention
          ? () => onMention(part.slice(1))
          : isHashtag && onHashtag
            ? () => onHashtag(part.slice(1))
            : isLink
              ? () => {
                const normalizedLink = /^www\./i.test(part) ? `https://${part}` : part;
                return onLink ? onLink(normalizedLink) : Linking.openURL(normalizedLink).catch(() => undefined);
              }
              : undefined;
        return (
          <Text
            accessibilityRole={handlePress ? 'link' : undefined}
            key={`${index}-${part}`}
            onPress={handlePress}
            style={tokenStyle}>
            {part}
          </Text>
        );
      })}
    </Text>
  );
});
