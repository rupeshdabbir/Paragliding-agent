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

export type WeatherModelId = 'auto' | 'hrrr' | 'ecmwf' | 'gfs' | 'icon';

export interface WeatherModelSpec {
  id: WeatherModelId;
  openMeteoModel: string;
  label: string;
  shortLabel: string;
  resolution: string;
  horizon: string;
  horizonDays: number;
  maxForecastDays: number;
  region: string;
  sourceLabel?: string;
  description: string;
  pressureLevels: number[];
  supportsBoundaryLayerHeight: boolean;
  inConsensus: boolean;
}

export interface ObservationReport {
  available: boolean;
  reason?: string;
  stationId?: string;
  stationName?: string;
  lat?: number;
  lon?: number;
  distanceMi?: number;
  stationElevFt?: number | null;
  launchElevFt?: number | null;
  elevationDeltaFt?: number | null;
  observedAt?: string | null;
  ageMinutes?: number | null;
  windSpeedMph?: number | null;
  windGustMph?: number | null;
  windSpeedKt?: number | null;
  windGustKt?: number | null;
  windDirDeg?: number | null;
  windDirCardinal?: string | null;
  windVariable?: boolean;
  tempC?: number | null;
  tempF?: number | null;
  dewpointC?: number | null;
  dewpointF?: number | null;
  visibilityMi?: number | null;
  altimeterHpa?: number | null;
  flightCategory?: string | null;
  rawMetar?: string | null;
  modelWindMph?: number | null;
  modelDeltaMph?: number | null;
  agreement?: 'matches' | 'stronger' | 'lighter' | null;
  summary?: string;
}

export interface VerticalProfileLevel {
  pressureHpa: number;
  altitudeM: number | null;
  altitudeFt: number | null;
  windSpeedMph: number | null;
  windDirDeg: number | null;
  windDirCardinal: string | null;
  tempC: number | null;
  tempF: number | null;
  dewpointC: number | null;
  dewpointF: number | null;
  relativeHumidity: number | null;
  thermalPotential: number | null;
}

export interface VerticalProfileHour {
  time: string;
  surfaceTempC: number | null;
  surfaceTempF: number | null;
  surfaceDewpointC: number | null;
  surfaceDewpointF: number | null;
  cloudCover: number | null;
  precipitation: number | null;
  boundaryLayerHeightM: number | null;
  boundaryLayerHeightFt: number | null;
  lclAglFt: number | null;
  lclAslFt: number | null;
  levels: VerticalProfileLevel[];
}

export interface VerticalProfile {
  available: boolean;
  modelId: WeatherModelId;
  openMeteoModel: string;
  supportsBoundaryLayerHeight: boolean;
  pressureLevels: number[];
  levelCount: number;
  hours: VerticalProfileHour[];
  units: {
    windSpeed: 'mph';
    altitude: 'ft';
    temp: '°C';
    pressure: 'hPa';
  };
}

export interface ConsensusModelSummary {
  id: WeatherModelId;
  label: string;
  resolution: string;
  openMeteoModel: string;
  available: boolean;
  windSpeedMph: number | null;
  windGustMph: number | null;
  windDirDeg: number | null;
  windDirCardinal: string | null;
  cloudCover: number | null;
  precipitation: number | null;
  rating: FlyabilityRating | null;
  agrees: boolean;
}

export interface ModelConsensus {
  available: boolean;
  targetHour: string | null;
  totalModels: number;
  agreeCount: number;
  agreementLabel: string;
  confidence: 'high' | 'medium' | 'low';
  avgWindMph: number | null;
  avgGustMph: number | null;
  windSpreadMph: number | null;
  gustSpreadMph: number | null;
  dirSpreadDeg: number | null;
  dominantDirCardinal: string | null;
  modalRating: FlyabilityRating | null;
  warning: string | null;
  summary: string;
  models: ConsensusModelSummary[];
}

export interface SiteLiveCam {
  id: string;
  label: string;
  sublabel: string;
  type: 'youtube' | 'image' | 'link';
  embedUrl?: string;
  imageUrl?: string;
  watchUrl: string;
}

export interface SiteSensorLiveReading {
  windSpeedMph: number | null;
  windGustMph: number | null;
  windDirDeg: number | null;
  windDirCardinal: string | null;
  waveHeightFt?: number | null;
  observedAt: string | null;
  ageMinutes: number | null;
  summary: string | null;
}

export interface SiteLiveSensor {
  id: string;
  name: string;
  role: string;
  provider: 'belchertown' | 'ndbc' | 'tempest' | 'wunderground' | string;
  url: string;
  liveSource?: string;
  note?: string;
  live?: SiteSensorLiveReading | null;
}

export interface SitePilotFeed {
  enabled?: boolean;
  provider?: 'telegram' | string;
  channelName?: string;
  status?: 'live' | 'coming_soon' | string;
  description?: string;
}

export interface SiteLiveFeedConfig {
  id: string;
  hubName: string;
  hubUrl: string;
  hubCredit: string;
  telegramChannel?: string | null;
  cams: SiteLiveCam[];
  sensors: SiteLiveSensor[];
  pilotFeed: SitePilotFeed | null;
}

export interface SiteLiveFeedResponse extends Partial<SiteLiveFeedConfig> {
  available: boolean;
  hasCamsOrSensors?: boolean;
  pilotFeed?: PilotFeedSummary | SitePilotFeed | null;
  fetchedAt?: string;
}

export type PilotReportStatus = 'FLYABLE' | 'PARAWAITING' | 'BLOWN_OUT' | 'INFO';

export interface PilotReport {
  id: string;
  siteId: string;
  siteName: string;
  source: 'checkin' | 'telegram';
  status: PilotReportStatus;
  pilotName: string;
  windMph: number | null;
  windDir: string | null;
  wingsInAir: number | null;
  note: string;
  createdAt: string;
  ageMinutes: number;
  url?: string | null;
}

export interface PilotFeedSummary {
  enabled: boolean;
  siteId: string;
  siteName: string;
  consensusStatus: PilotReportStatus | null;
  latestReport: PilotReport | null;
  groundPulse: string | null;
  totalReports24h: number;
  sources: string[];
  telegramChannel: string | null;
  reports: PilotReport[];
}

export interface ChangelogAction {
  label: string;
  to?: string;
  event?: string;
}

export interface ChangelogItem {
  id: string;
  category: string;
  icon: string;
  title: string;
  description: string;
  action?: ChangelogAction;
}

export interface ChangelogRelease {
  version: string;
  codename: string;
  date: string;
  badge: string;
  public?: boolean;
  headline: string;
  changes: ChangelogItem[];
}
