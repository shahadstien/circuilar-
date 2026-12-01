# Inclusive Places: connect your own AI API

The app no longer uses Claude. It sends every analysis to **your own endpoint**, a small server that holds your API key and calls the AI provider you choose.

```
Browser (index.html)  ──POST {prompt, images}──▶  Your worker (holds API key)  ──▶  Gemini / OpenAI / Groq / OpenRouter
                      ◀──── {result: {...}} ────
```

Why a worker? An API key placed in website code can be copied by anyone who opens the page. The worker keeps the key secret.

## What's in this folder

| File | What it is |
|---|---|
| `index.html` | The whole app |
| `config.js` | **The one setting you change:** your worker URL |
| `data/burj-khalifa.json` | The Burj Khalifa test case (230 team-labeled entries) |
| `worker/worker.js` | The AI proxy (Cloudflare Worker, free plan) |
| `worker/wrangler.toml` | Worker settings: provider, model, allowed sites |

## Step 1: Get an API key

Pick one provider:

- **Google Gemini:** create a key at Google AI Studio (aistudio.google.com). Free tier available.
- **Groq:** create a key at console.groq.com. Free tier available.
- **OpenAI:** create a key at platform.openai.com (paid).
- **OpenRouter:** create a key at openrouter.ai (has some free models).

The model you choose **must accept images**.

## Step 2: Deploy the worker (free)

You need Node.js installed and a free Cloudflare account.

```bash
cd worker
npx wrangler login                 # opens a browser to sign in to Cloudflare
npx wrangler secret put API_KEY    # paste your provider key when asked
```

Edit `worker/wrangler.toml`:

| Provider | PROVIDER | MODEL (example, check the provider's current list) | BASE_URL |
|---|---|---|---|
| Gemini | `gemini` | `gemini-3.5-flash` | leave empty |
| Groq | `openai` | a Groq vision model id | `https://api.groq.com/openai/v1` |
| OpenAI | `openai` | `gpt-4o-mini` | leave empty |
| OpenRouter | `openai` | a vision model id | `https://openrouter.ai/api/v1` |

If your model rejects strict JSON mode, set `JSON_MODE = "false"`; the worker still reads JSON from the reply.

Then deploy:

```bash
npx wrangler deploy
```

It prints a URL like `https://inclusive-places-ai.your-name.workers.dev`.

**No terminal?** In the Cloudflare dashboard go to Workers & Pages → Create → Worker, paste `worker.js`, then add the settings under Settings → Variables and Secrets (make `API_KEY` a **Secret**).

## Step 3: Point the app at your worker

Open `config.js` and paste the worker URL:

```js
window.APP_CONFIG = {
  AI_ENDPOINT: "https://inclusive-places-ai.your-name.workers.dev"
};
```

## Step 4: Run or host the website

Test on your computer (opening `index.html` by double-click won't work, because browsers block loading the test-case file that way):

```bash
npx serve .          # then open the address it prints
```

Host it for free on **GitHub Pages**, **Netlify** (drag the folder onto app.netlify.com/drop) or **Vercel**.

## Step 5: Lock the worker to your site

Once the site has its address, set `ALLOWED_ORIGINS` in `wrangler.toml` to it (for example `https://yourname.github.io`) and run `npx wrangler deploy` again. Otherwise anyone who finds your worker URL could spend your quota.

## Check the worker on its own

```bash
curl -X POST https://inclusive-places-ai.your-name.workers.dev \
  -H "content-type: application/json" \
  -d '{"prompt":"Reply with only this JSON: {\"ok\": true}","images":[]}'
# expected: {"result":{"ok":true}}
```

## Using a different backend

Any server works if it follows this contract:

- **Request:** `POST` with JSON `{ "prompt": string, "images": [base64 JPEG strings, max 3] }`
- **Success:** `200` with `{ "result": <the JSON object the model returned> }`
- **Errors:** `429` when rate-limited; any other non-200 with `{ "error": "message" }`
- It must send CORS headers allowing your site.

The prompt (labeling rules for the seven criteria) is built in `index.html` in the function `prompt()`; the call is in `askAI()`. The scoring is done in the browser and does not depend on the provider.

## Where data is stored

In this standalone version, places, entries and label corrections are saved **in each person's browser** (localStorage). Images are stored as small previews. This is fine for a demo, but teammates won't see each other's data and a browser holds roughly 100 photos. For shared team data, the next step is a database such as Supabase; only the `localDB()` function in `index.html` needs replacing.

## Privacy note

On some free tiers the provider may use your requests to improve its products (Google's free Gemini tier does). Tell users, and ask them not to upload photos showing people's faces.
