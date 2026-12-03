// Ausführen: node tests/parser.test.mjs
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { splitRecords, convertRecord } from "../js/parser.js";

const here = (p) => new URL(p, import.meta.url);
const text = readFileSync(here("../import-data-example.txt"), "utf8");
const expected = JSON.parse(readFileSync(here("./expected-example.json"), "utf8"));

const recs = splitRecords(text);
assert.equal(recs.length, 1, "genau ein Datensatz");
const { data, warnings } = convertRecord(recs[0].raw);

// Schlüsselreihenfolge und Werte müssen exakt dem Zielformat entsprechen
assert.deepEqual(Object.keys(data), Object.keys(expected), "Feldreihenfolge");
assert.deepEqual(data, expected);
assert.equal(JSON.stringify(data, null, 2), JSON.stringify(expected, null, 2));

// Erwartete Warnung: unausgeglichene Klammer in #11 ("36715%)")
assert.ok(warnings.some((w) => w.field === "#11" && /Klammern/.test(w.msg)));
assert.equal(warnings.filter((w) => w.level === "error").length, 0);

// Mehrere Datensätze / Randfälle
const multi = `##
#0 X1 . #011 weiblich
#1 PIT 7 % Muster, Maria (1800-1860)
#6 1800 ((oTübingen))
#7 1.1.1860
#10 1820 Karl, Sohn des Hans Muster
#21 Xy
##
#1 PIT 1 % Ohne, Jahre
##
`;
const r = splitRecords(multi);
assert.equal(r.length, 2);
const a = convertRecord(r[0].raw);
assert.equal(a.data["(6+7) Lebensdaten"].Geburtsort, "Tübingen");
assert.equal(a.data["(10) Ehepartner"][0].Vater, "Hans Muster");
const bad = convertRecord("#0 A\n#1 PIT 1 % X, Y (1900-1800)");
assert.ok(bad.warnings.some((w) => w.level === "error"), "Geburtsjahr nach Sterbejahr");
const noName = convertRecord("#0 A");
assert.ok(noName.warnings.some((w) => w.field === "#1" && w.level === "error"));
const gnd = convertRecord("#0 A\n#1 PIT 1 % Beispiel, Person\n#24 118501234; 118509876");
assert.deepEqual(gnd.data["(24) GND"], ["118501234", "118509876"]);

console.log("OK – alle Tests bestanden");
