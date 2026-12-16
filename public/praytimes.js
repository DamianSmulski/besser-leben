/* Gebetszeiten-Berechnung (astronomisch, nach dem verbreiteten PrayTimes-Verfahren).
   Methode: Muslim World League (Fajr 18°, Ischa 17°), Asr Standard (Schattenfaktor 1).
   Hohe Breiten (z. B. Sommer in Norddeutschland): Winkel-Methode ("angle based").
   Läuft in der App und im Cloudflare-Dienst identisch. */
(function (root) {
  var rad = Math.PI / 180, deg = 180 / Math.PI;
  function fix(a, b) { a = a - b * Math.floor(a / b); return a < 0 ? a + b : a; }
  var dsin = function (d) { return Math.sin(d * rad); }, dcos = function (d) { return Math.cos(d * rad); }, dtan = function (d) { return Math.tan(d * rad); };
  var darcsin = function (x) { return Math.asin(x) * deg; }, darccos = function (x) { return Math.acos(x) * deg; };
  var darctan2 = function (y, x) { return Math.atan2(y, x) * deg; }, darccot = function (x) { return Math.atan(1 / x) * deg; };

  function julian(y, m, d) {
    if (m <= 2) { y -= 1; m += 12; }
    var A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4);
    return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
  }
  function sunPos(jd) {
    var D = jd - 2451545.0, g = fix(357.529 + 0.98560028 * D, 360), q = fix(280.459 + 0.98564736 * D, 360);
    var L = fix(q + 1.915 * dsin(g) + 0.020 * dsin(2 * g), 360), e = 23.439 - 0.00000036 * D;
    var RA = darctan2(dcos(e) * dsin(L), dcos(L)) / 15;
    return { decl: darcsin(dsin(e) * dsin(L)), eqt: q / 15 - fix(RA, 24) };
  }

  var METHOD = { fajr: 18, isha: 17, asr: 1 };

  // Liefert für ein Datum (y,m,d) und Ort die Zeiten in Stunden Ortszeit (tz = UTC-Versatz in Stunden).
  function compute(y, m, d, lat, lon, tz) {
    var jDate = julian(y, m, d) - lon / (15 * 24);
    function midDay(t) { return fix(12 - sunPos(jDate + t).eqt, 24); }
    function angleTime(angle, t, ccw) {
      var decl = sunPos(jDate + t).decl, noon = midDay(t);
      var x = (-dsin(angle) - dsin(decl) * dsin(lat)) / (dcos(decl) * dcos(lat));
      if (x > 1 || x < -1) return NaN;
      var T = darccos(x) / 15;
      return noon + (ccw ? -T : T);
    }
    function asrTime(f, t) { var decl = sunPos(jDate + t).decl; return angleTime(-darccot(f + dtan(Math.abs(lat - decl))), t); }
    // Startwerte (Anteile am Tag), dann eine Verfeinerung
    var t = { fajr: 5, sunrise: 6, dhuhr: 12, asr: 13, sunset: 18, isha: 18 };
    for (var it = 0; it < 2; it++) {
      var p = {}; for (var k in t) p[k] = t[k] / 24;
      t = {
        fajr: angleTime(METHOD.fajr, p.fajr, true),
        sunrise: angleTime(0.833, p.sunrise, true),
        dhuhr: midDay(p.dhuhr),
        asr: asrTime(METHOD.asr, p.asr),
        sunset: angleTime(0.833, p.sunset),
        isha: angleTime(METHOD.isha, p.isha)
      };
    }
    // Hohe Breiten: Fajr/Ischa höchstens Winkel/60 der Nacht vom Sonnenauf-/untergang entfernt
    var night = fix(t.sunrise - t.sunset, 24);
    var fajrMax = night * METHOD.fajr / 60, ishaMax = night * METHOD.isha / 60;
    if (isNaN(t.fajr) || fix(t.sunrise - t.fajr, 24) > fajrMax) t.fajr = t.sunrise - fajrMax;
    if (isNaN(t.isha) || fix(t.isha - t.sunset, 24) > ishaMax) t.isha = t.sunset + ishaMax;
    var out = {};
    for (var n in t) out[n] = t[n] + tz - lon / 15;
    out.maghrib = out.sunset;
    return out;
  }

  // UTC-Versatz einer Zeitzone (in Stunden) an einem Datum, z. B. Europe/Berlin -> 1 oder 2
  function tzOffset(y, m, d, zone) {
    var probe = new Date(Date.UTC(y, m - 1, d, 12));
    var parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false, day: '2-digit' }).formatToParts(probe);
    var get = function (tp) { return +parts.find(function (p) { return p.type === tp; }).value; };
    var diff = (get('hour') + get('minute') / 60) - 12 + (get('day') - d) * 24;
    return Math.round(diff * 4) / 4;
  }

  var NAMES = [['fajr', 'Fajr', 'Morgengebet'], ['dhuhr', 'Dhuhr', 'Mittagsgebet'], ['asr', 'Asr', 'Nachmittagsgebet'], ['maghrib', 'Maghrib', 'Abendgebet'], ['isha', 'Ischa', 'Nachtgebet']];

  // Gebetszeiten eines Kalendertags in einer Zeitzone als echte Zeitpunkte (Date)
  function day(y, m, d, loc, zone) {
    zone = zone || 'Europe/Berlin';
    var tz = tzOffset(y, m, d, zone), t = compute(y, m, d, loc.lat, loc.lon, tz);
    return NAMES.map(function (n) {
      var h = t[n[0]], mins = Math.round(h * 60);
      var at = new Date(Date.UTC(y, m - 1, d, 0, mins) - tz * 3600000);
      return { key: n[0], name: n[1], label: n[2], at: at, hm: String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0') };
    });
  }

  root.PrayTimes = { day: day, compute: compute, tzOffset: tzOffset, NAMES: NAMES };
})(typeof globalThis !== 'undefined' ? globalThis : self);
