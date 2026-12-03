// UI-Logik. Daten bleiben im Arbeitsspeicher; nichts wird gespeichert oder gesendet.
import { splitRecords, convertRecord } from "./parser.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

/** @type {{id:number,file:string,index:number,original:string,raw:string,data:object,warnings:object[],status:string}[]} */
let records = [];
let loadedFiles = []; // {name, buffer}
let selected = -1;
let nextId = 1;

/* ---------- Import ---------- */

function ingest(name, text) {
  splitRecords(text).forEach((r, i) => {
    const rec = { id: nextId++, file: name, index: i + 1, original: r.raw, raw: r.raw, status: "offen" };
    reconvert(rec);
    records.push(rec);
  });
}

function reconvert(rec) {
  const { data, warnings } = convertRecord(rec.raw);
  rec.data = data;
  rec.warnings = warnings;
}

async function addFiles(fileList) {
  const enc = $("encoding").value;
  const errors = [];
  let added = 0;
  for (const f of fileList) {
    try {
      if (!/\.(txt|dat)$/i.test(f.name)) throw new Error("Nur .txt- und .dat-Dateien werden unterstützt.");
      const buffer = await f.arrayBuffer();
      const text = new TextDecoder(enc).decode(buffer);
      if (!splitRecords(text).length) throw new Error("Keine Datensätze gefunden. Erwartet werden ##-getrennte ProfKat-Datensätze.");
      loadedFiles.push({ name: f.name, buffer });
      ingest(f.name, text);
      added++;
    } catch (error) {
      errors.push(`${f.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  refresh();
  $("importMessage").textContent = [
    added ? `${added} Datei(en) lokal eingelesen.` : "",
    errors.length ? `Nicht eingelesen: ${errors.join(" | ")}` : "",
  ].filter(Boolean).join(" ");
}

function reloadWithEncoding() {
  if (!loadedFiles.length) return;
  if (records.some((r) => r.raw !== r.original || r.status !== "offen") &&
      !confirm("Neu einlesen verwirft Änderungen und Statusmarkierungen. Fortfahren?")) return;
  records = []; selected = -1;
  const enc = $("encoding").value;
  for (const f of loadedFiles) ingest(f.name, new TextDecoder(enc).decode(f.buffer));
  refresh();
}

/* ---------- Anzeige ---------- */

const nameOf = (r) => {
  const n = r.data["(1) Name"];
  return [n.Nachname, n.Vorname].filter(Boolean).join(", ");
};
const yearsOf = (r) => {
  const n = r.data["(1) Name"];
  return n.Geburtsjahr || n.Sterbejahr ? `${n.Geburtsjahr}–${n.Sterbejahr}` : "";
};
const count = (r, level) => r.warnings.filter((w) => w.level === level).length;

function visibleRecords() {
  const q = $("search").value.trim().toLowerCase();
  const onlyWarn = $("onlyWarn").checked, st = $("statusFilter").value;
  return records.filter((r) => {
    if (onlyWarn && !r.warnings.some((w) => w.level !== "info")) return false;
    if (st && r.status !== st) return false;
    if (!q) return true;
    return (nameOf(r) + " " + r.data["(0) PK"] + " " + r.file + " " + r.raw).toLowerCase().includes(q);
  });
}

function refresh() {
  const has = records.length > 0;
  for (const id of ["overview", "export"]) $(id).hidden = !has;
  $("detail").hidden = !has || selected < 0;
  $("fileInfo").textContent = loadedFiles.length ? `${loadedFiles.length} Datei(en), ${records.length} Datensätze` : "";
  if (!has) {
    $("facultyReport").hidden = true;
    $("errorReport").hidden = true;
    $("listByFaculty").setAttribute("aria-expanded", "false");
    $("showErrors").setAttribute("aria-expanded", "false");
  }
  renderStats();
  renderFacultyReport();
  renderTable();
  if (selected >= 0) renderDetail();
}

function renderStats() {
  const box = $("stats");
  box.replaceChildren();
  const s = (label, n) => box.append(el("div", { className: "stat" }, el("b", { textContent: String(n) }), label));
  s("Personen", records.length);
  s("mit Fehlern", records.filter((r) => count(r, "error")).length);
  s("mit Warnungen", records.filter((r) => count(r, "warn")).length);
  s("geprüft", records.filter((r) => r.status === "geprüft").length);
  s("ausgeschlossen", records.filter((r) => r.status === "ausgeschlossen").length);

  const reportStats = $("reportStats");
  reportStats.replaceChildren();
  const totalErrors = records.reduce((sum, r) => sum + count(r, "error"), 0);
  const totalWarnings = records.reduce((sum, r) => sum + count(r, "warn"), 0);
  for (const [label, value] of [
    ["Personen / Datensätze", records.length],
    ["Datensätze mit Fehlern", records.filter((r) => count(r, "error")).length],
    ["Fehler insgesamt", totalErrors],
    ["Warnungen insgesamt", totalWarnings],
  ]) {
    reportStats.append(el("div", { className: "report-stat" },
      el("strong", { textContent: String(value) }), label));
  }

  const grouped = new Map();
  for (const r of records) for (const w of r.warnings) {
    if (w.level === "info") continue;
    const key = `${w.level}\u0000${w.field || "Allgemein"}\u0000${w.msg}`;
    const issue = grouped.get(key) || { level: w.level, field: w.field || "Allgemein", msg: w.msg, count: 0 };
    issue.count++;
    grouped.set(key, issue);
  }
  const priority = { error: 0, warn: 1 };
  const issues = [...grouped.values()].sort((a, b) =>
    priority[a.level] - priority[b.level] || b.count - a.count || a.field.localeCompare(b.field));
  const reportList = $("reportList");
  reportList.replaceChildren();
  if (!issues.length) {
    reportList.append(el("li", { textContent: "Keine Fehler oder Warnungen gefunden." }));
  } else {
    for (const issue of issues) {
      reportList.append(el("li", { className: issue.level },
        el("strong", { textContent: `${issue.level === "error" ? "Fehler" : "Warnung"} · ${issue.field}` }),
        ` (${issue.count}×): ${issue.msg}`));
    }
  }
}

function renderFacultyReport() {
  const groups = new Map();
  for (const r of records) {
    const affiliations = r.data["(2+3) Fakultätszugehörigkeit"] || [];
    const byFaculty = new Map();
    for (const affiliation of affiliations) {
      const faculty = String(affiliation.Fakultät || "").trim();
      if (!faculty) continue;
      const period = [affiliation.Anfangsjahr, affiliation.Endjahr].filter(Boolean).join("–");
      const periods = byFaculty.get(faculty) || [];
      if (period && !periods.includes(period)) periods.push(period);
      byFaculty.set(faculty, periods);
    }
    if (!byFaculty.size) byFaculty.set("Keine Fakultätsangabe", []);
    for (const [faculty, periods] of byFaculty) {
      const group = groups.get(faculty) || { faculty, people: [] };
      group.people.push({ record: r, periods });
      groups.set(faculty, group);
    }
  }

  const container = $("facultyGroups");
  container.replaceChildren();
  for (const group of [...groups.values()].sort((a, b) => a.faculty.localeCompare(b.faculty, "de"))) {
    const list = el("ul", { className: "faculty-people" });
    for (const person of group.people) {
      const r = person.record;
      const details = [person.periods.join(", "), yearsOf(r), r.file].filter(Boolean).join(" · ");
      list.append(el("li", {},
        el("strong", { textContent: nameOf(r) || "(ohne Namen)" }),
        details ? ` — ${details}` : ""));
    }
    container.append(el("section", { className: "faculty-group" },
      el("h4", { textContent: `${group.faculty} (${group.people.length})` }),
      list));
  }
}

function renderTable() {
  const tb = $("table").tBodies[0];
  tb.replaceChildren();
  for (const r of visibleRecords()) {
    const e = count(r, "error"), w = count(r, "warn");
    const tr = el("tr", { className: r.id === selected ? "sel" : "" },
      el("td", { textContent: String(r.index) }),
      el("td", { textContent: r.file }),
      el("td", { textContent: nameOf(r) || "(ohne Namen)" }),
      el("td", { textContent: yearsOf(r) }),
      el("td", { textContent: e ? String(e) : "", className: "err" }),
      el("td", { textContent: w ? String(w) : "", className: "warn" }),
      el("td", { textContent: r.status, className: "st-" + r.status }));
    tr.addEventListener("click", () => { selected = r.id; refresh(); $("detail").scrollIntoView({ behavior: "smooth" }); });
    tb.append(tr);
  }
}

const current = () => records.find((r) => r.id === selected);

function renderDetail() {
  const r = current();
  if (!r) { $("detail").hidden = true; return; }
  $("detail").hidden = false;
  $("detailTitle").textContent = `– ${r.file}, Datensatz ${r.index}`;
  if ($("raw").value !== r.raw) $("raw").value = r.raw;
  const data = r.data;
  const name = data["(1) Name"];
  const life = data["(6+7) Lebensdaten"];
  const gender = data["(011) Geschlecht"];
  const portrait = $("portrait");
  portrait.className = `portrait ${gender === "männlich" ? "male" : gender === "weiblich" ? "female" : "unknown"}`;
  portrait.setAttribute("aria-label", `Dummyfoto${gender ? `, ${gender}` : ", Geschlecht unbekannt"}`);
  $("personName").textContent = nameOf(r) || "(ohne Namen)";
  $("personMeta").textContent = [
    [life.Geburtsdatum, life.Geburtsort].filter(Boolean).join(" "),
    [life.Sterbedatum, life.Sterbeort].filter(Boolean).join(" "),
  ].filter(Boolean).join(" – ") || "Keine Lebensdaten angegeben";
  const fields = [
    ["Geschlecht", gender],
    ["Geburtsdatum", [life.Geburtsdatum, life.Geburtsort].filter(Boolean).join(" · ")],
    ["Sterbedatum", [life.Sterbedatum, life.Sterbeort].filter(Boolean).join(" · ")],
    ["Fakultät", (data["(2+3) Fakultätszugehörigkeit"] || []).map((f) => f.Fakultät).filter(Boolean).join("; ")],
    ["Lehrfach", (data["(4) Lehrfach"] || []).join("; ")],
    ["Kurzcharakterisierung", data["(1a) Kurzcharakterisierung"]],
    ["Uni-Angehörigkeit", (data["(012) Uni-Angehörigkeit"] || []).join("; ")],
  ];
  $("recordForm").replaceChildren(...fields.map(([label, value]) =>
    el("div", { className: "record-field" },
      el("span", { className: "record-label", textContent: label }),
      el("span", { className: "record-value", textContent: value || "—" }))));
  if (!$("jsonColumn").hidden) $("json").textContent = JSON.stringify(data, null, 2);
  const ul = $("warnings");
  ul.replaceChildren();
  if (!r.warnings.length) ul.append(el("li", { textContent: "Keine Hinweise." }));
  for (const w of r.warnings)
    ul.append(el("li", { className: w.level }, el("code", { textContent: w.field || "–" }), ` ${w.msg}`));
}

/* ---------- Bearbeiten ---------- */

function move(delta) {
  const list = visibleRecords();
  const i = list.findIndex((r) => r.id === selected);
  const target = list[i + delta];
  if (target) { selected = target.id; refresh(); }
}
function setStatus(st) {
  const r = current();
  if (r) { r.status = st; refresh(); }
}

let timer;
$("raw").addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const r = current();
    if (!r) return;
    r.raw = $("raw").value;
    reconvert(r);
    renderStats(); renderTable(); renderDetail();
  }, 250);
});

/* ---------- Export ---------- */

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el("a", { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function doExport() {
  const scope = $("exportScope").value;
  const sel = visibleRecords().filter((r) =>
    scope === "all" || (scope === "checked" ? r.status === "geprüft" : r.status !== "ausgeschlossen"));
  if (!sel.length) { $("exportInfo").textContent = "Keine Datensätze für diesen Umfang."; return; }
  const withErr = sel.filter((r) => count(r, "error")).length;
  if (withErr && !confirm(`${withErr} Datensatz/Datensätze enthalten Fehler. Trotzdem exportieren?`)) return;
  const stamp = new Date().toISOString().slice(0, 10);
  if ($("exportFormat").value === "jsonl")
    download(`ProfKat-Aufbereitung-${stamp}.jsonl`, sel.map((r) => JSON.stringify(r.data)).join("\n") + "\n", "application/x-ndjson");
  else
    download(`ProfKat-Aufbereitung-${stamp}.json`, JSON.stringify(sel.map((r) => r.data), null, 2) + "\n", "application/json");
  $("exportInfo").textContent = `${sel.length} gefilterte Datensätze exportiert.`;
}

/* ---------- Events ---------- */

$("fileInput").addEventListener("change", (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  addFiles(files);
});
$("browseFiles").addEventListener("click", () => $("fileInput").click());
const dz = $("dropzone");
dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("over"); });
dz.addEventListener("dragleave", () => dz.classList.remove("over"));
dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("over"); addFiles(e.dataTransfer.files); });
$("encoding").addEventListener("change", reloadWithEncoding);
$("loadExample").addEventListener("click", async () => {
  try {
    const res = await fetch("import-data-example.txt");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buffer = await res.arrayBuffer();
    loadedFiles.push({ name: "import-data-example.txt", buffer });
    ingest("import-data-example.txt", new TextDecoder("utf-8").decode(buffer));
    refresh();
    $("importMessage").textContent = "Beispieldatensatz lokal eingelesen.";
  } catch (error) {
    $("fileInfo").textContent = `Beispiel konnte nicht geladen werden: ${error instanceof Error ? error.message : String(error)}`;
  }
});
$("clearAll").addEventListener("click", () => {
  if (records.length && !confirm("Alle geladenen Daten verwerfen?")) return;
  records = []; loadedFiles = []; selected = -1; $("raw").value = ""; refresh();
  $("importMessage").textContent = "";
});
$("listByFaculty").addEventListener("click", () => {
  const report = $("facultyReport");
  report.hidden = !report.hidden;
  $("listByFaculty").setAttribute("aria-expanded", String(!report.hidden));
  if (!report.hidden) report.scrollIntoView({ behavior: "smooth", block: "nearest" });
});
$("showErrors").addEventListener("click", () => {
  const report = $("errorReport");
  report.hidden = !report.hidden;
  $("showErrors").setAttribute("aria-expanded", String(!report.hidden));
  if (!report.hidden) report.scrollIntoView({ behavior: "smooth", block: "nearest" });
});
for (const id of ["search", "onlyWarn"]) $(id).addEventListener("input", renderTable);
$("statusFilter").addEventListener("change", renderTable);
$("toggleJson").addEventListener("click", () => {
  const column = $("jsonColumn");
  column.hidden = !column.hidden;
  $("detailColumns").classList.toggle("json-hidden", column.hidden);
  $("toggleJson").setAttribute("aria-expanded", String(!column.hidden));
  $("toggleJson").textContent = column.hidden ? "JSON anzeigen" : "JSON ausblenden";
  if (!column.hidden) {
    const r = current();
    if (r) $("json").textContent = JSON.stringify(r.data, null, 2);
  }
});
$("prev").addEventListener("click", () => move(-1));
$("next").addEventListener("click", () => move(1));
$("markOk").addEventListener("click", () => setStatus("geprüft"));
$("markExclude").addEventListener("click", () => setStatus("ausgeschlossen"));
$("markOpen").addEventListener("click", () => setStatus("offen"));
$("resetRaw").addEventListener("click", () => {
  const r = current();
  if (r) { r.raw = r.original; reconvert(r); $("raw").value = r.raw; refresh(); }
});
$("doExport").addEventListener("click", doExport);
