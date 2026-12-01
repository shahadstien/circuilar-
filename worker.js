/**
 * Inclusive Places: AI proxy (Cloudflare Worker)
 *
 * The website sends:   POST { "prompt": "...", "images": ["<base64 jpeg>", ...] }
 * This worker returns: { "result": <the JSON the model produced> }
 *
 * Your API key stays here as a secret and never reaches the browser.
 *
 * Settings (wrangler.toml [vars] and secrets):
 *   API_KEY          secret: your provider key (npx wrangler secret put API_KEY)
 *   PROVIDER         "gemini" (Google) or "openai" (OpenAI or any OpenAI-compatible API: Groq, OpenRouter...)
 *   MODEL            the model id, e.g. "gemini-3.5-flash" or "gpt-4o-mini"
 *   BASE_URL         only for PROVIDER=openai. Default https://api.openai.com/v1
 *                    Groq: https://api.groq.com/openai/v1   OpenRouter: https://openrouter.ai/api/v1
 *   JSON_MODE        "true" (default) asks the model for strict JSON. Set "false" if your model rejects it.
 *   ALLOWED_ORIGINS  comma-separated site URLs allowed to call this worker, e.g. "https://yourname.github.io".
 *                    Use "*" only while testing.
 */
const MAX_IMAGES = 3, MAX_PROMPT = 200000, MAX_IMAGE_B64 = 8_000_000;

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "*").split(",").map(s => s.trim()).filter(Boolean);
    const anyOrigin = allowed.includes("*");
    const cors = {
      "Access-Control-Allow-Origin": anyOrigin ? "*" : (allowed.includes(origin) ? origin : allowed[0] || ""),
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
      "Vary": "Origin",
    };
    const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors, "content-type": "application/json" } });

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return reply({ error: "Use POST" }, 405);
    if (!anyOrigin && !allowed.includes(origin)) return reply({ error: "This site is not allowed to use the AI endpoint" }, 403);
    if (!env.API_KEY) return reply({ error: "API_KEY secret is not set on the worker" }, 500);

    let body;
    try { body = await request.json(); } catch { return reply({ error: "Body must be JSON" }, 400); }
    const prompt = body?.prompt, images = Array.isArray(body?.images) ? body.images : [];
    if (typeof prompt !== "string" || !prompt || prompt.length > MAX_PROMPT) return reply({ error: "Missing or too long prompt" }, 400);
    if (images.length > MAX_IMAGES || images.some(i => typeof i !== "string" || i.length > MAX_IMAGE_B64)) return reply({ error: "Too many or too large images" }, 400);

    let text;
    try {
      text = (env.PROVIDER || "gemini").toLowerCase() === "gemini"
        ? await callGemini(env, prompt, images)
        : await callOpenAICompatible(env, prompt, images);
    } catch (e) {
      return reply({ error: e.message || "Provider error" }, e.status === 429 ? 429 : 502);
    }
    const result = parseJSON(text);
    if (result === undefined) return reply({ error: "The model did not return JSON", raw: String(text).slice(0, 1500) }, 502);
    return reply({ result });
  },
};

async function callGemini(env, prompt, images) {
  const model = env.MODEL || "gemini-3.5-flash";
  const parts = [{ text: prompt }, ...images.map(data => ({ inline_data: { mime_type: "image/jpeg", data } }))];
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.API_KEY },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: { temperature: 0, ...(env.JSON_MODE === "false" ? {} : { responseMimeType: "application/json" }) },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error?.message || `Gemini error ${res.status}`), { status: res.status });
  return (data.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
}

async function callOpenAICompatible(env, prompt, images) {
  const base = (env.BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const content = [{ type: "text", text: prompt }, ...images.map(b => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${b}` } }))];
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.API_KEY}` },
    body: JSON.stringify({
      model: env.MODEL || "gpt-4o-mini",
      temperature: 0,
      messages: [{ role: "user", content }],
      ...(env.JSON_MODE === "false" ? {} : { response_format: { type: "json_object" } }),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error?.message || `Provider error ${res.status}`), { status: res.status });
  return data.choices?.[0]?.message?.content || "";
}

/* Reads the reply tolerantly: plain JSON, a ```json fence, or the outermost {...} */
function parseJSON(t) {
  const tries = [t, (t.match(/```(?:json)?\s*([\s\S]*?)```/) || [])[1], t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)];
  for (const x of tries) { if (!x) continue; try { return JSON.parse(x); } catch {} }
  return undefined;
}
