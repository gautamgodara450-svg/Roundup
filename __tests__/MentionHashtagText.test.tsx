import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Linking, StyleSheet, Text } from 'react-native';

import MentionHashtagText from '../src/components/MentionHashtagText';

describe('MentionHashtagText', () => {
  test('renders mentions, hashtags and web links with the supplied interactive token style', async () => {
    const onMention = jest.fn();
    const onHashtag = jest.fn();
    const tokenStyle = { color: '#2563EB' };
    jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(
        <MentionHashtagText
          onHashtag={onHashtag}
          onMention={onMention}
          tokenStyle={tokenStyle}>
          {'Hello @alice visit https://roundup.example/post/1 and www.roundup.example then #Roundup.'}
        </MentionHashtagText>,
      );
    });

    const mention = renderer.root.findAllByType(Text).find(node => node.props.children === '@alice');
    const link = renderer.root.findAllByType(Text).find(node => node.props.children === 'https://roundup.example/post/1');
    const hashtag = renderer.root.findAllByType(Text).find(node => node.props.children === '#Roundup');
    const bareWebLink = renderer.root.findAllByType(Text).find(node => node.props.children === 'www.roundup.example');
    expect(StyleSheet.flatten(mention?.props.style)).toMatchObject(tokenStyle);
    expect(StyleSheet.flatten(link?.props.style)).toMatchObject(tokenStyle);
    expect(StyleSheet.flatten(hashtag?.props.style)).toMatchObject(tokenStyle);
    expect(StyleSheet.flatten(bareWebLink?.props.style)).toMatchObject(tokenStyle);

    await act(async () => mention?.props.onPress());
    await act(async () => link?.props.onPress());
    await act(async () => hashtag?.props.onPress());
    await act(async () => bareWebLink?.props.onPress());
    expect(onMention).toHaveBeenCalledWith('alice');
    expect(Linking.openURL).toHaveBeenCalledWith('https://roundup.example/post/1');
    expect(Linking.openURL).toHaveBeenCalledWith('https://www.roundup.example');
    expect(onHashtag).toHaveBeenCalledWith('Roundup');
  });
});
