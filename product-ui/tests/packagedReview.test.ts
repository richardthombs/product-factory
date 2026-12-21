import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installPackedPackage, type InstalledPackage } from "../../product-tools/tests/helpers/installedPackage.js";
import { connectClient } from "./helpers/mcpFixture.js";

const SLOW = 300_000;
let installed: InstalledPackage;
const cleanups: Array<() => Promise<void>> = [];

beforeAll(async () => {
  installed = await installPackedPackage();
  const created = await installed.run(["create-product", "--name", "Packaged product", "--description", "Reviewed from the package."]);
  expect(created.code, created.stderr).toBe(0);
}, SLOW);

afterAll(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
  await installed?.remove();
});

/** A port no program is using now. Tests never use 5180, where a developer's own review UI may run. */
async function freePort(): Promise<number> {
  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

async function startReview(args: string[]): Promise<string> {
  return (await startReviewWithOutput(args)).url;
}

/** The review server's address and everything it printed on starting. */
async function startReviewWithOutput(args: string[]): Promise<{ url: string; output: string }> {
  const review = await installed.startReview(args);
  cleanups.push(review.stop);
  return review;
}

/** The page and the projection API, as a browser would first load them. */
async function expectServed(url: string): Promise<void> {
  const page = await fetch(url);
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain('<div id="root">');
  const script = /<script[^>]+src="([^"]+)"/.exec(html)?.[1];
  expect(script).toBeDefined();
  expect((await fetch(new URL(script!, url))).status).toBe(200);
  const projection = (await (await fetch(new URL("/api/projection", url))).json()) as { status: string; projection?: { product: { name: string } } };
  expect(projection.status).toBe("ok");
  expect(projection.projection?.product.name).toBe("Packaged product");
}

/** Every file in a folder, with its path relative to the folder. */
async function filesIn(folder: string): Promise<string[]> {
  return (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"));
}

/** The installed Chrome, or else the installed Edge; no browser is downloaded. */
async function launchInstalledBrowser(): Promise<Browser> {
  const problems: string[] = [];
  for (const channel of ["chrome", "msedge"]) {
    try {
      return await chromium.launch({ channel });
    } catch (error) {
      problems.push(`${channel}: ${String((error as Error).message).split("\n")[0]}`);
    }
  }
  throw new Error(`Neither Chrome nor Edge is installed:\n${problems.join("\n")}`);
}

describe("the packaged review UI", () => {
  it(
    "serves the page and the projection API from the package without Vite, and names 5180 as the default port [TEST-177]",
    async () => {
      expect(existsSync(path.join(installed.root, "node_modules", "vite"))).toBe(false);
      await expectServed(await startReview(["--port", "0"]));

      const help = await installed.run(["review", "--help"]);
      expect(help.code).toBe(0);
      expect(help.stdout).toContain("Defaults to 5180");
    },
    SLOW,
  );

  it(
    "serves the page and the projection API on the port given [TEST-178]",
    async () => {
      const port = await freePort();
      const url = await startReview(["--port", String(port)]);
      expect(new URL(url).port).toBe(String(port));
      await expectServed(url);
    },
    SLOW,
  );

  it(
    "names the MCP address, the UI's address followed by mcp, when it starts, and serves MCP from the package [TEST-359]",
    async () => {
      const { url, output } = await startReviewWithOutput(["--port", "0"]);
      expect(output).toContain(`Product model review UI running at ${url}`);
      expect(output).toContain(`MCP server running at ${url}mcp`);

      // The package brings everything MCP needs: a client can list the tools.
      const client = await connectClient(`${url}mcp`);
      cleanups.push(() => client.close());
      expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(["get_entity", "list_entities", "search", "create_feature", "move_test"]));
    },
    SLOW,
  );

  it("refers to no scripts, styles, fonts or other resources on another host [TEST-179]", async () => {
    const folder = path.join(installed.packageRoot, "dist", "review-ui");
    const files = await filesIn(folder);
    expect(files).toContain("index.html");
    // Where a page loads resources from: HTML src and href attributes, CSS url() and @import, and JavaScript imports.
    const resourceReferences = [
      /\b(?:src|href)\s*=\s*["']([^"']+)["']/g,
      /url\(\s*["']?([^"')]+)["']?\s*\)/g,
      /@import\s+["']([^"']+)["']/g,
      /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
      /\bfrom\s*["']([^"']+)["']/g,
    ];
    const external: string[] = [];
    for (const file of files.filter((name) => /\.(html|css|js)$/.test(name))) {
      const content = await readFile(path.join(folder, file), "utf8");
      for (const pattern of resourceReferences) {
        for (const match of content.matchAll(pattern)) {
          if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(match[1].trim()) && !match[1].trim().startsWith("data:")) {
            external.push(`${file}: ${match[1]}`);
          }
        }
      }
    }
    expect(external).toEqual([]);
  });

  it(
    "makes no request to anywhere but the local server when the page loads and reloads [TEST-180]",
    async () => {
      const url = await startReview(["--port", "0"]);
      const browser = await launchInstalledBrowser();
      cleanups.push(() => browser.close());
      const page = await browser.newPage();
      const requests: string[] = [];
      page.on("request", (request) => requests.push(request.url()));

      await page.goto(url);
      await page.getByText("Packaged product").first().waitFor();
      await page.reload();
      await page.getByText("Packaged product").first().waitFor();

      const origin = new URL(url).origin;
      expect(requests.length).toBeGreaterThan(2);
      expect(requests.filter((request) => !request.startsWith(`${origin}/`) && !request.startsWith("data:"))).toEqual([]);
    },
    SLOW,
  );

  it(
    "stops with a message naming the port and --port when another program is using the port, and serves nothing [TEST-313]",
    async () => {
      const other = http.createServer((_request, response) => response.end("another program"));
      await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
      cleanups.push(() => new Promise<void>((resolve) => other.close(() => resolve())));
      const { port } = other.address() as AddressInfo;

      const run = await installed.run(["review", "--port", String(port)]);

      expect(run.code).not.toBe(0);
      expect(run.stderr).toContain(`Port ${port} is already in use`);
      expect(run.stderr).toContain("--port");
      expect(run.stdout).not.toContain("running at");
      expect(await (await fetch(`http://127.0.0.1:${port}/api/projection`)).text()).toBe("another program");
    },
    SLOW,
  );
});
