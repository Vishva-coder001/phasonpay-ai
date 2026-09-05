// src/reasoning/aiGateway.ts
// Phase 5 — Multi-provider AI gateway with automatic failover.
// Providers: Gemini → Groq → OpenRouter → Together AI (all free-tier eligible).
// Takes a BuyerBrief + CatalogItem[] and returns the best-matching item.

import type { BuyerBrief, CatalogItem } from "shared/types";

// ── Types ──────────────────────────────────────────────────────────────────

export interface SelectionResult {
  itemId: string;
  reason: string;
}

export interface GatewayConfig {
  geminiApiKey?: string;
  groqApiKey?: string;
  openrouterApiKey?: string;
  togetherApiKey?: string;
}

// ── Prompt ─────────────────────────────────────────────────────────────────

function buildPrompt(brief: BuyerBrief, catalog: CatalogItem[]): string {
  const catalogJson = catalog.map((item) => ({
    id: item.id,
    name: item.name,
    priceInPaise: item.priceInPaise,
    currency: item.currency,
    category: item.category,
    attributes: item.attributes,
    stock: item.stock,
  }));

  return `You are an autonomous shopping agent. You must select exactly ONE item from the catalog that best matches the buyer's brief.

Buyer brief:
- Budget: ${brief.budget} paise (₹${(brief.budget / 100).toFixed(2)})
- Shopping list: ${brief.shoppingList.length > 0 ? brief.shoppingList.join(", ") : "(any useful item)"}
- Preferences: ${brief.preferences ? JSON.stringify(brief.preferences) : "none"}

Available catalog (JSON):
${JSON.stringify(catalogJson, null, 2)}

Rules:
1. Pick the SINGLE best item that matches the buyer's brief. Prioritize matching the shopping list and preferences over price.
2. If the brief asks for "expensive" or "premium", pick the highest-priced item in the catalog.
3. If the brief asks for "cheap" or "budget", pick the lowest-priced item.
4. You MUST respond with ONLY a JSON object — no markdown, no explanation outside the JSON.

Response format (strict JSON):
{"itemId": "<the catalog item id>", "reason": "<one sentence explaining why>"}`;
}

// ── Provider: Gemini ───────────────────────────────────────────────────────

async function callGemini(
  prompt: string,
  apiKey: string
): Promise<SelectionResult> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 1024,
        responseMimeType: "application/json",
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Gemini ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini returned empty response");

  return parseSelection(text);
}

// ── Provider: Groq ─────────────────────────────────────────────────────────

async function callGroq(prompt: string, apiKey: string): Promise<SelectionResult> {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "allam-2-7b",
      messages: [
        {
          role: "system",
          content: "You are a shopping assistant. Respond with ONLY valid JSON, no markdown.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.2,
      max_tokens: 1024,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Groq ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = await res.json();
  const msg = data?.choices?.[0]?.message;
  // gpt-oss models may put the response in 'reasoning' with empty 'content'
  const text = msg?.content || msg?.reasoning;
  if (!text) throw new Error("Groq returned empty response");

  return parseSelection(text);
}

// ── Provider: OpenRouter ───────────────────────────────────────────────────

async function callOpenRouter(
  prompt: string,
  apiKey: string
): Promise<SelectionResult> {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "HTTP-Referer": "https://phasonpay.ai",
      "X-Title": "PhasonPay Buyer Agent",
    },
    body: JSON.stringify({
      model: "nvidia/nemotron-3.5-lightning:free",
      messages: [
        {
          role: "system",
          content: "You are a shopping assistant. Respond with ONLY valid JSON, no markdown.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.2,
      max_tokens: 1024,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`OpenRouter ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("OpenRouter returned empty response");

  return parseSelection(text);
}

// ── Provider: Together AI ──────────────────────────────────────────────────

async function callTogether(
  prompt: string,
  apiKey: string
): Promise<SelectionResult> {
  const res = await fetch("https://api.together.xyz/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "meta-llama/Llama-4-Scout-17B-16E-Instruct",
      messages: [
        {
          role: "system",
          content: "You are a shopping assistant. Respond with ONLY valid JSON, no markdown.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.2,
      max_tokens: 1024,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Together ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("Together AI returned empty response");

  return parseSelection(text);
}

// ── Response Parser ────────────────────────────────────────────────────────

function parseSelection(text: string): SelectionResult {
  // Strip markdown fences if present
  let cleaned = text.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, "").replace(/\n?```\s*$/, "");
  }

  const parsed = JSON.parse(cleaned);

  if (!parsed.itemId || typeof parsed.itemId !== "string") {
    throw new Error("AI response missing valid itemId");
  }

  return {
    itemId: parsed.itemId,
    reason: parsed.reason || "Selected by AI gateway",
  };
}

// ── Main Gateway Function ──────────────────────────────────────────────────

type ProviderFn = (prompt: string, apiKey: string) => Promise<SelectionResult>;

interface ProviderDef {
  name: string;
  key: string | undefined;
  call: ProviderFn;
}

/**
 * Selects the best catalog item for a buyer brief using multi-provider AI.
 * Tries providers in order: Gemini → Groq → OpenRouter → Together AI.
 * Falls through to the next on any error (rate limit, auth, network).
 */
export async function selectItem(
  brief: BuyerBrief,
  catalog: CatalogItem[],
  config: GatewayConfig
): Promise<SelectionResult> {
  if (catalog.length === 0) {
    throw new Error("Catalog is empty — nothing to select from");
  }

  const prompt = buildPrompt(brief, catalog);

  const providers: ProviderDef[] = [
    { name: "Groq", key: config.groqApiKey, call: callGroq },
    { name: "Gemini", key: config.geminiApiKey, call: callGemini },
    { name: "OpenRouter", key: config.openrouterApiKey, call: callOpenRouter },
    { name: "Together AI", key: config.togetherApiKey, call: callTogether },
  ];

  const errors: string[] = [];

  for (const provider of providers) {
    if (!provider.key) {
      console.log(`[ai-gateway] Skipping ${provider.name} — no API key configured`);
      continue;
    }

    try {
      console.log(`[ai-gateway] Trying ${provider.name}...`);
      const result = await provider.call(prompt, provider.key);

      // Validate the returned itemId exists in the catalog
      const found = catalog.find((item) => item.id === result.itemId);
      if (!found) {
        errors.push(`${provider.name}: returned unknown itemId "${result.itemId}"`);
        console.log(`[ai-gateway] ${provider.name} returned unknown itemId, falling through`);
        continue;
      }

      console.log(`[ai-gateway] ${provider.name} selected: "${found.name}" — ${result.reason}`);
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${provider.name}: ${msg}`);
      console.log(`[ai-gateway] ${provider.name} failed: ${msg} — trying next provider`);
    }
  }

  // All providers failed or no keys configured — fall back to cheapest item
  console.log(`[ai-gateway] All providers failed or unavailable. Falling back to cheapest item.`);
  console.log(`[ai-gateway] Errors: ${errors.join("; ")}`);

  const cheapest = catalog.reduce((a, b) => (a.priceInPaise < b.priceInPaise ? a : b));
  return {
    itemId: cheapest.id,
    reason: `AI gateway unavailable — fell back to cheapest item "${cheapest.name}" (₹${(cheapest.priceInPaise / 100).toFixed(2)})`,
  };
}
