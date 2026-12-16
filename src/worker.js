import { DurableObject } from "cloudflare:workers";
import "../public/praytimes.js";
const PT = globalThis.PrayTimes;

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
  norm(v) { return typeof v === "object" && v ? v : { t: v || Date.now(), weigh: true, water: false, prayer: false }; }
  async add(endpoint, topics, loc) {
    const s = await this.subs();
    if (!s[endpoint] && Object.keys(s).length >= MAX_SUBS) throw new Error("voll");
    const cur = this.norm(s[endpoint]);
    if (!s[endpoint]) { cur.weigh = true; cur.water = false; }
    if (topics && typeof topics === "object") { cur.weigh = topics.weigh === true; cur.water = topics.water === true; cur.prayer = topics.prayer === true; }
    if (loc && typeof loc.lat === "number" && typeof loc.lon === "number" && Math.abs(loc.lat) <= 66 && Math.abs(loc.lon) <= 180) cur.loc = { lat: Math.round(loc.lat * 100) / 100, lon: Math.round(loc.lon * 100) / 100, name: String(loc.name || "").slice(0, 60), zone: validZone(loc.zone) };
    if (!cur.prayer) delete cur.loc;
    cur.t = Date.now();
    s[endpoint] = cur;
    await this.ctx.storage.put("subs", s);
  }
  async setLast(endpoint, type) {
    const s = await this.subs(); if (!s[endpoint]) return;
    const cur = this.norm(s[endpoint]); cur.last = type; s[endpoint] = cur;
    await this.ctx.storage.put("subs", s);
  }
  async lastType(endpoint) { const v = (await this.subs())[endpoint]; return v ? this.norm(v).last || null : null; }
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
  async pushTopic(topic, sub, test) {
    const res = {}; const all = await this.subs();
    for (const e of Object.keys(all)) {
      if (!this.norm(all[e])[topic]) continue;
      await this.setLast(e, test ? topic + "-test" : topic);
      try { res[e.slice(0, 40)] = await this.pushOne(e, sub); } catch (x) { res[e.slice(0, 40)] = String(x); }
    }
    return res;
  }
  async testOne(endpoint, topic, sub) {
    if (topic === "prayer") {
      const v = this.norm((await this.subs())[endpoint] || {}); const loc = v.loc || { lat: 52.2799, lon: 8.0472 };
      const nx = nextPrayer(loc, Date.now());
      await this.setLast(endpoint, "prayer-test|" + nx.name + "|" + nx.label + "|" + nx.hm);
    } else await this.setLast(endpoint, topic + "-test");
    return this.pushOne(endpoint, sub);
  }
  async prayerTick(minuteStart, sub) {
    const all = await this.subs(); const res = {};
    for (const e of Object.keys(all)) {
      const v = this.norm(all[e]); if (!v.prayer || !v.loc) continue;
      for (const p of prayersAround(v.loc, minuteStart)) {
        const remind = p.at.getTime() - 15 * 60000;
        if (remind >= minuteStart && remind < minuteStart + 60000) {
          await this.setLast(e, "prayer|" + p.name + "|" + p.label + "|" + p.hm);
          try { res[e.slice(0, 40)] = await this.pushOne(e, sub); } catch (x) { res[e.slice(0, 40)] = String(x); }
        }
      }
    }
    return res;
  }
}

function validZone(z) { try { if (typeof z === "string" && z.length < 64) { new Intl.DateTimeFormat("en", { timeZone: z }); return z; } } catch {} return "Europe/Berlin"; }
function zoneYMD(ms, zone) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms)).split("-");
  return [+p[0], +p[1], +p[2]];
}
function prayersAround(loc, ms) {
  const zone = loc.zone || "Europe/Berlin", out = [];
  for (const off of [-1, 0, 1]) { const [y, m, d] = zoneYMD(ms + off * 86400000, zone); out.push(...PT.day(y, m, d, loc, zone)); }
  return out;
}
function nextPrayer(loc, ms) { return prayersAround(loc, ms).find((p) => p.at.getTime() > ms) || prayersAround(loc, ms)[0]; }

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
    if (url.pathname === "/api/subscribe") { try { await s.add(ep, data.topics, data.loc); } catch { return json({ error: "voll" }, 429); } return json({ ok: true }); }
    if (url.pathname === "/api/unsubscribe") { await s.remove(ep); return json({ ok: true }); }
    if (url.pathname === "/api/test") {
      if (!(await s.has(ep))) return json({ error: "unbekannt" }, 404);
      const topic = ["water", "prayer"].includes(data.topic) ? data.topic : "weigh";
      return json({ status: await s.testOne(ep, topic, url.origin) });
    }
    if (url.pathname === "/api/msg") { return json({ type: await s.lastType(ep) }); }
    return json({ error: "not found" }, 404);
  },
  async scheduled(event, env, ctx) {
    // Läuft minütlich (Gebetszeiten); Wiegen und Wasser nur zur vollen Stunde; entscheidet nach deutscher Zeit (Sommer-/Winterzeit automatisch).
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", weekday: "short", hour: "2-digit", hour12: false }).formatToParts(new Date(event.scheduledTime));
    const wd = parts.find((p) => p.type === "weekday").value, hr = +parts.find((p) => p.type === "hour").value;
    const sub = env.APP_URL || "https://besser-leben.d-smulski.workers.dev";
    const minuteStart = Math.floor(event.scheduledTime / 60000) * 60000;
    ctx.waitUntil(stub(env).prayerTick(minuteStart, sub));
    const mi = new Date(event.scheduledTime).getUTCMinutes();
    if (mi !== 0) return;
    if (wd === "Sun" && hr === 9) ctx.waitUntil(stub(env).pushTopic("weigh", sub));
    if (hr === 12 || hr === 16 || hr === 20) ctx.waitUntil(stub(env).pushTopic("water", sub));
  },
};
