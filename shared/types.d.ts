/**
 * Canonical Shared TypeScript Contracts for SkyPilot
 *
 * Zero-dependency type declarations shared across `shared/`, `server/`, `client/`, and `e2e/`.
 * Any change to API payloads, AI catalog entries, soaring telemetry, or SSE events should
 * update these interfaces first so `npm run typecheck` (`tsc --noEmit`) catches drift immediately.
 */

export type AIProviderId = 'gemini' | 'anthropic' | 'openai' | 'grok' | 'webai';
export type ExecutionTarget = 'server-cloud' | 'client-webgpu' | 'client-builtin';
export type FlyabilityRating = 'GO' | 'MARGINAL' | 'NO_GO';
export type WindShearLevel = 'LOW' | 'MODERATE' | 'SEVERE';
export type ThermalLevel = 'STABLE' | 'MODERATE' | 'STRONG' | 'OVERDEVELOPMENT';

export interface AIModelSpec {
  id: string;
  providerId: AIProviderId;
  executionTarget: ExecutionTarget;
  name: string;
  shortLabel: string;
  creator: string;
  tier: string;
  badge: string;
  badgeColor: string;
  recommended: boolean;
  freeTier?: boolean;
  hiddenInPicker?: boolean;
  downloadSizeLabel?: string;
  downloadSizeMB?: number;
  vramRequiredMB?: number;
  speedRating: number;
  reasoningRating: number;
  costTier: string;
  description: string;
}

export interface AIProviderSpec {
  id: AIProviderId;
  name: string;
  company: string;
  label: string;
  track: 'cloud' | 'local';
  requiresApiKey: boolean;
  supportsLiveDiscovery: boolean;
  badge: string;
  badgeColor: string;
  accentColor: string;
  gradient: string;
  placeholder: string;
  storageKey: string;
  modelStorageKey: string;
  defaultModel: string;
  keyUrl: string;
  keyLabel: string;
  modelHint: string;
  description: string;
  fallbackChain: string[];
}

export interface FallbackErrorClassification {
  eligible: boolean;
  reason: 'auth' | 'tier_or_unavailable' | 'rate_limit' | 'overloaded' | 'unknown';
  cooldownSeconds: number;
}

export interface PilotProfile {
  certification?: 'student' | 'p2' | 'p3' | 'p4' | 'comp' | string;
  flyingStyle?: string[] | string;
  wingType?: 'a' | 'low_b' | 'high_b' | 'c' | 'd' | string;
  experience?: 'lt50' | '50_200' | '200_500' | 'gt500' | string;
}

export interface SiteTypes {
  ridgeSoaring?: boolean;
  thermaling?: boolean;
  xc?: boolean;
  hanggliding?: boolean;
  paragliding?: boolean;
}

export interface WindDirections {
  N?: number;
  NE?: number;
  E?: number;
  SE?: number;
  S?: number;
  SW?: number;
  W?: number;
  NW?: number;
  [cardinal: string]: number | undefined;
}

export interface ParaglidingSite {
  id?: string | number;
  name: string;
  lat: number;
  lng: number;
  altitude?: number;
  description?: string;
  rating?: FlyabilityRating;
  siteTypes?: SiteTypes;
  windDirections?: WindDirections;
  currentWindMph?: number;
  currentGustMph?: number;
  currentWindDir?: string;
  currentWindDeg?: number;
  shearRisk?: WindShearLevel;
  starred?: boolean;
}

export interface WindShearResult {
  speedDeltaMph: number;
  dirShiftDeg: number;
  level: WindShearLevel;
  warning: string | null;
}

export interface CloudbaseResult {
  cloudbaseAglFt: number | null;
  cloudbaseAslFt: number | null;
  fogRisk: boolean;
}

export interface ThermalQualityResult {
  cape: number | null;
  thermalTopAglFt: number | null;
  level: ThermalLevel;
  label: string;
  overdevelopmentRisk: boolean;
}

export interface DaySoaringSummary {
  maxShearMph: number;
  maxDirShiftDeg: number;
  shearRisk: WindShearLevel;
  avgCloudbaseAglFt: number | null;
  minCloudbaseAglFt: number | null;
  fogRisk: boolean;
  maxBoundaryLayerFt: number | null;
  maxCape: number | null;
  thermalLevel: ThermalLevel;
  overdevelopmentRisk: boolean;
}

export interface AiDayVerdict {
  date: string;
  siteMode: 'thermaling' | 'ridgeSoaring' | 'sledRide' | 'mixed' | 'noFly' | 'unknown' | string;
  siteModeLabel: string;
  rating: FlyabilityRating;
  confidence: 'high' | 'medium' | 'low' | string;
  headline: string;
  reasoning: string;
  bestWindow: string | null;
  safetyNotes: string[];
  usedModel?: string;
  _fallback?: boolean;
  _error?: string;
  _isCached?: boolean;
  _cachedAt?: number;
}

export interface RegionalSiteRanking {
  siteName: string;
  rank: number;
  rating: FlyabilityRating;
  bestWindow: string;
  reasoning: string;
  recommendedMode: string;
  isStarred?: boolean;
}

export interface RegionalBrief {
  regionHeadline: string;
  siteOfDay: string | null;
  rankings: RegionalSiteRanking[];
  overallSafetyNote: string;
  usedModel?: string;
  _error?: string;
}

export interface ChatSseStatusEvent {
  step: string;
  tool?: string;
}

export interface ChatSseChunkEvent {
  delta: string;
}

export interface ChatSseDoneEvent {
  reply: string;
  toolResults?: Array<{ tool: string; args?: Record<string, unknown>; result?: unknown; error?: string }>;
  usage?: Record<string, unknown> | null;
  usedModel?: string;
}

export interface ChatSseErrorEvent {
  error: string;
  usedModel?: string;
  reqId?: string;
}
