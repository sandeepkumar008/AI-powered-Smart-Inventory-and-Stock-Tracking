import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IDailyForecastPoint {
  date: string;
  predictedQty: number;
  lowQty: number;
  highQty: number;
}

export interface IForecast extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  productId: Types.ObjectId;
  locationId?: Types.ObjectId | null;
  horizonDays: number;
  lookbackDays: number;
  method: string;
  dataSufficiency: 'high' | 'moderate' | 'low' | 'insufficient';
  predictedDemand: number;
  averageDailyDemand: number;
  confidenceLow: number;
  confidenceHigh: number;
  dailyForecasts: IDailyForecastPoint[];
  explanation: string;
  advisoryNotice: string;
  inputsSummary: Record<string, unknown>;
  generatedBy: Types.ObjectId;
  createdAt: Date;
}

const forecastSchema = new Schema<IForecast>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    locationId: { type: Schema.Types.ObjectId, ref: 'Location', default: null },
    horizonDays: { type: Number, required: true, min: 1 },
    lookbackDays: { type: Number, required: true, min: 1 },
    method: { type: String, required: true },
    dataSufficiency: {
      type: String,
      enum: ['high', 'moderate', 'low', 'insufficient'],
      required: true,
    },
    predictedDemand: { type: Number, required: true, min: 0 },
    averageDailyDemand: { type: Number, required: true, min: 0 },
    confidenceLow: { type: Number, required: true, min: 0 },
    confidenceHigh: { type: Number, required: true, min: 0 },
    dailyForecasts: [
      {
        date: { type: String, required: true },
        predictedQty: { type: Number, required: true },
        lowQty: { type: Number, required: true },
        highQty: { type: Number, required: true },
      },
    ],
    explanation: { type: String, required: true },
    advisoryNotice: {
      type: String,
      default: 'Advisory forecast only. Review operational context and lead times before ordering.',
    },
    inputsSummary: { type: Schema.Types.Mixed, required: true },
    generatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

forecastSchema.index({ organizationId: 1, productId: 1, createdAt: -1 });

export const Forecast = mongoose.model<IForecast>('Forecast', forecastSchema);

