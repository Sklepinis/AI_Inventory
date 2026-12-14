import { createHmac } from "node:crypto";
import { expect, Page, test } from "@playwright/test";

/** End-to-end: owner -> organization -> admin -> access role -> limited user, inventory, reports. */
test.describe.configure({ mode: "serial" });

const OWNER = { email: "owner@example.com", password: "owner-e2e-pass" };
const ADMIN = { email: "anna@e2eshop.com", password: "anna-e2e-pass1" };
const USER = { email: "carl@e2eshop.com", password: "carl-e2e-pass1" };

async function signIn(page: Page, who: { email: string; password: string }) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.goto("/");
  await page.getByLabel("Email").fill(who.email);
  await page.locator('input[type="password"]').fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Main navigation" }).first();

test("platform owner sees the console, not organization pages", async ({ page }) => {
  await signIn(page, OWNER);
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  await expect(nav(page).getByRole("link", { name: "Organizations" })).toBeVisible();
  await expect(nav(page).getByRole("link", { name: "Inventory" })).toHaveCount(0);
  // organization pages are not reachable by URL either
  await page.goto("/inventory");
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
});

test("owner creates an organization with its administrator", async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto("/organizations?new=1");
  const dialog = page.getByRole("dialog", { name: "New organization" });
  await dialog.getByLabel("Organization name").fill("E2E Shop");
  await dialog.getByLabel("Full name").fill("Anna Admin");
  await dialog.getByLabel("Email").fill(ADMIN.email);
  await dialog.getByLabel(/Initial password/).fill(ADMIN.password);
  await dialog.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByRole("link", { name: "E2E Shop" })).toBeVisible();
  await page.getByRole("link", { name: "E2E Shop" }).click();
  await expect(page.getByRole("heading", { name: "E2E Shop" })).toBeVisible();
  await expect(page.getByText(ADMIN.email).first()).toBeVisible();
});

test("admin sets up the catalogue, prices and a sale", async ({ page }) => {
  await signIn(page, ADMIN);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();

  await page.goto("/categories");
  await page.getByRole("button", { name: "New category" }).click();
  await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("Tools");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "Tools", exact: true })).toBeVisible();

  await page.goto("/inventory");
  await page.getByRole("button", { name: "New item" }).click();
  const form = page.getByRole("dialog", { name: "New item" });
  await form.getByLabel("Name", { exact: true }).fill("Hammer");
  await form.getByLabel("Category").selectOption({ label: "Tools" });
  await form.getByLabel("Quantity", { exact: true }).fill("10");
  await form.getByLabel(/Cost price/).fill("6");
  await form.getByLabel(/Sale price/).fill("10");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "Hammer", exact: true })).toBeVisible();

  // taking 3 out counts as a sale of 3 x 10
  await page.getByRole("button", { name: "Edit Hammer" }).click();
  const edit = page.getByRole("dialog", { name: "Edit item" });
  await edit.getByLabel("Quantity", { exact: true }).fill("7");
  await expect(edit.getByText(/counts as a sale of/)).toContainText("30");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("sales report shows revenue with an explanation of the calculation", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/reports");
  await page.getByRole("link", { name: /Sales/ }).click();
  await expect(page.getByRole("heading", { name: "Sales", level: 1 })).toBeVisible();
  const hero = page.locator(".card-hero").first();
  await expect(hero).toContainText("30");
  await page.getByRole("button", { name: 'How is "Revenue" calculated?' }).click();
  const pop = page.getByRole("dialog", { name: "Revenue" });
  await expect(pop).toContainText("How it is calculated");
  await expect(pop).toContainText("units removed");
  await page.keyboard.press("Escape");
  await expect(pop).toHaveCount(0);
});

