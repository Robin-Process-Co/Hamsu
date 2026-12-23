/**
 * Marketplace routes (M02–M04) are Deferred destinations in main-menu.md. They are built
 * only when NEXT_PUBLIC_MARKET_PREVIEW is "1" at build time; otherwise every market page
 * answers 404 and nothing links to them. This flag never grants access: the services decide.
 */
export const MARKET_PREVIEW_ENABLED = process.env.NEXT_PUBLIC_MARKET_PREVIEW === "1";
