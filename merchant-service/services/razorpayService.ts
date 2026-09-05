// services/razorpayService.ts
// Phase 4 — Razorpay Orders API + Payments API integration (test mode).
// Must only be called through the gate engine — never directly from routes.
//
// Uses authorize-then-capture pattern (spec 4.2b): orders are created with
// payment.capture = "manual", then captured explicitly via the Payments API.

import Razorpay from "razorpay";

// ── Razorpay Client ────────────────────────────────────────────────────────

const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID;
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET;

if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
  console.warn(
    "WARNING: RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET is not set. Razorpay calls will fail."
  );
}

const razorpay = new Razorpay({
  key_id: RAZORPAY_KEY_ID ?? "",
  key_secret: RAZORPAY_KEY_SECRET ?? "",
});

// ── Types ──────────────────────────────────────────────────────────────────

export interface RazorpayOrderResult {
  orderId: string;
  amount: number;
  currency: string;
}

export interface RazorpayCaptureResult {
  paymentId: string;
  orderId: string;
  amount: number;
}

// ── Create Order (authorize only) ──────────────────────────────────────────

export async function createRazorpayOrder(
  amountPaise: number,
  currency: string,
  orderRef: string
): Promise<RazorpayOrderResult> {
  if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
    throw new Error("Razorpay credentials not configured");
  }

  try {
    const order = await razorpay.orders.create({
      amount: amountPaise,
      currency,
      receipt: orderRef,
      payment: {
        capture: "manual",
        capture_options: {
          automatic_expiry_period: 12,
          manual_expiry_period: 7200,
          refund_speed: "optimum",
        },
      },
    });

    return {
      orderId: order.id,
      amount: Number(order.amount),
      currency: order.currency,
    };
  } catch (razorpayError) {
    const err = razorpayError as any;
    const description =
      err?.error?.description ?? err?.description ?? err?.message ?? "Unknown Razorpay error";
    console.error(`Razorpay error: ${description}`);
    throw new Error(description);
  }
}

// ── Execute Tokenized Payment ──────────────────────────────────────────────