test("access role limits what a user sees", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/users");
  await page.getByRole("tab", { name: /Access roles/ }).click();
  await page.getByRole("button", { name: "New role" }).click();
  const roleForm = page.getByRole("dialog");
  await roleForm.getByLabel("Name", { exact: true }).fill("Counter");
  await roleForm.getByRole("radiogroup", { name: "Inventory" }).getByRole("radio", { name: "Edit" }).click();
  await roleForm.getByRole("button", { name: "Save role" }).click();
  await expect(page.getByRole("heading", { name: "Counter" })).toBeVisible();

  await page.getByRole("tab", { name: /Users/ }).click();
  await page.getByRole("button", { name: "New user" }).click();
  const uf = page.getByRole("dialog", { name: "New user" });
  await uf.getByLabel("Full name").fill("Carl Counter");
  await uf.getByLabel("Email").fill(USER.email);
  await uf.getByLabel("Access role").selectOption({ label: "Counter" });
  await uf.getByLabel(/Initial password/).fill(USER.password);
  await uf.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(USER.email)).toBeVisible();

  await signIn(page, USER);
  await expect(page).toHaveURL(/\/inventory/); // the overview is hidden for this role
  await expect(nav(page).getByRole("link", { name: "Inventory" })).toBeVisible();
  await expect(nav(page).getByRole("link", { name: "Reports" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Sale price" })).toHaveCount(0); // prices hidden
  await page.goto("/reports");
  await expect(page.getByRole("heading", { name: "No access" })).toBeVisible();
});

test("dark mode can be switched on", async ({ page }) => {
  await signIn(page, ADMIN);
  const html = page.locator("html");
  const wasDark = await html.evaluate((el) => el.classList.contains("dark"));
  await page.getByRole("button", { name: wasDark ? "Light mode" : "Dark mode" }).first().click();
  await expect(html).toHaveClass(wasDark ? /^(?!.*dark)/ : /dark/);
});

// a tiny valid PNG (orange square) for upload tests
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAKAAAAB4CAIAAAD6wG44AAABMElEQVR4nO3RAQkAIQDAQP2EBjOsET6FCOMuwWDz7DXo+l4HcJfBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQaPth/QUQK8Hr+xHwAAAABJRU5ErkJggg==", "base64");

test("barcode: unknown code creates an item, scanning it again adjusts the stock", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/inventory");
  await page.getByRole("button", { name: "Scan" }).click();
  // no camera in the test browser: type the code (as a USB scanner would)
  await page.getByLabel("Barcode", { exact: true }).fill("4006381333931");
  await page.getByRole("button", { name: "Use" }).click();
  await expect(page.getByRole("dialog", { name: "Unknown barcode" })).toBeVisible();
  await page.getByRole("button", { name: "Create item with this barcode" }).click();
  const form = page.getByRole("dialog", { name: "New item" });
  await expect(form.getByLabel(/Barcode/)).toHaveValue("4006381333931");
  await form.getByLabel("Name", { exact: true }).fill("Pencils");
  await form.getByLabel("Category").selectOption({ label: "Tools" });
  await form.getByLabel("Quantity", { exact: true }).fill("4");
  await form.getByLabel(/Unit/).selectOption("box");
  await form.getByLabel(/Pieces per box/).fill("12");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("48 pcs")).toBeVisible();

  await page.getByRole("button", { name: "Scan" }).click();
  await page.getByLabel("Barcode", { exact: true }).fill("4006381333931");
  await page.getByRole("button", { name: "Use" }).click();
  const adj = page.getByRole("dialog", { name: "Pencils" });
  await adj.getByRole("button", { name: "One more" }).click();
  await adj.getByRole("button", { name: "Save +2" }).click();
  await expect(page.getByText("72 pcs")).toBeVisible(); // 6 boxes x 12
});

test("variants are listed under their item", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/inventory");
  await page.getByRole("button", { name: "Add a variant of Hammer" }).click();
  const form = page.getByRole("dialog", { name: "New variant" });
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue("Hammer");
  await form.getByLabel(/Variant label/).fill("Red / 500 g");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Red / 500 g")).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit Hammer – Red / 500 g" })).toBeVisible();
});

test("teach the AI a new item with a box drawn on the photo", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/teach");
  await page.getByLabel("New item name").fill("Torque wrench");
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page.getByRole("heading", { name: "Torque wrench" })).toBeVisible();
  await page.locator('input[type="file"][multiple]').setInputFiles([
    { name: "a.png", mimeType: "image/png", buffer: PNG }, { name: "b.png", mimeType: "image/png", buffer: PNG }]);
  await expect(page.getByRole("heading", { name: /Mark the torque wrench/ })).toBeVisible();
  await page.getByRole("button", { name: "Save & next" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Photos (2)" })).toBeVisible();
  await expect(page.getByText("“torque wrench”")).toBeVisible();
});

