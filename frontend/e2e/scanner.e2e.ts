import { expect, test } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The barcode scanner really reads codes: the browser's camera is replaced by a video of an EAN-13 barcode
 * (e2e/fixtures/ean13.mjpeg), and a photo of the same barcode is scanned with "Scan a photo instead".
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (f: string) => path.join(here, "fixtures", f);
test.use({
  launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${fixture("ean13.mjpeg")}`] },
  permissions: ["camera"],
});
test.describe.configure({ mode: "serial" });

const SHOP = { email: "sam@scanshop.com", password: "scan-shop-pass1" };

test.beforeAll(async ({ request }) => {
  // an organization with an item that has the code (works on its own or after the other tests)
  const owner = await request.post("/api/auth/login", { data: { email: "owner@example.com", password: "owner-e2e-pass" } });
  const headers = { Authorization: `Bearer ${(await owner.json()).access_token}` };
  await request.post("/api/organizations", { headers, data: { name: "Scan Shop", admin_name: "Sam", admin_email: SHOP.email, admin_password: SHOP.password } });
  const admin = await request.post("/api/auth/login", { data: SHOP });
  const h = { Authorization: `Bearer ${(await admin.json()).access_token}` };
  const cats = await (await request.get("/api/categories", { headers: h })).json();
  const cat = cats.find((c: { name: string }) => c.name === "Office") ?? await (await request.post("/api/categories", { headers: h, data: { name: "Office" } })).json();
  const found = await request.get("/api/inventory/barcode/4006381333931", { headers: h });
  if (found.status() === 404) {
    await request.post("/api/inventory", { headers: h, data: { name: "Stabilo marker", category_id: cat.id, quantity: 3, barcode: "4006381333931" } });
  }
});

async function signIn(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.goto("/");
  await page.getByLabel("Email").fill(SHOP.email);
  await page.locator('input[type="password"]').fill(SHOP.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

test("the camera reads an EAN-13 barcode and opens the item", async ({ page }) => {
  await signIn(page);
  await page.goto("/inventory");
  await page.getByRole("button", { name: "Scan" }).click();
  // no typing: the barcode comes from the (fake) camera
  const adjust = page.getByRole("dialog", { name: "Stabilo marker" });
  await expect(adjust).toBeVisible({ timeout: 15_000 });
  await expect(adjust.getByText("4006381333931")).toBeVisible();
});

test("a photo of the barcode is read too", async ({ page }) => {
  await signIn(page);
  await page.goto("/inventory");
  await page.getByRole("button", { name: "Scan" }).click();
  const dialog = page.getByRole("dialog", { name: "Scan a barcode" });
  await dialog.locator('input[type="file"]').setInputFiles(fixture("ean13.png"));
  await expect(page.getByRole("dialog", { name: "Stabilo marker" })).toBeVisible({ timeout: 15_000 });
});
