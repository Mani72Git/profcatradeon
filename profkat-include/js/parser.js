// ProfKat-Konverter: Rohformat (#-Tags) -> Export-JSON
// Reines ES-Modul ohne Abhängigkeiten, läuft im Browser und in Node.
// Alle Verarbeitung findet lokal statt.

const KNOWN_TAGS = new Set([
  "0", "011", "012", "1", "1*", "1a", "1b", "1c", "2", "3", "4", "5", "6", "7", "7a",
  "8", "9", "10", "10a", "11", "12", "13", "14", "15", "15a", "18", "18a", "19", "20",
  "21", "23", "24",
]);
const isKnownTag = (t) => KNOWN_TAGS.has(t) || /^17[a-z]?$/.test(t);

/* ---------- Hilfsfunktionen ---------- */

export const stripStatusTags = (s) => s.replace(/\{[^}]*\}/g, " ").replace(/\s+/g, " ").trim();
export const cleanPlaces = (s) => s.replace(/\(\(o([^)]*)\)\)/g, "$1");

/** Teilt an `sep`, aber nicht innerhalb von Klammern. */
export function splitTop(s, sep = ";") {
  let depth = 0, cur = "";
  const out = [];
  for (const ch of s) {
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/**
 * Entfernt einen abschließenden Punkt. Mit keepAbbrev bleibt er nach einer
 * kurzen Abkürzung (theol., art., Theol., Prof.) stehen -- so wie im Beispiel.
 */
export function dropPeriod(s, keepAbbrev = false) {
  s = s.trim();
  if (!s.endsWith(".")) return s;
  if (keepAbbrev && /(^|[\s(])[A-Za-zÄÖÜäöüß]{1,5}\.$/.test(s)) return s;
  return s.slice(0, -1).trimEnd();
}

/* ---------- Datensätze zerlegen ---------- */

/** Zerlegt Dateiinhalt an `##`-Zeilen in Rohdatensätze. */
export function splitRecords(text) {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const recs = [];
  let cur = null;
  const flush = () => { if (cur && cur.lines.length) recs.push({ raw: cur.lines.join("\n"), startLine: cur.start }); cur = null; };
  lines.forEach((line, i) => {
    if (line.trim() === "##") { flush(); return; }
    if (!line.trim()) return;
    if (!cur) cur = { lines: [], start: i + 1 };
    cur.lines.push(line.replace(/\s+$/, ""));
  });
  flush();
  return recs;
}

/** Liest die #-Zeilen eines Datensatzes als geordnete Tag/Wert-Liste. */
export function parseTags(raw, W = () => {}) {
  const tags = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    const m = line.match(/^#(\d+[a-z]?\*?)(?:[ \t]+(.*))?$/);
    if (!m) {
      if (tags.length) {
        tags[tags.length - 1].value += " " + line.trim();
        W("info", "#" + tags[tags.length - 1].tag, "Fortsetzungszeile an vorheriges Feld angehängt");
      } else W("warn", "", "Zeile vor dem ersten Tag ignoriert: " + line.slice(0, 40));
      continue;
    }
    const [, tag, value = ""] = m;
    if (tag === "0") {
      // Zeile #0 enthält #011/#012 inline
      const parts = value.split(/\s+#(?=\d{3}[a-z]?\b)/);
      tags.push({ tag: "0", value: parts[0].trim() });
      for (const p of parts.slice(1)) {
        const pm = p.match(/^(\d+[a-z]?)\s*(.*)$/);
        if (pm) tags.push({ tag: pm[1], value: pm[2].trim() });
      }
    } else tags.push({ tag, value: value.trim() });
  }
  return tags;
}

/* ---------- Feldparser ---------- */

function parseName(v, field, W) {
  if (!v) return null;
  let pit = "", rest = v;
  const m = v.match(/^PIT\s*(\S*)\s*%\s*(.*)$/);
  if (m) { pit = m[1]; rest = m[2]; } else W("warn", field, "Kein „PIT n %“-Präfix gefunden");
  let birth = "", death = "";
  const ym = rest.match(/\s*\(([^()]*\d{3,4}[^()]*)\)\s*$/);
  if (ym) {
    rest = rest.slice(0, ym.index).trim();
    const inner = ym[1];
    if (inner.includes("-")) {
      const i = inner.indexOf("-");
      birth = inner.slice(0, i).trim();
      death = inner.slice(i + 1).trim();
    } else birth = inner.trim();
  }
  for (const [lbl, y] of [["Geburtsjahr", birth], ["Sterbejahr", death]])
    if (y && !/^\d{4}$/.test(y)) W("warn", field, `${lbl} „${y}“ ist keine vierstellige Jahreszahl`);
  let last = rest, first = "";
  const ci = rest.indexOf(",");
  if (ci >= 0) { last = rest.slice(0, ci).trim(); first = rest.slice(ci + 1).trim(); }
  else W("info", field, "Kein Komma im Namen: Vorname leer");
  return { PIT: pit, Nachname: last, Vorname: first, Geburtsjahr: birth, Sterbejahr: death };
}

function parseDatePlace(v, field, W) {
  if (!v) return { date: "", place: "" };
  const m = v.match(/^(.*?)\s*\(\(o(.*?)\)\)\s*(.*)$/);
  let date = v.trim(), place = "";
  if (m) { date = m[1].trim(); place = m[2].trim(); if (m[3]) W("info", field, "Text nach dem Ort ignoriert: " + m[3]); }
  if (date) {
    const dm = date.match(/(?:^|\D)(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
    if (dm) {
      const [d, mo] = [+dm[1], +dm[2]];
      if (d < 1 || d > 31 || mo < 1 || mo > 12) W("warn", field, `Unplausibles Datum „${date}“`);
    } else if (!/\d{4}/.test(date)) W("warn", field, `Datum „${date}“ ohne Jahreszahl`);
  }
  return { date, place };
}

function parseYears(v) {
  const m = v.match(/^\s*(\d{4})?\s*(?:[-–]\s*(\d{4})?)?\s*$/);
  return m ? { from: m[1] || "", to: m[2] || "", ok: true } : { from: v, to: "", ok: false };
}

function parseMarriages(v, field, W) {
  if (!v) return [];
  const parts = v.split(/(?:^|\s*;\s*)[a-z]\)\s*/).map((s) => s.trim()).filter(Boolean);
  return parts.map((p) => {
    let rest = p, year = "";
    const ym = rest.match(/^(?:um\s+|ca\.\s*)?(\d{4})\b[,:]?\s*(.*)$/);
    if (ym) { year = ym[1]; rest = ym[2]; } else W("warn", field, "Eheschließung ohne Jahr: " + p.slice(0, 40));
    const rel = rest.match(/^(.*?),\s*(?:Tochter|Sohn)\s+(?:des|der|von|vom)\s+(.*)$/);
    const out = { "Eheschließung": year };
    if (!rel) {
      out.Vorname = dropPeriod(rest, true);
      out.Vater = "";
      W("info", field, "Ehepartner nicht in Vorname/Vater zerlegbar: " + p.slice(0, 40));
      return out;
    }
    out.Vorname = rel[1].trim();
    const tail = rel[2];
    const idx = tail.search(/,\s*(Witwe|Witwer|verw\.|verwitwet|geschieden|gesch\.)/);
    out.Vater = dropPeriod(idx >= 0 ? tail.slice(0, idx) : tail, true).trim();
    if (idx >= 0) out.Bemerkung = dropPeriod(tail.slice(idx).replace(/^,\s*/, ""), true);
    return out;
  });
}

/** *ao/*nz-getrennte Nachweise -> Array von Einzelnachweisen. */
function parseStarred(v) {
  if (!v) return [];
  return v.split(/\*(?:ao|nz)\b\s*/).map((s) => dropPeriod(s.replace(/\s+/g, " "), false)).filter(Boolean);
}

const prose = (v) => dropPeriod(stripStatusTags(v), true);
const list = (v) => splitTop(v, ";").map((s) => dropPeriod(s, true));

/* ---------- Gesamtkonvertierung ---------- */

export function convertRecord(raw) {
  const warnings = [];
  const W = (level, field, msg) => warnings.push({ level, field, msg });
  const tags = parseTags(raw, W);
  const by = new Map();
  for (const t of tags) {
    if (!by.has(t.tag)) by.set(t.tag, []);
    by.get(t.tag).push(t.value);
  }

  // Strukturprüfungen
  for (const k of by.keys()) if (!isKnownTag(k)) W("info", "#" + k, "Unbekanntes Feld, wird nicht exportiert");
  for (const { tag, value } of tags) {
    // Aufzählungsmarker „a)“, „b)“ in #10 zählen nicht als Klammern
    const v = tag === "10" ? value.replace(/(^|;\s*)[a-z]\)/g, "$1") : value;
    const open = (v.match(/\(/g) || []).length, close = (v.match(/\)/g) || []).length;
    if (open !== close) W("warn", "#" + tag, `Klammern nicht ausgeglichen (${open}× „(“, ${close}× „)“)`);
    if (value.includes("�")) W("error", "#" + tag, "Ersatzzeichen � gefunden – Zeichenkodierung der Datei prüfen");
  }

  const one = (k) => {
    const v = by.get(k) || [];
    if (v.length > 1) W("warn", "#" + k, `Feld ${v.length}× vorhanden, Werte zusammengeführt`);
    return v.join(" ").trim();
  };
  const all = (k) => by.get(k) || [];

  if (!by.has("0")) W("warn", "#0", "Feld #0 (PK) fehlt");
  if (!one("1")) W("error", "#1", "Name (#1) fehlt");
  if (!one("21")) W("warn", "#21", "Bearbeiter (#21) fehlt");

  // Namen
  const nameMain = parseName(one("1"), "#1", W);
  const variants = all("1*").map((v) => parseName(v, "#1*", W)).filter(Boolean);

  // Fakultät: #2 und #3 paarweise
  const l2 = all("2").flatMap((v) => splitTop(v, ";")), l3 = all("3").flatMap((v) => splitTop(v, ";"));
  if (l2.length !== l3.length) W("warn", "#2/#3", `Anzahl Zeiträume (#2: ${l2.length}) und Fakultäten (#3: ${l3.length}) verschieden`);
  const faculties = [];
  for (let i = 0; i < Math.max(l2.length, l3.length); i++) {
    const y = parseYears(l2[i] || "");
    if (!y.ok) W("warn", "#2", `Zeitraum „${l2[i]}“ nicht lesbar`);
    faculties.push({ Anfangsjahr: y.from, Endjahr: y.to, "Fakultät": l3[i] || "" });
  }

  // Lebensdaten
  const b = parseDatePlace(one("6"), "#6", W), d = parseDatePlace(one("7"), "#7", W);

  // Archivalien
  const uat = [], other = [];
  for (const k of [...by.keys()].filter((k) => /^17[a-z]?$/.test(k)).sort())
    for (const item of parseStarred(one(k))) (/^UAT\b/.test(item) ? uat : other).push(item);

  const data = {
    "(0) PK": one("0").replace(/\s*\.\s*$/, "").trim(),
    "(011) Geschlecht": one("011"),
    "(012) Uni-Angehörigkeit": all("012").map((v) => v.replace(/^UNIANG:\s*/, "").trim()).filter(Boolean),
    "(1) Name": nameMain || { PIT: "", Nachname: "", Vorname: "", Geburtsjahr: "", Sterbejahr: "" },
    "(1*) Namensvarianten": variants,
    "(1a) Kurzcharakterisierung": prose(one("1a")),
    "(1b) Studium-in-Tübingen": prose(one("1b")),
    "(1c) Biogramme": prose(one("1c")),
    "(2+3) Fakultätszugehörigkeit": faculties,
    "(4) Lehrfach": all("4").flatMap((v) => splitTop(v, ";")).map((s) => dropPeriod(s, true)),
    "(5) Konfession": one("5"),
    "(6+7) Lebensdaten": {
      Geburtsdatum: b.date, Geburtsort: b.place, Sterbedatum: d.date, Sterbeort: d.place,
      "(7a) Begräbnisdaten": cleanPlaces(stripStatusTags(one("7a"))),
    },
    "(8+9) Eltern": { Vater: one("8"), Mutter: one("9") },
    "(10) Ehepartner": parseMarriages(one("10"), "#10", W),
    "(10a) Kinder": list(one("10a")),
    "(11) Bildungsgang": list(one("11")),
    "(12) Berufslaufbahn": list(one("12")),
    "(13) Akademische-Ämter": list(one("13")),
    "(14) Titel": list(one("14")),
    "(15) Mitgliedschaft Wissenschaft": list(one("15")),
    "(15a) Mitgliedschaft Studium": list(one("15a")),
    "(17) Archivalische-Quellen": { UAT: uat, Andere: other },
    "(18) Literatur": parseStarred(one("18")),
    "(18a) Online-Quellen": parseStarred(one("18a")),
    "(19) Bildnachweise": parseStarred(one("19")),
    "(20) Bemerkungen": parseStarred(one("20")),
    "(21) Bearbeiter": one("21"),
    "(23) BIB": one("23"),
    "(24) GND": splitTop(stripStatusTags(one("24")), ";").map((s) => dropPeriod(s, false)),
  };

  // Plausibilitätsprüfungen
  const n = data["(1) Name"];
  const yearOf = (s) => (s.match(/(\d{4})\s*$/) || [])[1] || "";
  if (n.Geburtsjahr && n.Sterbejahr && +n.Geburtsjahr > +n.Sterbejahr)
    W("error", "#1", "Geburtsjahr liegt nach dem Sterbejahr");
  const by6 = yearOf(b.date), by7 = yearOf(d.date);
  if (by6 && n.Geburtsjahr && by6 !== n.Geburtsjahr) W("warn", "#6", `Geburtsjahr ${by6} weicht vom Namen (#1: ${n.Geburtsjahr}) ab`);
  if (by7 && n.Sterbejahr && by7 !== n.Sterbejahr) W("warn", "#7", `Sterbejahr ${by7} weicht vom Namen (#1: ${n.Sterbejahr}) ab`);
  if (data["(011) Geschlecht"] && !/^(männlich|weiblich)$/.test(data["(011) Geschlecht"]))
    W("info", "#011", `Ungewöhnlicher Wert „${data["(011) Geschlecht"]}“`);

  return { data, warnings };
}
