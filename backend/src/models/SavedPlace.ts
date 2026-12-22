import { Schema, model, Document, Types } from 'mongoose';

export type SourcePlatform = 'tiktok' | 'instagram';
export type SavedStatus = 'want' | 'been';

/** The social post a place was saved from. */
export interface SavedSource {
  platform: SourcePlatform;
  url: string;
  /** Missing when a short link could not be followed to the full post. */
  postId?: string;
}

export interface SavedPlaceDoc extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  address?: string;
  /** Pinned places have both coordinates; an unpinned idea has neither. */
  lat?: number;
  lng?: number;
  googlePlaceId?: string;
  note?: string;
  status: SavedStatus;
  beenAt?: Date;
  /** The user's own photo, once it passed the check. */
  photoUrl?: string;
  /** Finished trips it was planned in but the user didn't get to, so it counts as unplanned again. */
  missedTripIds: Types.ObjectId[];
  /** One place can be saved from several posts. */
  sources: SavedSource[];
  /** Identity of a save within one user's list (see `dedupeKey` in lib/savedPlaces). */
  dedupeKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const sourceSchema = new Schema<SavedSource>(
  {
    platform: { type: String, enum: ['tiktok', 'instagram'], required: true },
    url: { type: String, required: true },
    postId: { type: String },
  },
  { _id: false }
);

const savedPlaceSchema = new Schema<SavedPlaceDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    address: { type: String, trim: true, maxlength: 300 },
    lat: { type: Number, min: -90, max: 90 },
    lng: { type: Number, min: -180, max: 180 },
    googlePlaceId: { type: String },
    note: { type: String, trim: true, maxlength: 500 },
    status: { type: String, enum: ['want', 'been'], default: 'want' },
    beenAt: { type: Date },
    photoUrl: { type: String },
    missedTripIds: { type: [Schema.Types.ObjectId], default: [] },
    sources: { type: [sourceSchema], default: [] },
    dedupeKey: { type: String, required: true },
  },
  { timestamps: true }
);

savedPlaceSchema.index({ userId: 1, createdAt: -1 });
savedPlaceSchema.index({ userId: 1, dedupeKey: 1 }, { unique: true });

export const SavedPlace = model<SavedPlaceDoc>('SavedPlace', savedPlaceSchema);
