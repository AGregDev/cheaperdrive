/**
 * The local dev identity the e2e Worker signs everyone in as
 * (`DEV_ACCESS_EMAIL`). Each run starts with an empty D1, so this user is the
 * first to sign in and becomes the owner.
 */
export const E2E_EMAIL = "e2e-owner@example.com";

/** The home folder the Worker creates: the email's local part. */
export const E2E_HOME_FOLDER = "e2e-owner";
