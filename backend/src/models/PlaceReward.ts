import { Schema, model, Document, Types } from 'mongoose';

/**
 * XP paid for visiting a saved place. Kept apart from the save so that deleting and re-saving a place can't
 * pay twice. The unique indexes are the rules: once per place, once per photo, and one per daily slot.
 */
export interface PlaceRewardDoc extends Document {
  userId: Types.ObjectId;
  placeKey: string;
  photoUrl: string;
  /** UTC day, "YYYY-MM-DD". */
  day: string;
  /** 0 up to the daily cap minus one. */
  slot: number;
}

const placeRewardSchema = new Schema<PlaceRewardDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    placeKey: { type: String, required: true },
    photoUrl: { type: String, required: true, unique: true },
    day: { type: String, required: true },
    slot: { type: Number, required: true },
  },
  { timestamps: true }
);
placeRewardSchema.index({ userId: 1, placeKey: 1 }, { unique: true });
placeRewardSchema.index({ userId: 1, day: 1, slot: 1 }, { unique: true });

export const PlaceReward = model<PlaceRewardDoc>('PlaceReward', placeRewardSchema);
