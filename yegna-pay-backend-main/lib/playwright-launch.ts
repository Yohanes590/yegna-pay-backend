import type { Browser } from "playwright";

const DEFAULT_ARGS = ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"];

/** Loaded only when bank browser scraping runs — keeps HTTP/API boot light in Docker. */
export async function launchPlaywrightBrowser(): Promise<Browser> {
    const { chromium } = await import("playwright");

    try {
        return await chromium.launch({ channel: "chrome", headless: true, args: DEFAULT_ARGS });
    } catch {
        try {
            return await chromium.launch({ channel: "msedge", headless: true, args: DEFAULT_ARGS });
        } catch {
            return await chromium.launch({ headless: true, args: DEFAULT_ARGS });
        }
    }
}