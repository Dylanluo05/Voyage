import type { Plan, TierConfig } from '../api/billing';

export interface User {
  id: string;
  email: string;
  name: string;
  isAdmin?: boolean;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface PendingAuth {
  pending: true;
  email: string;
}

export type OtpPurpose = 'login' | 'register';

export interface Location {
  name?: string;
  address?: string;
  lat?: number;
  lng?: number;
}

export type ItemCategory = 'food' | 'activity' | 'attraction';

export interface Reaction {
  emoji: string;
  userIds: string[];
}

export interface Group {
  _id: string;
  title: string;
  day: number;
  position: number;
}


export interface ItineraryItem {
  _id: string;
  day: number;
  position: number;
  startTime?: string;
  endTime?: string;
  title: string;
  notes?: string;
  location?: Location;
  imageUrl?: string;
  cost?: number;
  category?: ItemCategory;
  reactions?: Reaction[];
  groupId?: string;
  /** The post it was saved from. Only trip members receive this. */
  source?: SavedSource;
}

export interface CollaboratorUser {
  _id: string;
  name: string;
  email: string;
}

export interface PlaylistTrack {
  _id: string;
  spotifyId: string;
  title: string;
  artist: string;
  albumArt?: string;
  addedBy: string;
}

export interface SpotifySearchResult {
  spotifyId: string;
  title: string;
  artist: string;
  albumArt?: string;
}

export interface LogPhoto {
  _id: string;
  url: string;
  day?: number;
  caption?: string;
  uploadedBy: string;
  uploadedAt: string;
}

export interface ItemRating {
  itemId: string;
  rating: number;
  userId: string;
}

export interface TripLog {
  photos: LogPhoto[];
  ratings: ItemRating[];
}

export interface TripBudget {
  userId: string;
  amount: number;
}

export interface PendingCollaborator {
  email: string;
  invitedAt: string;
}

export interface Trip {
  _id: string;
  owner: CollaboratorUser;
  collaborators: CollaboratorUser[];
  pendingCollaborators?: PendingCollaborator[];
  title: string;
  destination: string;
  destinationLat?: number;
  destinationLng?: number;
  startDate: string;
  endDate: string;
  description?: string;
  items: ItineraryItem[];
  groups: Group[];
  playlist: PlaylistTrack[];
  budgets: TripBudget[];
  isCompleted: boolean;
  log: TripLog;
  shareToken: string;
  createdAt: string;
  updatedAt: string;
  hotels: HotelBooking[];
  flights: FlightBooking[];
  expenses: Expense[];
  payments: Payment[];
  dayAnchors: DayAnchor[] | undefined;
  isPublic: boolean;
  /** A one-day trip made from Saved; not counted in the trip limit. */
  isOuting?: boolean;
}

export interface DayAnchor {
  _id: string;
  day: number;
  startAddress?: string;
  endAddress?: string;
}

export type NewTripInput = {
  title: string;
  destination: string;
  destinationLat?: number;
  destinationLng?: number;
  startDate: string;
  endDate: string;
  description?: string;
};

export type NewItemInput = {
  day: number;
  position?: number;
  startTime?: string;
  endTime?: string;
  title: string;
  notes?: string;
  location?: Location;
  imageUrl?: string;
  cost?: number;
  category?: ItemCategory;
};

export type ReorderInput = {
  items: Array<{ itemId: string; day: number; position: number }>;
  groups?: Array<{ groupId: string; day: number; position: number }>;
};

export interface HotelBooking {
  _id: string;
  name: string;
  type: 'hotel' | 'airbnb' | 'hostel' | 'other';
  location: string;
  checkIn: string;
  checkOut: string;
  pricePerNight: number;
  guests: number;
  confirmationNumber?: string;
  notes?: string;
}

export interface FlightBooking {
  _id: string;
  tripType: 'one-way' | 'round-trip';
  airline: string;
  flightNumber: string;
  departureAirport: string;
  arrivalAirport: string;
  departureTime: string;
  arrivalTime: string;
  returnDepartureTime?: string;
  returnArrivalTime?: string;
  passengers: number;
  cabinClass: 'economy' | 'premium-economy' | 'business' | 'first-class';
  price: number;
  confirmationNumber: string;
  notes?: string;
}

export interface ExpenseSplit {
  userId: string;
  userName: string;
  amount: number;
  /** Legacy flag from before payments existed; no longer used for balances. */
  settled?: boolean;
}

/** A real transfer of money between two trip members. Balances are shares minus payments. */
export interface Payment {
  _id: string;
  fromUserId: string;
  toUserId: string;
  amount: number;
  note?: string;
  createdBy: string;
  createdAt: string;
}

export interface Expense {
  _id: string;
  title: string;
  amount: number;
  paidBy: { userId: string; userName: string };
  splits: ExpenseSplit[];
  createdAt: string;
}

export interface Badge {
  _id: string;
  destination: string;
  countryCode?: string;
  awardedAt: string;
  source: 'auto' | 'manual';
  tripId?: string;
}

export interface UserProfile {
  _id: string;
  name: string;
  email: string;
  bio?: string;
  wishlist: string[];
  avatarUrl?: string;
  createdAt: string;
  badges: Badge[];
  xp: number;
  sidequestHistory: SidequestHistoryData[];
  hasPassword: boolean;
}

export interface SidequestHistoryData {
  _id: string;
  sidequestId: string;
  title: string;
  cardSuit: 'spades' | 'hearts' | 'diamonds' | 'clubs';
  cardRank: 'J' | 'Q' | 'K' | 'A';
  xpEarned: number;
  completedAt: string;
}

/** A specific spot a quest can be done at. */
export interface QuestPlace {
  name: string;
  address?: string;
  lat: number;
  lng: number;
}

/** The TikTok or Instagram post a place was saved from. */
export interface SavedSource {
  platform: 'tiktok' | 'instagram';
  url: string;
  postId?: string;
}

export interface PlaceDetails {
  name: string;
  address?: string;
  lat?: number;
  lng?: number;
  googlePlaceId?: string;
}

/** A place someone wants to go. Without coordinates it is an idea that still needs a pin. */
export interface SavedPlace extends PlaceDetails {
  _id: string;
  note?: string;
  status: 'want' | 'been';
  beenAt?: string;
  /** The user's own photo from the visit, once it passed the check. */
  photoUrl?: string;
  sources: SavedSource[];
  /** Trips and outings it is planned in, that the user can open. */
  trips: { _id: string; title: string; endDate: string }[];
  createdAt: string;
}

export interface PublicSidequest {
  _id: string;
  title: string;
  description?: string;
  location?: string;
  /** Pinned spots. Empty/missing means the quest can be done anywhere. */
  places?: QuestPlace[];
  /** Interest chips players filter by (1 to 4). */
  interests?: string[];
  /** Creator-chosen cover photo. Voyage-made (`official`) quests use illustrations instead. */
  coverImageUrl?: string;
  official?: boolean;
  createdBy: {
    userId: string;
    userName: string;
  };
  claims: {
    userId: string;
    userName: string;
    claimedAt: string;
    tripId?: string;
  }[];
  completions: {
    _id: string;
    userId: string;
    userName: string;
    photoUrl: string;
    completedAt: string;
    isPublic: boolean;
    /** Present when the creator/admin approved it after the AI said no. */
    reviewedBy?: { userId: string; userName: string };
  }[];
  /** Photos the AI rejected. Only the submitter sees their own; creator/admin also see pending ones. */
  reviewRequests: {
    _id: string;
    userId: string;
    userName: string;
    photoUrl: string;
    isPublic: boolean;
    aiReason: string;
    status: 'ai_rejected' | 'pending' | 'rejected';
    reviewNote?: string;
    createdAt: string;
  }[];
  comments: {
    _id: string;
    userId: string;
    userName: string;
    avatarUrl?: string;
    text: string;
    createdAt: string;
  }[];
  cardSuit: 'spades' | 'hearts' | 'diamonds' | 'clubs';
  cardRank: 'J' | 'Q' | 'K' | 'A';
  event?: {
    date: string;
    maxParticipants?: number;
    enrollments: {
      userId: string;
      userName: string;
      enrolledAt: string;
    }[];
  };
  xpReward: number;
  tripId?: string;
  createdAt: string;
  updatedAt: string;
}

export type ReportTargetType = 'trip' | 'sidequest' | 'sidequestCompletion' | 'sidequestComment';
export type ReportStatus = 'pending' | 'resolved' | 'dismissed';

export interface Report {
  _id: string;
  targetType: ReportTargetType;
  targetId: string;
  subTargetId?: string;
  reporterId: string;
  reporterName: string;
  reason: string;
  status: ReportStatus;
  createdAt: string;
  preview: { exists: boolean; summary?: string; imageUrl?: string };
}

export interface AdminAnalytics {
  growth: {
    totalUsers: number;
    newUsers7d: number;
    newUsers30d: number;
    totalTrips: number;
    newTrips7d: number;
    totalSidequestClaims: number;
    totalSidequestCompletions: number;
    signupSeries: { date: string; count: number }[];
  };
  revenue: {
    planCounts: Record<Plan, number>;
    estimatedMRR: number;
    tierConfig: Record<Plan, TierConfig>;
  };
  health: {
    pendingReports: number;
    aiRequestsToday: number;
  };
  aiCost: {
    byModel: { model: string; costUsd: number; inputTokens: number; outputTokens: number }[];
    byFeature: { feature: string; costUsd: number }[];
    totalCostUsd: number;
    dailySeries: { date: string; costUsd: number }[];
  };
}

export interface LeaderboardEntry {
  _id: string;
  name: string;
  xp: number;
}

export interface TransitArrival {
  route: string;
  direction: 'N' | 'S';
  directionLabel?: string;
  minutes: number;
}

export interface NearbyTransitStation {
  complexId: string;
  name: string;
  lines: string[];
  distanceMeters: number;
  arrivals: TransitArrival[];
}
