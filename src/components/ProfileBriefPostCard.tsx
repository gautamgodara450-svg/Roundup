import React, { memo, useEffect, useRef, useState } from 'react';
import { Image } from 'react-native';
import FeedCard from './FeedCard';
import { getPostInteractionSettings, getPostMediaThumbnailUrls, getPostMediaUrls, hydratePostPlayback, postContainsVideo, type PostRow } from '../services/appwriteContent';
import { splitPostCaption } from '../utils/postText';
import { formatPostTime } from '../utils/postTime';
import type { PostOptionsAnchor } from './PostOptionsPopover';
import { getCachedFeedPhotoDimensions, rememberFeedPhotoDimensions } from '../utils/feedPhotoDimensionsCache';

type Props = {
  navigation: any;
  currentUserId?: string;
  avatarUrl?: string;
  username: string;
  post: PostRow;
  reaction?: 'like' | 'dislike';
  saved: boolean;
  onReact: (post: PostRow, reaction: 'like' | 'dislike') => void;
  onSave: (post: PostRow) => void;
  onShare: (post: PostRow) => void;
  onOptions: (post: PostRow, anchor: PostOptionsAnchor) => void;
  isVisible?: boolean;
  thumbnailUrl?: string;
};

/** Every profile section uses the same post UI and interactions as Home. */
export default memo(function ProfileBriefPostCard({
  navigation, currentUserId, avatarUrl, username, post, reaction, saved,
  onReact, onSave, onShare, onOptions, isVisible = false, thumbnailUrl,
}: Props) {
  const postRef = useRef(post);
  postRef.current = post;
  const mediaSourceKey = [post.mediaUrl, ...(post.mediaUrls ?? [])].join('|');
  const playbackKey = `${currentUserId || ''}:${post.$id}:${mediaSourceKey}`;
  const [authorizedPlayback, setAuthorizedPlayback] = useState<{
    key: string;
    playbackUrls: string[];
    playbackThumbnailUrl?: string;
    playbackThumbnailUrls?: string[];
  }>();
  const hasMedia = getPostMediaUrls(post).length > 0;
  const posterUrl = thumbnailUrl || getPostMediaThumbnailUrls(post)[0];
  const [posterRatio, setPosterRatio] = useState<{ url: string; ratio: number }>();
  const cachedPoster = posterUrl ? getCachedFeedPhotoDimensions([posterUrl])[posterUrl] : undefined;
  const videoAspectRatio = posterRatio && posterRatio.url === posterUrl
    ? posterRatio.ratio
    : cachedPoster ? cachedPoster.width / cachedPoster.height : undefined;
  useEffect(() => {
    if (!posterUrl || !postContainsVideo(postRef.current)) return;
    const cached = getCachedFeedPhotoDimensions([posterUrl])[posterUrl];
    if (cached) {
      setPosterRatio({ url: posterUrl, ratio: cached.width / cached.height });
      return;
    }
    let mounted = true;
    Image.getSize(posterUrl, (posterWidth, posterHeight) => {
      if (!posterWidth || !posterHeight) return;
      rememberFeedPhotoDimensions(posterUrl, posterWidth, posterHeight);
      if (mounted) setPosterRatio({ url: posterUrl, ratio: posterWidth / posterHeight });
    }, () => undefined);
    return () => { mounted = false; };
  }, [posterUrl]);
  useEffect(() => {
    if (!hasMedia || !postContainsVideo(postRef.current) || !isVisible) return;
    let mounted = true;
    hydratePostPlayback([postRef.current]).then(([authorized]) => {
      if (mounted && authorized?.playbackUrls?.length) setAuthorizedPlayback({
        key: playbackKey,
        playbackUrls: authorized.playbackUrls,
        playbackThumbnailUrl: authorized.playbackThumbnailUrl,
        playbackThumbnailUrls: authorized.playbackThumbnailUrls,
      });
    }).catch(() => undefined);
    return () => { mounted = false; };
  }, [hasMedia, isVisible, playbackKey]);
  const playablePost = authorizedPlayback?.key === playbackKey
    ? { ...post, ...authorizedPlayback }
    : post;
  const { title, body } = splitPostCaption(post.caption?.trim() || '');
  const mediaThumbnails = hasMedia ? getPostMediaThumbnailUrls(playablePost) : [];
  if (thumbnailUrl && mediaThumbnails.length && postContainsVideo(post) && !playablePost.playbackThumbnailUrl) {
    mediaThumbnails[0] = thumbnailUrl;
  }
  return <FeedCard
    compactProfileCard
    navigation={navigation}
    id={post.$id}
    authorId={post.authorId}
    currentUserId={currentUserId}
    username={username}
    avatarUrl={avatarUrl}
    time={formatPostTime(post.$createdAt)}
    locationName={post.locationName || ''}
    images={hasMedia ? getPostMediaUrls(playablePost) : []}
    mediaThumbnails={mediaThumbnails}
    mediaAspectRatios={videoAspectRatio ? [videoAspectRatio] : undefined}
    mediaType={hasMedia ? post.mediaType : 'text'}
    mediaTypes={hasMedia ? post.mediaTypes : undefined}
    videoOverlayText={hasMedia ? post.videoOverlayText : undefined}
    caption={body}
    title={title}
    likes={post.likeCount ?? 0}
    dislikes={post.dislikeCount ?? 0}
    comments={post.commentCount ?? 0}
    shares={post.shareCount ?? 0}
    saves={post.saveCount ?? 0}
    views={String(post.viewCount ?? 0)}
    liked={reaction === 'like'}
    disliked={reaction === 'dislike'}
    saved={saved}
    interactionSettings={getPostInteractionSettings(post)}
    onLike={() => onReact(post, 'like')}
    onDislike={() => onReact(post, 'dislike')}
    onComment={() => navigation.navigate(hasMedia ? 'CommentScreen' : 'BriefPost', { postId: post.$id })}
    onShare={() => onShare(post)}
    onSave={() => onSave(post)}
    onMore={(_postId, _authorId, anchor) => onOptions(post, anchor)}
    isVisible={isVisible}
    openStandaloneVideoInVids={false}
    onStandaloneVideoPress={(postId, startAtSeconds) => navigation.navigate('HomeVideoViewer', {
      focusPostId: postId,
      profileAuthorId: post.authorId,
      startAtSeconds,
    })}
  />;
});
