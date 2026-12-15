import { DurableObject } from "cloudflare:workers";

// Besser leben – Erinnerungsdienst.
// Speichert nur anonyme Push-Empfängeradressen (keine Einträge, keine Gesundheitsdaten)
// und schickt sonntags um 9 Uhr (Europe/Berlin) eine Push-Nachricht ohne Inhalt.

const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uStr = (s) => b64u(new TextEncoder().encode(s));
const MAX_SUBS = 20;

export class Reminder extends DurableObject {
  async keys() {
    let k = await this.ctx.storage.get("vapid");
    if (!k) {
      const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      const pub = b64u(await crypto.subtle.exportKey("raw", pair.publicKey));
      const priv = await crypto.subtle.exportKey("jwk", pair.privateKey);
      k = { pub, priv };
      await this.ctx.storage.put("vapid", k);
    }
    return k;
  }
  async publicKey() { return (await this.keys()).pub; }
  async subs() { return (await this.ctx.storage.get("subs")) || {}; }
  async add(endpoint) {
    const s = await this.subs();
    if (!s[endpoint] && Object.keys(s).length >= MAX_SUBS) throw new Error("voll");
    s[endpoint] = Date.now();
    await this.ctx.storage.put("subs", s);
  }
  async remove(endpoint) {
    const s = await this.subs(); delete s[endpoint];
    await this.ctx.storage.put("subs", s);
  }
  async has(endpoint) { return !!(await this.subs())[endpoint]; }
  async pushOne(endpoint, sub) {
    const k = await this.keys();
    const key = await crypto.subtle.importKey("jwk", k.priv, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const aud = new URL(endpoint).origin;
    const head = b64uStr(JSON.stringify({ typ: "JWT", alg: "ES256" }));
    const body = b64uStr(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub }));
    const sig = b64u(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(head + "." + body)));
    const r = await fetch(endpoint, { method: "POST", headers: { TTL: "21600", Urgency: "normal", Authorization: `vapid t=${head}.${body}.${sig}, k=${k.pub}` } });
    if (r.status === 404 || r.status === 410) await this.remove(endpoint);
    return r.status;
  }
  async pushAll(sub) {
    const res = {};
    for (const e of Object.keys(await this.subs())) {
      try { res[e.slice(0, 40)] = await this.pushOne(e, sub); } catch (x) { res[e.slice(0, 40)] = String(x); }
    }
    return res;
  }
}

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const stub = (env) => env.REMINDER.get(env.REMINDER.idFromName("main"));
const okEndpoint = (e) => typeof e === "string" && e.length < 1000 && /^https:\/\/[a-z0-9.-]+\//i.test(e);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    const s = stub(env);
    if (url.pathname === "/api/vapid" && req.method === "GET") return json({ key: await s.publicKey() });
    if (req.method !== "POST") return json({ error: "method" }, 405);
    let data; try { data = await req.json(); } catch { return json({ error: "json" }, 400); }
    const ep = data && data.endpoint;
    if (!okEndpoint(ep)) return json({ error: "endpoint" }, 400);
    if (url.pathname === "/api/subscribe") { try { await s.add(ep); } catch { return json({ error: "voll" }, 429); } return json({ ok: true }); }
    if (url.pathname === "/api/unsubscribe") { await s.remove(ep); return json({ ok: true }); }
    if (url.pathname === "/api/test") {
      if (!(await s.has(ep))) return json({ error: "unbekannt" }, 404);
      return json({ status: await s.pushOne(ep, url.origin) });
    }
    return json({ error: "not found" }, 404);
  },
  async scheduled(event, env, ctx) {
    // Zwei Zeitpläne (7 und 8 Uhr UTC) decken Sommer- und Winterzeit ab; gesendet wird nur, wenn es in Berlin 9 Uhr am Sonntag ist.
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", weekday: "short", hour: "2-digit", hour12: false }).formatToParts(new Date(event.scheduledTime));
    const wd = parts.find((p) => p.type === "weekday").value, hr = +parts.find((p) => p.type === "hour").value;
    if (wd !== "Sun" || hr !== 9) return;
    ctx.waitUntil(stub(env).pushAll(env.APP_URL || "https://besser-leben.d-smulski.workers.dev"));
  },
};
