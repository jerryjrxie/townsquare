/**
 * ID generation utilities for TownSquare
 * Following PRD validation patterns
 */

import { randomBytes } from "crypto";

/**
 * Generate a unique actor ID
 * Format: a_[16+ alphanumeric characters]
 */
export function generateActorId(): string {
  const randomPart = randomBytes(12).toString("base64url").slice(0, 16);
  return `a_${randomPart}`;
}

/**
 * Generate a unique session ID
 * Format: s_[16+ alphanumeric characters]
 */
export function generateSessionId(): string {
  const randomPart = randomBytes(12).toString("base64url").slice(0, 16);
  return `s_${randomPart}`;
}

/**
 * Generate a unique event ID
 * Format: e_[16+ alphanumeric characters]
 */
export function generateEventId(): string {
  const randomPart = randomBytes(12).toString("base64url").slice(0, 16);
  return `e_${randomPart}`;
}

/**
 * Generate a unique invite token
 * Format: inv_[30 alphanumeric characters]
 */
export function generateInviteToken(): string {
  const randomPart = randomBytes(24).toString("base64url").slice(0, 30);
  return `inv_${randomPart}`;
}

/**
 * Generate a unique ID for any entity type
 */
export function generateId(prefix: string, length: number = 16): string {
  const randomPart = randomBytes(Math.ceil(length * 0.75))
    .toString("base64url")
    .slice(0, length);
  return `${prefix}_${randomPart}`;
}
