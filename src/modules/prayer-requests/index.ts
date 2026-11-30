/**
 * Bounded context: Prayer Requests
 * Sprint 2: leitura + criação protegida por reciprocidade.
 */
export const PRAYER_REQUESTS_CONTEXT = "prayer-requests" as const

export {
  assertCanCreatePrayerRequest,
  PrayerRequestCreationBlockedError,
} from "./creation-guard"
export { createPrayerRequest, derivePublicLabel } from "./create-request"
export {
  listOwnedPrayerRequests,
  findCurrentOwnedPrayerRequest,
  hasActiveOwnedPrayerRequest,
} from "./owned-requests"
export type { OwnedPrayerRequestItem } from "./owned-requests"
export {
  transitionOwnedPrayerRequest,
  requestAcceptsPrayers,
} from "./lifecycle"
export { isActiveOwnedRequestUniqueViolation } from "./active-request-conflict"
export type { RequestLifecycleAction, TransitionOwnedPrayerRequestInput } from "./lifecycle"
export {
  listActiveCategories,
  listFeedPrayerRequests,
  listFeedWithFilterCategories,
  getReadablePrayerRequestById,
  categoriesFromPrimaryFeed,
} from "./queries"
export { rankPrayerRequestsForFeed, parseFeedPolicyDocument } from "./feed-ranking"
export { toPublicPrayerRequestDto, toPublicCategoryDto, summarizeStory } from "./public-dto"
export { INITIAL_CATEGORIES, seedCategoriesIdempotent } from "./categories"
export type {
  PublicPrayerRequestDto,
  PublicCategoryDto,
  FeedPolicyDocument,
  PublicIdentityMode,
} from "./types"
