import { Linking, Share } from 'react-native';

export type ExternalShareApp = 'whatsapp' | 'telegram' | 'x' | 'email';

export const EXTERNAL_SHARE_APPS: ReadonlyArray<{ id: ExternalShareApp; name: string }> = [
  { id: 'whatsapp', name: 'WhatsApp' },
  { id: 'telegram', name: 'Telegram' },
  { id: 'x', name: 'X' },
  { id: 'email', name: 'Email' },
];

export function externalShareUrl(app: ExternalShareApp, link: string, message: string) {
  const text = [message, link].filter(Boolean).join('\n');
  switch (app) {
    case 'whatsapp': return `whatsapp://send?text=${encodeURIComponent(text)}`;
    case 'telegram': return `tg://msg_url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(message)}`;
    case 'x': return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`;
    case 'email': return `mailto:?subject=${encodeURIComponent('Shared from Roundup')}&body=${encodeURIComponent(text)}`;
  }
}

export async function shareLinkToApp(app: ExternalShareApp, link: string, message: string): Promise<'opened' | 'shared' | 'dismissed'> {
  try {
    await Linking.openURL(externalShareUrl(app, link, message));
    // Opening another app is a handoff, not proof that its user pressed Send.
    return 'opened';
  } catch {
    // Missing apps / unsupported handlers fall back to the OS chooser.
    const result = await Share.share({ message: [message, link].filter(Boolean).join('\n') });
    return result.action === Share.sharedAction ? 'shared' : 'dismissed';
  }
}
