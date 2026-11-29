/**
 * Cloudflare Pages Function: POST /api/waitlist
 * Zero external dependencies. Free tier: 100,000 requests/day.
 *
 * Optional Environment Bindings (set in Cloudflare Pages -> Settings):
 *   - WAITLIST_KV         (KV Namespace binding — stores every signup durably)
 *   - TELEGRAM_BOT_TOKEN  (Encrypted secret — sends instant ping to owner)
 *   - TELEGRAM_CHAT_ID    (Encrypted secret — owner's Telegram chat id)
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  // Honeypot spam trap — silently pretend success for bots.
  if (payload && String(payload.website_hp || "").trim() !== "") {
    return json({ ok: true });
  }

  const email = String(payload?.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return json({ ok: false, error: "Please enter a valid email address." }, 400);
  }

  const plan = String(payload?.plan || "unknown").slice(0, 64);
  const pain = String(payload?.pain || "unknown").slice(0, 64);
  const agents = Array.isArray(payload?.agents)
    ? payload.agents.map((a) => String(a).slice(0, 32)).slice(0, 8)
    : [];

  const record = {
    email,
    plan,
    pain,
    agents,
    created_utc: new Date().toISOString(),
    country: request.headers.get("CF-IPCountry") || "XX",
  };

  // 1. Persist to Cloudflare KV if bound
  if (env.WAITLIST_KV) {
    const key = `wl:${record.created_utc}:${email}`;
    await env.WAITLIST_KV.put(key, JSON.stringify(record));
  }

  // 2. Instant Telegram notification to owner if configured
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    const text = [
      "NEW WAITLIST LEAD (Integrity Harness)",
      `Email: ${record.email}`,
      `Plan: ${record.plan}`,
      `Pain: ${record.pain}`,
      `Agents: ${record.agents.join(", ") || "none"}`,
      `Country: ${record.country}`,
    ].join("\n");

    try {
      await fetch(
        `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: env.TELEGRAM_CHAT_ID,
            text,
            disable_web_page_preview: true,
          }),
        }
      );
    } catch {
      // Never block user confirmation on Telegram hiccups.
    }
  }

  return json({ ok: true });
}
