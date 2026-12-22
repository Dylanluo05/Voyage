import { Schema, model, Document, Types } from 'mongoose';
import bcrypt from 'bcryptjs';

export type Plan = 'free' | 'explorer' | 'pro' | 'globetrotter';

export interface AiUsage {
  count: number;
  resetAt: Date;
  plan: Plan;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
}

export interface UserDoc extends Document {
  _id: Types.ObjectId;
  email: string;
  passwordHash?: string;
  googleId?: string;
  /** false = signed up with email but never proved ownership; undefined = legacy account. */
  emailVerified?: boolean;
  name: string;
  bio?: string;
  wishlist: string[];
  avatarUrl?: string;
  createdAt: Date;
  updatedAt: Date;
  badges: BadgeData[];
  xp: number;
  sidequestHistory: SidequestHistoryData[];
  aiUsage: AiUsage;
  /** Daily count of post links read for Saved places; separate from the AI allowance. */
  linkReads?: { count: number; resetAt: Date };
  /** The weekly "places you saved" email. Missing until the user answers. Sent only when on and confirmed. */
  weeklyEmail?: { on?: boolean; confirmed?: boolean; confirmSentAt?: Date; lastSentAt?: Date };
  /** Consent to keep `roughArea`, separate from the email choice. */
  rememberArea?: boolean;
  /** Rounded to about 10 km; only the latest is kept, and only with consent. */
  roughArea?: { lat: number; lng: number; updatedAt: Date };
  comparePassword(plain: string): Promise<boolean>;
}

export interface BadgeData {
  _id?: Types.ObjectId;
  destination: string;
  countryCode?: string;
  awardedAt: Date;
  source: 'auto' | 'manual';
  tripId?: Types.ObjectId;
}

export interface SidequestHistoryData {
  _id?: Types.ObjectId;
  sidequestId: Types.ObjectId;
  title: string;
  cardSuit: 'spades' | 'hearts' | 'diamonds' | 'clubs';
  cardRank: 'J' | 'Q' | 'K' | 'A';
  xpEarned: number;
  completedAt: Date;
}

const badgeSchema = new Schema(
  {
    destination: { type: String, required: true },
    countryCode: { type: String },
    awardedAt: { type: Date, default: Date.now },
    source: { type: String, enum: ['auto', 'manual'], required: true },
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip' },
  },
  { _id: true }
);

const sidequestHistorySchema = new Schema(
  {
    sidequestId: { type: Schema.Types.ObjectId, ref: 'PublicSidequest', required: true },
    title: { type: String, required: true },
    cardSuit: { type: String, enum: ['spades', 'hearts', 'diamonds', 'clubs'], required: true },
    cardRank: { type: String, enum: ['J', 'Q', 'K', 'A'], required: true },
    xpEarned: { type: Number, required: true },
    completedAt: { type: Date, required: true, default: Date.now },
  },
  { _id: true }
);

const userSchema = new Schema<UserDoc>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    passwordHash: { type: String },
    googleId: { type: String },
    emailVerified: { type: Boolean },
    name: { type: String, required: true, trim: true },
    bio: { type: String, trim: true, maxlength: 300 },
    wishlist: { type: [String], default: [] },
    avatarUrl: { type: String, trim: true },
    badges: { type: [badgeSchema], default: [] },
    xp: { type: Number, default: 0 },
    sidequestHistory: { type: [sidequestHistorySchema], default: [] },
    aiUsage: {
      count: { type: Number, default: 0 },
      resetAt: {
        type: Date,
        default: () => { const d = new Date(); d.setUTCHours(24, 0, 0, 0); return d; },
      },
      plan: { type: String, enum: ['free', 'explorer', 'pro', 'globetrotter'], default: 'free' },
      stripeCustomerId: { type: String },
      stripeSubscriptionId: { type: String },
    },
    linkReads: {
      type: new Schema({ count: { type: Number, default: 0 }, resetAt: { type: Date, required: true } }, { _id: false }),
      default: undefined,
    },
    weeklyEmail: {
      type: new Schema({ on: Boolean, confirmed: Boolean, confirmSentAt: Date, lastSentAt: Date }, { _id: false }),
      default: undefined,
    },
    rememberArea: { type: Boolean },
    roughArea: {
      type: new Schema(
        { lat: { type: Number, required: true }, lng: { type: Number, required: true }, updatedAt: { type: Date, required: true } },
        { _id: false }
      ),
      default: undefined,
    },
  },
  { timestamps: true }
);

userSchema.methods.comparePassword = function (plain: string): Promise<boolean> {
  return bcrypt.compare(plain, this.passwordHash);
};

export async function hashPassword(plain: string): Promise<string> {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(plain, salt);
}

export const User = model<UserDoc>('User', userSchema);
