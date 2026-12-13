import { expect, test } from "@playwright/test";

test.describe("EKASAAR — Guest Mode, Auth Redirects & Core APIs", () => {
  test("loads Guest Mode homepage without redirecting to AngkorGate", async ({ page }) => {
    const response = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(response?.status()).toBe(200);

    const finalUrl = new URL(page.url());
    expect(finalUrl.pathname).toBe("/");
    expect(finalUrl.href).not.toContain("/oidc/auth");
    expect(finalUrl.pathname).not.toBe("/login");

    await expect(
      page.getByRole("heading", { level: 1, name: /Every tool you need to work with PDFs, Docs & Images/i }),
    ).toBeVisible();
  });

  test("renders the /tools directory and filters tools in Guest Mode", async ({ page }) => {
    const response = await page.goto("/tools", { waitUntil: "domcontentloaded" });
    expect(response?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe("/tools");

    await expect(
      page.getByRole("heading", { level: 1, name: /All Document & AI Tools/i }),
    ).toBeVisible();

    const searchInput = page.getByPlaceholder(/Filter by name or format/i);
    await expect(searchInput).toBeVisible();
    await searchInput.fill("merge");
    await expect(page.getByText(/Merge PDF/i).first()).toBeVisible();
  });

  test("redirects unauthenticated visitors from /dashboard to /login", async ({ page }) => {
    await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    await page.waitForURL((url) => url.pathname === "/login", { timeout: 15_000 });

    const finalUrl = new URL(page.url());
    expect(finalUrl.pathname).toBe("/login");
  });

  test("creates an HttpOnly guest session via /api/guest/session", async ({ request }) => {
    const response = await request.post("/api/guest/session");
    expect(response.status()).toBe(200);

    const setCookieHeader = response
      .headersArray()
      .filter((h) => h.name.toLowerCase() === "set-cookie")
      .map((h) => h.value)
      .join("\n");

    expect(setCookieHeader).toContain("HttpOnly");
    expect(setCookieHeader.toLowerCase()).toContain("samesite=lax");

    const body = (await response.json()) as {
      ok: boolean;
      data: {
        sessionId: string;
        expiresAt: string;
        policy: { enabled: boolean };
      };
    };

    expect(body.ok).toBe(true);
    expect(typeof body.data.sessionId).toBe("string");
    expect(body.data.sessionId.length).toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(body.data.expiresAt))).toBe(false);
    expect(body.data.policy.enabled).toBe(true);
  });

  test("returns the full and filtered conversion registry from /api/conversions/supported-formats", async ({
    request,
  }) => {
    const fullRes = await request.get("/api/conversions/supported-formats");
    expect(fullRes.status()).toBe(200);

    const fullBody = (await fullRes.json()) as {
      ok: boolean;
      data: {
        totalPairs: number;
        sources: string[];
        targets: string[];
        pairs: Array<{ sourceFormat: string; targetFormat: string }>;
      };
    };

    expect(fullBody.ok).toBe(true);
    expect(fullBody.data.totalPairs).toBeGreaterThan(0);
    expect(fullBody.data.pairs.length).toBe(fullBody.data.totalPairs);
    expect(fullBody.data.sources).toContain("csv");
    expect(fullBody.data.targets).toContain("pdf");

    const filteredRes = await request.get("/api/conversions/supported-formats?source=csv");
    expect(filteredRes.status()).toBe(200);

    const filteredBody = (await filteredRes.json()) as {
      ok: boolean;
      data: {
        sourceFormat: string;
        targets: Array<{ targetFormat: string }>;
      };
    };

    expect(filteredBody.ok).toBe(true);
    expect(filteredBody.data.sourceFormat).toBe("csv");
    expect(filteredBody.data.targets.length).toBeGreaterThan(0);
  });
});
