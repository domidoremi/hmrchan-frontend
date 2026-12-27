/**
 * API Services Export
 */

export {
  apiClient,
  ApiError,
  type RequestConfig,
  type ApiResponse,
  type CursorCollectionResponse,
} from './client'
export {
  authService,
  type LoginRequest,
  type RegisterRequest,
  type AuthResponse,
  type MeResponse,
  type RegisterResponse,
  type AuthLoginFlowResponse,
  type MfaRequiredResponse,
  type RiskVerificationChallengeResponse,
  type UserResponse,
  type SendVerificationEmailRequest,
  type VerifyEmailRequest,
  type RequestPasswordResetRequest,
  type ResetPasswordRequest,
  type ChangeEmailRequest,
  type SendEmailCodeRequest,
  type VerifyEmailCodeRequest,
  type VerifyEmailCodeResponse,
  type SendRegistrationCodeRequest,
  type SendRegistrationCodeResponse,
  type VerificationTokenResponse,
  type PasskeyRecoveryStartRequest,
  type PasskeyRecoveryVerifyRequest,
  type PasskeyRecoveryVerifyResponse,
  type PasskeyRecoveryStatus,
  type RecoveryPasskeyRegistrationRequest,
  type RecoveryPasskeyRegistrationOptionsResponse,
} from './authService'
export {
  postService,
  normalizePostExternalLinks,
  type PostExternalLink,
  type PostExternalLinkPlatform,
  type PostListItem,
  type RawPostListItem,
  type RawPostDetail,
  type PostDetailResponse,
  type AuthorOtherPost,
} from './postService'
export { postsLightService, type PostsLightParams, type PostLightItem } from './postsLightService'
export { authorService, type AuthorListItem, type AuthorResponse } from './authorService'
export {
  favoriteService,
  type FavoriteCheckResponse,
  type FavoriteResponse,
  type FavoriteFolder,
  type FavoriteTagStats,
  type ListFavoritesParams,
} from './favoriteService'
export {
  commentService,
  type CommentImage,
  type CommentImageUploadResponse,
  type CreateCommentRequest,
  type CommentListResponse,
  type CommentThreadResponse,
  COMMENT_IMAGE_LIMITS,
} from './commentService'
export {
  userService,
  normalizeAvatarUrl,
  type UserProfile,
  type UpdateProfileRequest,
  type ChangePasswordRequest,
  type RestoreAccountRequest,
  type AvatarUploadResponse,
  USERNAME_LIMITS,
  PROFILE_LIMITS,
} from './userService'
export {
  communityService,
  type DiscussionItem,
  type HotTopicItem,
  type CommunityStats,
  type TimeRange,
} from './communityService'
export {
  inboxService,
  consumeInboxStream,
  splitInboxSseFrames,
  type InboxActor,
  type InboxCategory,
  type InboxListResponse,
  type InboxMessage,
  type InboxPreference,
  type InboxPreferencesPatch,
  type InboxPriority,
  type InboxStatus,
  type InboxStreamEvent,
  type InboxSummary,
} from './inboxService'
export {
  searchService,
  type SearchSuggestion,
  type SearchPostsParams,
  type SearchAuthorsParams,
} from './searchService'
export {
  userRelationsService,
  type UserRelation,
  type UserListItem,
  type UserPublicProfile,
} from './userRelationsService'
export {
  historyService,
  type SearchHistoryItem,
  type SearchHistoryType,
  type SearchHistoryListResponse,
  type BrowsingContentType,
  type BrowsingHistoryItem,
  type BrowsingHistoryListResponse,
  type HistoryStats,
  type MyCommentHistoryItem,
  type MyLikeHistoryItem,
  type MyCommentFavoriteItem,
} from './historyService'
export {
  discussionService,
  UnconfirmedDiscussionCommentError,
  type Discussion,
  type DiscussionComment,
  type DiscussionAuthor,
  type DiscussionCommentThreadResponse,
  type PostReference,
  type CreateDiscussionRequest,
  type CreateCommentRequest as CreateDiscussionCommentRequest,
  type ListDiscussionsParams,
} from './discussionService'
export { deviceService, type Device, type DeviceListResponse } from './deviceService'
export { mediaService, type MediaFileListItem, type MediaFileResponse } from './mediaService'
export {
  twoFactorService,
  type TwoFactorSetupResponse,
  type TwoFactorStatusResponse,
  type TwoFactorVerifyRequest,
  type TwoFactorDisableRequest,
  type BackupCodesResponse,
  type TwoFactorVerifyResponse,
} from './twoFactorService'
export { preferencesService, type UserPreferences } from './preferencesService'
export {
  contactService,
  type ContactMessageRequest,
  type ContactMessageResponse,
} from './contactService'
export {
  scheduleService,
  type ScheduleResponse,
  type ScheduleCalendarItem,
  type ScheduleCategory,
  type ListSchedulesParams,
} from './scheduleService'
export {
  homeService,
  type HomeAggregateResponse,
  type HomeFeaturedResponse,
  type HomeStoryDeckResponse,
  type HomeLatestTextPostsResponse,
  type TrendsSummaryResponse,
  type HomeScheduleHighlightsResponse,
  type HomeCommunityHighlightsResponse,
  type HomeFeaturedItem,
  type HomeLatestTextPostItem,
  type HomeStoryDeckItem,
  type HomeScheduleHighlight,
  type HomeCommunityHighlight,
  type HomePortalItem,
  type HomePortalPreview,
  type HomeImageAsset,
  type HomeHeroSpotlight,
  type HomeEditorialCard,
  type HomeTagBrief,
  type HomeAuthorBrief,
  type HomeApiResult,
  type HomeBootstrapResult,
} from './homeService'
export {
  DEFAULT_PUBLIC_VISIBILITY_SCOPE,
  readPublicVisibilityHeaders,
  type PublicContentTier,
  type PublicVisibilityScope,
} from './publicVisibility'
export { memberService, type MemberProfile } from './memberService'
export { systemService, type HealthResponse } from './systemService'
export {
  reportService,
  type CreateReportRequest,
  type ReportItem,
  type ReportTargetType,
} from './reportService'
export { feedbackService, type FeedbackRequest, type FeedbackResponse } from './feedbackService'
export {
  auditService,
  type AuditActivityItem,
  type AuditActivityResponse,
  type SecuritySummary,
  type SecurityEvent,
  type MyActivityParams,
} from './auditService'

export type { Comment } from '@/types'

export type { WebAuthnCredentialSummary } from './twoFactorService'
