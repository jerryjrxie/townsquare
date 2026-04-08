/**
 * Validation utilities for TownSquare
 * Following PRD §6.2a validation rules
 */

// Validation patterns from PRD
export const VALIDATION_PATTERNS = {
  SLUG: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  SESSION_ID: /^s_[a-zA-Z0-9]{16,}$/,
  ACTOR_ID: /^a_[a-zA-Z0-9]{16,}$/,
  INVITE_TOKEN: /^inv_[a-zA-Z0-9]{30}$/,
} as const;

export const VALIDATION_LIMITS = {
  SLUG_MIN: 3,
  SLUG_MAX: 64,
  NAME_MIN: 1,
  NAME_MAX: 128,
  ACTOR_NAME_MAX: 64,
  MESSAGE_MAX: 4000,
  MAX_EVENTS: 10000,
} as const;

/**
 * Validate a slug
 * Rules: lowercase alphanumeric with hyphens, 3-64 chars
 */
export function validateSlug(slug: string): { valid: boolean; error?: string } {
  if (slug.length < VALIDATION_LIMITS.SLUG_MIN) {
    return {
      valid: false,
      error: `Slug must be at least ${VALIDATION_LIMITS.SLUG_MIN} characters`,
    };
  }
  if (slug.length > VALIDATION_LIMITS.SLUG_MAX) {
    return {
      valid: false,
      error: `Slug must be at most ${VALIDATION_LIMITS.SLUG_MAX} characters`,
    };
  }
  if (!VALIDATION_PATTERNS.SLUG.test(slug)) {
    return {
      valid: false,
      error: "Slug must be lowercase alphanumeric with hyphens only",
    };
  }
  return { valid: true };
}

/**
 * Validate an actor ID
 */
export function validateActorId(id: string): { valid: boolean; error?: string } {
  if (!VALIDATION_PATTERNS.ACTOR_ID.test(id)) {
    return { valid: false, error: "Invalid actor ID format" };
  }
  return { valid: true };
}

/**
 * Validate a session ID
 */
export function validateSessionId(id: string): { valid: boolean; error?: string } {
  if (!VALIDATION_PATTERNS.SESSION_ID.test(id)) {
    return { valid: false, error: "Invalid session ID format" };
  }
  return { valid: true };
}

/**
 * Validate an invite token
 */
export function validateInviteToken(token: string): { valid: boolean; error?: string } {
  if (!VALIDATION_PATTERNS.INVITE_TOKEN.test(token)) {
    return { valid: false, error: "Invalid invite token format" };
  }
  return { valid: true };
}

/**
 * Validate session name
 */
export function validateSessionName(name: string): { valid: boolean; error?: string } {
  if (name.length < VALIDATION_LIMITS.NAME_MIN) {
    return { valid: false, error: "Session name is required" };
  }
  if (name.length > VALIDATION_LIMITS.NAME_MAX) {
    return {
      valid: false,
      error: `Session name must be at most ${VALIDATION_LIMITS.NAME_MAX} characters`,
    };
  }
  return { valid: true };
}

/**
 * Validate actor name
 */
export function validateActorName(name: string): { valid: boolean; error?: string } {
  if (name.length < 1) {
    return { valid: false, error: "Actor name is required" };
  }
  if (name.length > VALIDATION_LIMITS.ACTOR_NAME_MAX) {
    return {
      valid: false,
      error: `Actor name must be at most ${VALIDATION_LIMITS.ACTOR_NAME_MAX} characters`,
    };
  }
  return { valid: true };
}

/**
 * Validate message content
 */
export function validateMessageContent(content: string): { valid: boolean; error?: string } {
  if (content.length < 1) {
    return { valid: false, error: "Message content is required" };
  }
  if (content.length > VALIDATION_LIMITS.MESSAGE_MAX) {
    return {
      valid: false,
      error: `Message content must be at most ${VALIDATION_LIMITS.MESSAGE_MAX} characters`,
    };
  }
  return { valid: true };
}

/**
 * Validate max staleness events
 */
export function validateMaxStalenessEvents(value: number): { valid: boolean; error?: string } {
  if (!Number.isInteger(value) || value < 0) {
    return { valid: false, error: "maxStalenessEvents must be a non-negative integer" };
  }
  return { valid: true };
}