test("the audit log records changes with before and after", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/audit");
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
  await page.getByLabel("Action").selectOption("item");
  const row = page.getByRole("row", { name: /Changed Hammer/ }).first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByRole("cell", { name: "quantity" }).first()).toBeVisible();
  // the owner sees every organization's log
  await signIn(page, OWNER);
  await page.goto("/audit");
  await page.getByLabel("Organization", { exact: true }).selectOption({ label: "E2E Shop" });
  await expect(page.getByRole("cell", { name: "E2E Shop" }).first()).toBeVisible();
});

// ---- stock operations, stock-take, two-factor sign-in, password reset

/** RFC 6238 code, like an authenticator app */
function totp(secret: string, at = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of secret.replace(/\s|=/g, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const o = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

test("receive a dated batch and see it in Expiring soon", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/inventory");
  await page.getByRole("button", { name: "Stock of Hammer", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Stock: Hammer" });
  await panel.getByRole("button", { name: "Receive" }).click();
  await panel.getByLabel(/^Quantity/).fill("5");
  await panel.getByLabel(/Batch/).fill("H-77");
  const soon = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  await panel.getByLabel(/Expiry date/).fill(soon);
  await panel.getByLabel(/Supplier/).fill("Tool Wholesale");
  await panel.getByRole("button", { name: /^Receive 5/ }).click();
  await expect(panel.getByText("Received 5")).toBeVisible();
  await expect(panel.getByText("Batch H-77", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Write off" }).click();
  await panel.getByRole("button", { name: "damaged" }).click();
  await panel.getByRole("button", { name: /^Write off 1/ }).click();
  await expect(panel.getByText(/Wrote off 1/)).toBeVisible();
  await page.keyboard.press("Escape");

  await page.goto("/expiring");
  await expect(page.getByRole("cell", { name: "H-77" })).toBeVisible();
  await page.goto("/inventory-history");
  await expect(page.getByText("Written off").first()).toBeVisible();
  await expect(page.getByText(/Tool Wholesale/).first()).toBeVisible();
});

test("stock-take: count, see the difference, apply", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/stocktakes");
  await page.getByRole("button", { name: "New stock-take" }).click();
  await page.getByRole("button", { name: "Start counting" }).click();
  await expect(page.getByRole("heading", { name: /Stock-take #/ })).toBeVisible();
  const input = page.getByLabel("Counted Hammer", { exact: true });
  const expected = Number(await page.getByRole("row", { name: /^Hammer/ }).getByRole("cell").nth(1).innerText().then((t) => t.split(" ")[0]));
  await input.fill(String(expected - 1));
  await expect(page.getByRole("row", { name: /^Hammer/ }).getByText("-1")).toBeVisible();
  await page.getByRole("button", { name: "Apply counts" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("applied", { exact: true })).toBeVisible();
});

test("two-factor sign-in with an authenticator code", async ({ page }) => {
  await signIn(page, USER);
  await page.goto("/profile");
  await page.getByRole("button", { name: "Turn on" }).click();
  const keyBox = page.getByRole("dialog").locator("code").first();
  await expect(keyBox).toHaveText(/[A-Z2-7]{4}/); // loaded
  const key = (await keyBox.innerText()).replace(/\s/g, "");
  await page.getByLabel("Code from the app").fill(totp(key));
  await page.getByRole("button", { name: "Turn on" }).last().click();
  await expect(page.getByText("Two-factor sign-in is on.")).toBeVisible();
  await page.getByRole("button", { name: /I saved them/ }).click();

  await page.evaluate(() => localStorage.clear());
  await page.goto("/");
  await page.getByLabel("Email").fill(USER.email);
  await page.locator('input[type="password"]').fill(USER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Two-factor sign-in" })).toBeVisible();
  await page.getByLabel("Code").fill("000000");
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByText(/not correct/)).toBeVisible();
  await page.getByLabel("Code").fill(totp(key));
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
});

test("forgot password sends a reset link", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.goto("/");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("heading", { name: "Check your e-mail" })).toBeVisible();
  // the owner sees it in the outbox (no mail server in the test)
  await signIn(page, OWNER);
  await page.goto("/settings");
  await expect(page.getByRole("cell", { name: "Reset your AI Inventory password" })).toBeVisible();
});
