declare module 'react-native-create-thumbnail' {
  export function createThumbnail(options: {
    url: string;
    timeStamp?: number;
    maxWidth?: number;
    maxHeight?: number;
    cacheName?: string;
  }): Promise<{ path: string; width: number; height: number }>;
}
