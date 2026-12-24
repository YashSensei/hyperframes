import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listenOnLoopback } from "./__fixtures__/loopback.js";
import { hasBrowser } from "./__fixtures__/motionBlur/blurPage.js";
import { closeCaptureSession, createCaptureSession, initializeSession } from "./frameCapture.js";

const PAGE =
  `<!doctype html><html><head><link rel="icon" href="data:,"></head><body><h1>film</h1>` +
  `<script>window.__hf = { duration: 1, seek() {} }</script></body></html>`;

describe.skipIf(!hasBrowser)("a page process that ends during capture", () => {
  let server: Server;
  let origin: string;
  let outputDir: string;

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(PAGE);
    });
    origin = await listenOnLoopback(server);
    outputDir = mkdtempSync(join(tmpdir(), "hf-page-crash-"));
  });
  afterAll(() => {
    server?.closeAllConnections();
    server?.close();
    if (outputDir) rmSync(outputDir, { recursive: true, force: true });
  });

  it("fails the call in flight as a closed target, not as a busy page", async () => {
    const session = await createCaptureSession(
      origin,
      outputDir,
      { width: 320, height: 180, fps: { num: 30, den: 1 }, format: "jpeg" },
      null,
      // Shorter than the test timeout: without the close on crash the watchdog settles the call instead.
      { forceScreenshot: true, enableBrowserPool: false, pageUnresponsiveTimeoutMs: 5_000 },
    );
    try {
      await initializeSession(session);
      const inFlight = session.page
        .evaluate(() => new Promise<never>(() => {}))
        .catch((error: unknown) => error);
      const cdp = await session.page.createCDPSession();
      void cdp.send("Page.crash").catch(() => {});

      expect(String(await inFlight)).toMatch(/Target closed/);
      expect(session.pageUnresponsive).toBeUndefined();
    } finally {
      await closeCaptureSession(session);
    }
  });
});
