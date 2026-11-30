export const SCRIPTURE_CONTEXT = "scripture" as const
export {
  listScriptureSuggestions,
  preferLicensedSuggestions,
  mergeEnsuredSuggestion,
  getScriptureSuggestionById,
} from "./suggestions"
export type { ScriptureSuggestionDto } from "./suggestions"
export {
  canExposeScriptureText,
  resolveExposedScriptureText,
  hasBlivreProvenance,
  matchesBlivreCanonicalText,
} from "./text-exposure"
export type { ScriptureTextProvenanceInput } from "./text-exposure"
export {
  BLIVRE_EDITION,
  BLIVRE_TRANSLATION_CODE,
  BLIVRE_PASSAGE_TEXTS,
  getBlivreLicensedPassageSeeds,
} from "./blivre-edition"
export {
  insertLicensedBlivrePassagesOnly,
  expectedLicensedBlivreInsertCounts,
  planLicensedBlivreInsert,
} from "./insert-licensed-blivre"
export type {
  InsertLicensedBlivrePlan,
  InsertLicensedBlivreResult,
  BlivreCompatibilityIssue,
} from "./insert-licensed-blivre"
export { SCRIPTURE_PASSAGES, SCRIPTURE_TOPICS } from "./catalog"
export { OFFICIAL_SCRIPTURE_EXPECTED, getOfficialScriptureExpectedCounts } from "./expected-counts"
export {
  EXPECTED_PORBR2018_USFX_SHA256,
  verifyBlivreEditionCredits,
  verifyBlivrePassageTextsAgainstUsfx,
  verifyLocalBlivrePackage,
  verifyBlivreZipBytes,
  evaluateBlivreSourceArtifacts,
  assertBlivreSourceReadyForRemoteApply,
} from "./source-verification"
export {
  classifyData03Destinations,
  assertData03Destinations,
} from "./data-03-targets"
export type {
  Data03Mode,
  Data03DestinationClassification,
} from "./data-03-targets"
export { readZipUtf8EntryByBasename, listZipEntryNames } from "./zip-read"
