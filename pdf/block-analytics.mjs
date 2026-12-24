// Keeps our own automated browsers out of Cloudflare Web Analytics: aborts every request to cloudflareinsights.com and
// its subdomains. docs/scripts/analytics.js already skips automated browsers; this is the second lock. Every Playwright
// script calls it before the first goto (tests/analytics.test.mjs checks that).
export const ANALYTICS_URL = /^https:\/\/([\w-]+\.)*cloudflareinsights\.com(:\d+)?\//;

/** `target`: a Playwright BrowserContext or Page. */
export const blockAnalytics = target => target.route(ANALYTICS_URL, route => route.abort());
