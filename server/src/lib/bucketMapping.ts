import type { Bucket } from "@prisma/client";

export type WireBucket = "0-5" | "6-10" | "11+";

const WIRE_TO_ENUM: Record<WireBucket, Bucket> = {
  "0-5": "ZERO_TO_FIVE",
  "6-10": "SIX_TO_TEN",
  "11+": "ELEVEN_PLUS",
};

const ENUM_TO_WIRE: Record<Bucket, WireBucket> = {
  ZERO_TO_FIVE: "0-5",
  SIX_TO_TEN: "6-10",
  ELEVEN_PLUS: "11+",
};

export function wireToBucket(wire: WireBucket): Bucket {
  return WIRE_TO_ENUM[wire];
}

export function bucketToWire(bucket: Bucket): WireBucket {
  return ENUM_TO_WIRE[bucket];
}
