/**
 * The apps whose cloud servers make a new customer's space when Control asks (they poll
 * `/products/<app>/onboardings`): School (since 29 Nov), Work (`WORK_CLOUD_SETUP`) and Docs (the
 * `docs-cloud-setup` task, Docs ADR-0027), both 17 Dec 2026. An app missing here would wait forever.
 */
export const CLOUD_SETUP_READY: readonly string[] = ['school', 'work', 'docs'];
