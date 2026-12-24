import type { LocationQuery } from "vue-router";
import type { AccessRequest } from "./types";

export type OwnerReview =
  | { kind: "invalid" }
  | { kind: "sent" }
  | { kind: "ready"; requestId: string; expectedRevision: number; review: string };

export function readOwnerReview(query: LocationQuery): OwnerReview | null {
  const { requestId, expectedRevision, review } = query;
  if (!("requestId" in query || "expectedRevision" in query || "review" in query)) return null;
  if (
    Object.keys(query).length !== 3 ||
    typeof requestId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId) ||
    typeof expectedRevision !== "string" ||
    !/^[1-9][0-9]*$/.test(expectedRevision) ||
    !Number.isSafeInteger(Number(expectedRevision)) ||
    typeof review !== "string" ||
    !/^[a-zA-Z0-9_-]{1,2048}$/.test(review)
  )
    return { kind: "invalid" };
  return { kind: "ready", requestId, expectedRevision: Number(expectedRevision), review };
}

export function matchesOwnerReview(item: AccessRequest, review: OwnerReview): boolean {
  return (
    review.kind === "ready" &&
    item.requestId === review.requestId &&
    item.revision === review.expectedRevision &&
    item.status === "pending"
  );
}