export async function executeTokenizedPayment(
  orderId: string,
  amountInPaise: number
): Promise<{ paymentId: string; status: string }> {
  if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
    throw new Error("Razorpay credentials not configured");
  }

  const puppeteer = await import("puppeteer-core");
  const express = (await import("express")).default;

  const CHROME_PATH =
    process.env.CHROME_PATH ||
    "C:/Program Files/Google/Chrome/Application/chrome.exe";

  const PAYMENT_TIMEOUT_MS = 90_000;
  const PORT = 0;

  const app = express();
  app.use(express.urlencoded({ extended: false }));

  app.get("/", (_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.send(`
<!DOCTYPE html>
<html><head><title>Razorpay Checkout</title></head><body>
<script src="https://checkout.razorpay.com/v1/checkout.js"></script>
<script>
  window.__paymentResult = null;
  window.__paymentError = null;
  try {
    var rzp = new Razorpay({
      key: '${RAZORPAY_KEY_ID}',
      amount: ${amountInPaise},
      currency: 'INR',
      name: 'PhasonPay',
      description: 'Tokenized payment',
      order_id: '${orderId}',
      handler: function(response) {
        window.__paymentResult = response;
      },
      modal: {
        ondismiss: function() {
          window.__paymentError = 'Checkout dismissed';
        }
      },
      prefill: {
        name: 'Test User',
        email: 'test@example.com',
        contact: '+919999999999'
      },
      theme: { color: '#3399fe' }
    });
    rzp.open();
  } catch(e) {
    window.__paymentError = e.message || String(e);
  }
</script>
</body></html>`);
  });

  const server = await new Promise<ReturnType<typeof app.listen>>(
    (resolve, reject) => {
      const s = app.listen(PORT, "127.0.0.1", () => resolve(s));
      s.on("error", reject);
    }
  );

  const baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;

  console.log(`[checkout] Starting payment for order: ${orderId}, amount: ${amountInPaise}p`);

  let browser;
  try {
    browser = await puppeteer.default.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    });

    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });

    // ── KEY FIX: Intercept requests to inject missing contact param ──────
    // Razorpay's React checkout doesn't register the contact field in its
    // internal state, so the POST to /standard_checkout/payments/create/ajax
    // is missing the contact param. We intercept and inject it.
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const url = request.url();
      if (url.includes("/standard_checkout/payments/create") && request.method() === "POST") {
        let postData = request.postData() || "";
        if (!postData.includes("contact=")) {
          postData += "&contact=%2B919999999999";
          console.log(`[checkout] Injected contact param into payment request`);
          request.continue({ postData });
        } else {
          request.continue();
        }
      } else {
        request.continue();
      }
    });

    console.log(`[checkout] Navigating to ${baseUrl}`);
    await page.goto(baseUrl, { waitUntil: "networkidle2", timeout: 15_000 });

    // Wait for Razorpay iframe
    await page.waitForFunction(
      () => Array.from(document.querySelectorAll("iframe")).some(f => (f as HTMLIFrameElement).src?.includes("razorpay")),
      { timeout: 10_000 }
    );

    const frame = page.frames().find(
      (f) => f.url().includes("razorpay") && f !== page.mainFrame()
    );
    if (!frame) throw new Error("Razorpay checkout iframe not found");

    await new Promise((r) => setTimeout(r, 3000));

    // ── Helper: Set value on React-controlled input via nativeInputValueSetter ─
    const setInputValue = async (sel: string, val: string, label: string) => {
      await frame.evaluate((s: string, v: string) => {
        const input = document.querySelector(s) as HTMLInputElement;
        if (!input) return;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        if (setter) setter.call(input, v);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        const tracker = (input as any)._valueTracker;
        if (tracker) { tracker.setValue(""); input.dispatchEvent(new Event("input", { bubbles: true })); }
      }, sel, val);
      const v = await frame.evaluate((s: string) => (document.querySelector(s) as HTMLInputElement)?.value || "", sel);
      console.log(`[checkout] ${label}: "${v}"`);
    };

    // ── Step 1: Fill contact (visual only — the intercept handles the API) ─
    await setInputValue('input[name="contact"]', "9999999999", "Contact");
    await new Promise((r) => setTimeout(r, 300));

    // Click contact Continue to advance form
    await frame.evaluate(() => {
      const btn = Array.from(document.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Continue" && b.type === "submit" && b.offsetWidth > 0
      );
      if (btn) btn.click();
    });
    console.log(`[checkout] Contact Continue clicked`);
    await new Promise((r) => setTimeout(r, 2000));

    // ── Step 2: Click Cards tab ──────────────────────────────────────────
    await frame.evaluate(() => {
      const cardEl = document.querySelector('[data-value="card"]');
      if (cardEl) {
        let target: Element = cardEl;
        while (target && target.tagName !== "BODY") {
          if (window.getComputedStyle(target).cursor === "pointer") break;
          target = target.parentElement || target;
        }
        (target as HTMLElement).click();
      }
    });
    console.log(`[checkout] Cards tab clicked`);
    await new Promise((r) => setTimeout(r, 3000));

    // ── Step 3: Fill card details ────────────────────────────────────────
    await setInputValue('input[name="card.number"]', "4386289407660153", "Card Number");
    await new Promise((r) => setTimeout(r, 300));
    await setInputValue('input[name="card.expiry"]', "1230", "Expiry");
    await new Promise((r) => setTimeout(r, 300));
    await setInputValue('input[name="card.cvv"]', "123", "CVV");
    await new Promise((r) => setTimeout(r, 500));

    // ── Step 4: Click card Submit ────────────────────────────────────────
    await frame.evaluate(() => {
      const btn = Array.from(document.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Continue" && b.type === "submit" && b.offsetWidth > 0
      );
      if (btn) btn.click();
    });
    console.log(`[checkout] Card Submit clicked`);
    await new Promise((r) => setTimeout(r, 2000));

    // Handle "Save your card" modal
    const hasModal = await frame.evaluate(() =>
      document.body?.textContent?.includes("Save your card") || document.body?.textContent?.includes("Maybe later")
    );
    if (hasModal) {
      await frame.evaluate(() => {
        const btn = Array.from(document.querySelectorAll("button")).find(
          (b) => b.textContent?.trim() === "Maybe later" && b.offsetWidth > 0
        );
        if (btn) btn.click();
      });
      console.log(`[checkout] Save-card modal dismissed`);
      await new Promise((r) => setTimeout(r, 2000));
    }

    // ── Step 5: Wait for bank auth page ──────────────────────────────────
    console.log(`[checkout] Waiting for bank auth page...`);
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const state = await frame.evaluate(() => {
        const body = document.body?.textContent || "";
        const otpInput = document.querySelector('input[name="otp"], input[placeholder*="OTP"], input[autocomplete="one-time-code"]');
        return {
          hasOtp: !!otpInput && (otpInput as HTMLElement).offsetWidth > 0,
          hasSuccess: body.includes("Success") || body.includes("SUCCESS"),
          hasFailure: body.includes("Failure") || body.includes("FAILED"),
          hasContactError: body.includes("contact field is required"),
        };
      });

      if (state.hasOtp || state.hasSuccess || state.hasFailure) {
        console.log(`[checkout] Bank auth detected at attempt ${i}`);
        break;
      }
      if (state.hasContactError) {
        throw new Error("Contact field validation failed — intercept may not have worked");
      }

      const result = await page.evaluate(() => (window as any).__paymentResult || (window as any).__paymentError);
      if (result) break;
    }

    // ── Step 6: Handle OTP or Success/Failure ────────────────────────────
    const otpSelectors = [
      'input[name="otp"]', 'input[placeholder*="OTP"]', 'input[placeholder*="otp"]',
      'input[autocomplete="one-time-code"]', 'input[placeholder*="6 digit"]',
    ];

    let otpHandled = false;
    for (const sel of otpSelectors) {
      try {
        const el = await frame.$(sel);
        if (el && await el.evaluate((e: any) => e.offsetWidth > 0)) {
          console.log(`[checkout] OTP field found: ${sel}`);
          // Focus the OTP input
          await frame.evaluate((s: string) => {
            const input = document.querySelector(s) as HTMLInputElement;
            if (input) { input.focus(); input.click(); }
          }, sel);
          await new Promise((r) => setTimeout(r, 300));
          // Type OTP via page.keyboard
          await page.keyboard.type("123456", { delay: 50 });
          console.log(`[checkout] OTP filled: 123456`);
          await new Promise((r) => setTimeout(r, 500));
          // Press Enter to submit OTP
          await page.keyboard.press("Enter");
          console.log(`[checkout] OTP submitted via Enter`);
          otpHandled = true;
          break;
        }
      } catch { /* ignore */ }
    }

    // Check for Success/Failure buttons
    if (!otpHandled) {
      for (const f of page.frames()) {
        if (f === page.mainFrame()) continue;
        try {
          const found = await f.evaluate(() => {
            const btns = Array.from(document.querySelectorAll("button, a, [role='button']"));
            const s = btns.find((b) => b.textContent?.trim().toLowerCase() === "success" && (b as HTMLElement).offsetWidth > 0);
            if (s) { (s as HTMLElement).click(); return true; }
            return false;
          });
          if (found) {
            console.log(`[checkout] Clicked Success button`);
            otpHandled = true;
            break;
          }
        } catch { /* cross-origin */ }
      }
    }

    // ── Step 7: Wait for payment result ──────────────────────────────────
    await new Promise((r) => setTimeout(r, 3000));
    const paymentResult = await page.waitForFunction(
      () => (window as any).__paymentResult || (window as any).__paymentError,
      { timeout: PAYMENT_TIMEOUT_MS }
    );

    const result = await paymentResult.jsonValue();

    if (result && typeof result === "object" && "razorpay_payment_id" in result) {
      console.log(`[checkout] ✅ PAYMENT SUCCESS — razorpay_payment_id: ${(result as any).razorpay_payment_id}`);
      return { paymentId: (result as any).razorpay_payment_id, status: "authorized" };
    }

    const errorResult = await page.evaluate(() => (window as any).__paymentError);
    if (errorResult) throw new Error(`Payment failed: ${errorResult}`);

    throw new Error("Payment completed but no payment_id received");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[checkout] Tokenized payment error: ${message}`);
    throw new Error(message);
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
}

// ── Capture Payment ────────────────────────────────────────────────────────

export async function captureRazorpayPayment(
  orderId: string,
  amountInPaise: number
): Promise<RazorpayCaptureResult> {
  if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
    throw new Error("Razorpay credentials not configured");
  }

  const order = await razorpay.orders.fetch(orderId);
  if (!order || !order.id) throw new Error(`Razorpay order ${orderId} not found`);

  const paymentsResponse = await razorpay.orders.fetchPayments(orderId);
  if (!paymentsResponse.items || paymentsResponse.items.length === 0) {
    throw new Error(`No payments found for Razorpay order ${orderId}`);
  }

  const payment = paymentsResponse.items[0];
  const captured = await razorpay.payments.capture(payment.id, amountInPaise, order.currency);

  return { paymentId: captured.id, orderId, amount: Number(captured.amount) };
}

// ── Webhook Signature Verification ─────────────────────────────────────────

export function validateWebhookSignature(body: string, signature: string): boolean {
  if (!RAZORPAY_KEY_SECRET) throw new Error("Razorpay credentials not configured");
  return Razorpay.validateWebhookSignature(body, signature, RAZORPAY_KEY_SECRET);
}
