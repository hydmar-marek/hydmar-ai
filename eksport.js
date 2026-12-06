// HYDMAR AI - eksport oferty dla klienta: plik PDF (wlasny generator, osadzona czcionka Liberation Sans z polskimi znakami)
// i plik Word .docx (biblioteka docx, MIT). Tylko ceny BRUTTO. Ladowane dopiero po kliknieciu (czcionki.js, docx.min.js).
// Dane wejsciowe: obiekt D przygotowany przez app.js (bez cen netto i kosztow).
{
"use strict";
const ZAL = {};
function zaladuj(plik) {
  if (ZAL[plik]) return ZAL[plik];
  return ZAL[plik] = new Promise((ok, zle) => { const s = document.createElement("script"); s.src = plik; s.onload = ok; s.onerror = () => { delete ZAL[plik]; zle(new Error("Nie udało się wczytać " + plik)); }; document.head.appendChild(s); });
}
function pobierzPlik(blob, nazwa) {
  const u = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = u; a.download = nazwa; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 30000);
}
const nazwaPliku = (D, rozsz) => ("Oferta " + D.numer + " " + D.klient).replace(/[\/\\:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 90) + "." + rozsz;

// ================================================================ PDF
function b64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
class Pdf {
  constructor(F) {
    this.F = { R: F.zwykla, B: F.gruba }; this.uzyte = { R: new Map(), B: new Map() };
    this.strony = []; this.W = 595.28; this.H = 841.89; this.nowaStrona();
  }
  nowaStrona() { this.s = []; this.strony.push(this.s); }
  glif(f, ch) { const m = this.F[f].mapa[ch.codePointAt(0)] || this.F[f].mapa[63]; this.uzyte[f].set(m[0], [m[1], ch.codePointAt(0)]); return m; }
  szer(t, size, f = "R") { let w = 0; for (const ch of String(t).replace(/[\u00a0\u202f]/g, " ")) w += (this.F[f].mapa[ch.codePointAt(0)] || this.F[f].mapa[63])[1]; return w * size / 1000; }
  tekst(x, y, t, size = 10, f = "R", kolor = [0.07, 0.07, 0.07], wyr = "l") {
    t = String(t ?? "").replace(/[\u00a0\u202f]/g, " "); if (!t) return;
    const w = this.szer(t, size, f); if (wyr === "r") x -= w; else if (wyr === "c") x -= w / 2;
    let hex = ""; for (const ch of t) hex += this.glif(f, ch)[0].toString(16).padStart(4, "0");
    this.s.push(`BT ${kolor.join(" ")} rg /F${f} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td <${hex}> Tj ET`);
  }
  prostokat(x, y, w, h, kolor) { this.s.push(`${kolor.join(" ")} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`); }
  linia(x1, y1, x2, y2, kolor = [0.8, 0.84, 0.87], gr = 0.6) { this.s.push(`${kolor.join(" ")} RG ${gr} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`); }
  zawin(t, size, maks, f = "R") {
    const slowa = String(t ?? "").split(/\s+/), wyn = []; let l = "";
    for (const s of slowa) { const p = l ? l + " " + s : s; if (this.szer(p, size, f) <= maks || !l) l = p; else { wyn.push(l); l = s; } }
    if (l) wyn.push(l); return wyn.length ? wyn : [""];
  }
  zbuduj() {
    const enc = new TextEncoder(), czesci = [], offs = []; let dl = 0;
    const dodaj = c => { const b = typeof c === "string" ? enc.encode(c) : c; czesci.push(b); dl += b.length; };
    const obiekty = []; const nowy = () => { obiekty.push(null); return obiekty.length; };
    const KAT = nowy(), STR = nowy(), fonty = {};
    for (const f of ["R", "B"]) fonty[f] = { t0: nowy(), cid: nowy(), desk: nowy(), plik: nowy(), uni: nowy() };
    const strony = this.strony.map(() => ({ str: nowy(), tresc: nowy() }));
    const tresc = {};
    tresc[KAT] = `<< /Type /Catalog /Pages ${STR} 0 R >>`;
    tresc[STR] = `<< /Type /Pages /Kids [${strony.map(s => s.str + " 0 R").join(" ")}] /Count ${strony.length} >>`;
    for (const f of ["R", "B"]) {
      const F = this.F[f], o = fonty[f], u = [...this.uzyte[f].entries()].sort((a, b) => a[0] - b[0]);
      const nazwa = "HYDMAR" + f + "+" + F.nazwa;
      tresc[o.t0] = `<< /Type /Font /Subtype /Type0 /BaseFont /${nazwa} /Encoding /Identity-H /DescendantFonts [${o.cid} 0 R] /ToUnicode ${o.uni} 0 R >>`;
      tresc[o.cid] = `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${nazwa} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${o.desk} 0 R /CIDToGIDMap /Identity /DW 500 /W [${u.map(([g, [w]]) => `${g} [${w}]`).join(" ")}] >>`;
      tresc[o.desk] = `<< /Type /FontDescriptor /FontName /${nazwa} /Flags 32 /FontBBox [${F.bbox.join(" ")}] /ItalicAngle 0 /Ascent ${F.ascent} /Descent ${F.descent} /CapHeight ${F.capHeight} /StemV ${f === "B" ? 120 : 80} /FontFile2 ${o.plik} 0 R >>`;
      const ttf = b64(F.plik); tresc[o.plik] = { slownik: `<< /Length ${ttf.length} /Length1 ${ttf.length} >>`, dane: ttf };
      const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange\n` +
        (u.length ? `${u.length} beginbfchar\n` + u.map(([g, [, c]]) => `<${g.toString(16).padStart(4, "0")}> <${c.toString(16).padStart(4, "0")}>`).join("\n") + "\nendbfchar\n" : "") + "endcmap CMapName currentdict /CMap defineresource pop end end";
      tresc[o.uni] = { slownik: `<< /Length ${enc.encode(cmap).length} >>`, dane: enc.encode(cmap) };
    }
    this.strony.forEach((s, i) => {
      const c = enc.encode(s.join("\n"));
      tresc[strony[i].str] = `<< /Type /Page /Parent ${STR} 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Resources << /Font << /FR ${fonty.R.t0} 0 R /FB ${fonty.B.t0} 0 R >> >> /Contents ${strony[i].tresc} 0 R >>`;
      tresc[strony[i].tresc] = { slownik: `<< /Length ${c.length} >>`, dane: c };
    });
    dodaj("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    for (let n = 1; n <= obiekty.length; n++) {
      offs[n] = dl; const t = tresc[n];
      if (typeof t === "string") dodaj(`${n} 0 obj\n${t}\nendobj\n`);
      else { dodaj(`${n} 0 obj\n${t.slownik}\nstream\n`); dodaj(t.dane); dodaj("\nendstream\nendobj\n"); }
    }
    const xref = dl;
    dodaj(`xref\n0 ${obiekty.length + 1}\n0000000000 65535 f \n` + offs.slice(1).map(o => String(o).padStart(10, "0") + " 00000 n \n").join("") +
          `trailer\n<< /Size ${obiekty.length + 1} /Root ${KAT} 0 R /Info << /Producer (HYDMAR AI) /Title (Oferta) >> >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(czesci, { type: "application/pdf" });
  }
}
const GRANAT = [0.043, 0.208, 0.314], MIEDZ = [0.761, 0.416, 0.196], SZARY = [0.34, 0.4, 0.45], CIEMNY = [0.07, 0.07, 0.07];
async function pdfOferty(D) {
  await zaladuj("czcionki.js");
  const p = new Pdf(window.HYDMAR_CZCIONKI), M = 48, P = p.W - M; let y = p.H - 56;
  const glowa = () => {
    p.tekst(M, y, "HYDMAR", 24, "B", GRANAT); p.tekst(M, y - 15, "Instalacje wodne, grzewcze i ogrzewanie podłogowe", 9, "R", SZARY);
    p.tekst(P, y, "Oferta " + D.numer, 12, "B", CIEMNY, "r"); p.tekst(P, y - 15, "z dnia " + D.data + " · ważna do " + D.wazna, 9, "R", SZARY, "r");
    y -= 26; p.prostokat(M, y, P - M, 2.2, GRANAT); y -= 18;
  };
  glowa();
  if (D.test) { p.prostokat(M, y - 5, P - M, 17, [0.99, 0.95, 0.91]); p.tekst(M + 8, y, D.test, 8.5, "B", MIEDZ); y -= 26; }
  p.tekst(M, y, "DLA", 8, "R", SZARY); p.tekst(M + 260, y, "OBIEKT", 8, "R", SZARY); y -= 13;
  p.tekst(M, y, D.klient, 11, "B"); p.tekst(M + 260, y, D.obiekt || "–", 11, "B"); y -= 13;
  p.tekst(M, y, D.klientAdres || "", 9.5); p.tekst(M + 260, y, D.obiektOpis || "", 9.5); y -= 30;
  for (const l of p.zawin(D.tytul, 16, P - M, "B")) { p.tekst(M, y, l, 16, "B", CIEMNY); y -= 20; }
  y -= 6;
  const K1 = P - 170, K2 = P;
  const naglowekTabeli = () => { p.tekst(M, y, "Zakres", 9, "B", SZARY); if (D.szczegolowa !== false) p.tekst(K1, y, "Ilość", 9, "B", SZARY, "r"); p.tekst(K2, y, "Wartość brutto", 9, "B", SZARY, "r"); y -= 7; p.linia(M, y, P, y, GRANAT, 0.8); y -= 15; };
  const miejsce = h => { if (y - h < 70) { p.tekst(P, 40, "ciąg dalszy na następnej stronie", 8, "R", SZARY, "r"); p.nowaStrona(); y = p.H - 56; glowa(); naglowekTabeli(); } };
  naglowekTabeli();
  for (const s of D.sekcje) {
    miejsce(40); p.prostokat(M, y - 5, P - M, 18, [0.93, 0.95, 0.965]); p.tekst(M + 6, y, s.nazwa, 10, "B", GRANAT); p.tekst(K2 - 6, y, s.suma, 10, "B", GRANAT, "r"); y -= 20;
    for (const w of s.pozycje) {
      const linie = p.zawin(w.nazwa, 9.5, K1 - M - 80, "R"); miejsce(linie.length * 12 + 8);
      linie.forEach((l, i) => p.tekst(M + 6, y - i * 12, l, 9.5));
      p.tekst(K1, y, w.ilosc, 9.5, "R", CIEMNY, "r"); p.tekst(K2 - 6, y, w.brutto, 9.5, "R", CIEMNY, "r");
      y -= linie.length * 12 + 4; p.linia(M, y + 2, P, y + 2); y -= 10;
    }
  }
  miejsce(60); y -= 4; p.linia(M, y + 12, P, y + 12, GRANAT, 1.4);
  p.tekst(M, y - 4, "Razem do zapłaty (brutto)", 12.5, "B", CIEMNY); p.tekst(K2 - 6, y - 4, D.razem, 13.5, "B", GRANAT, "r"); y -= 28;
  for (const l of p.zawin(D.vatInfo, 9, P - M)) { miejsce(14); p.tekst(M, y, l, 9, "R", SZARY); y -= 12; }
  if (D.warunki) { y -= 8; for (const l of p.zawin(D.warunki, 9.5, P - M)) { miejsce(14); p.tekst(M, y, l, 9.5); y -= 13; } }
  p.strony.forEach((s, i) => { const t = p.s; p.s = s; p.linia(M, 52, P, 52); p.tekst(M, 40, "Hydmar · oferta przygotowana w systemie HYDMAR AI", 8, "R", SZARY); p.tekst(P, 40, `strona ${i + 1} z ${p.strony.length}`, 8, "R", SZARY, "r"); p.s = t; });
  pobierzPlik(p.zbuduj(), nazwaPliku(D, "pdf"));
}

// ================================================================ WORD (.docx)
async function wordOferty(D) {
  await zaladuj("docx.min.js");
  const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, BorderStyle, ShadingType } = window.docx;
  const GR = "0B3550", SZ = "566573", MI = "A85520";
  const t = (text, o = {}) => new TextRun({ text: String(text ?? ""), font: "Arial", size: (o.size || 10) * 2, bold: !!o.bold, color: o.color });
  const akap = (runs, o = {}) => new Paragraph({ children: Array.isArray(runs) ? runs : [runs], alignment: o.align, spacing: { after: o.after ?? 80, before: o.before ?? 0 } });
  const brak = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const kom = (text, o = {}) => new TableCell({ children: [akap(t(text, o), { align: o.align, after: 40 })], width: { size: o.w, type: WidthType.PERCENTAGE },
    shading: o.tlo ? { type: ShadingType.CLEAR, fill: o.tlo, color: "auto" } : undefined,
    borders: { top: brak, left: brak, right: brak, bottom: { style: BorderStyle.SINGLE, size: o.gruba ? 12 : 4, color: o.gruba ? GR : "DDE3E8" } },
    margins: { top: 60, bottom: 60, left: 80, right: 80 } });
  const wiersz = (a, b, c, o = {}) => new TableRow({ children: [kom(a, { ...o, w: 62 }), kom(b, { ...o, w: 16, align: AlignmentType.RIGHT }), kom(c, { ...o, w: 22, align: AlignmentType.RIGHT })] });
  const wiersze = [wiersz("Zakres", D.szczegolowa === false ? "" : "Ilość", "Wartość brutto", { bold: true, color: SZ, size: 9, gruba: true })];
  for (const s of D.sekcje) {
    wiersze.push(new TableRow({ children: [kom(s.nazwa, { bold: true, color: GR, tlo: "EEF3F6", w: 62 }), kom("", { tlo: "EEF3F6", w: 16 }), kom(s.suma, { bold: true, color: GR, tlo: "EEF3F6", w: 22, align: AlignmentType.RIGHT })] }));
    for (const w of s.pozycje) wiersze.push(wiersz(w.nazwa, w.ilosc, w.brutto));
  }
  wiersze.push(wiersz("Razem do zapłaty (brutto)", "", D.razem, { bold: true, size: 12, gruba: true }));
  const dok = new Document({ creator: "HYDMAR AI", title: "Oferta " + D.numer, sections: [{ properties: { page: { margin: { top: 1000, bottom: 1000, left: 1000, right: 1000 } } }, children: [
    akap([t("HYDMAR", { size: 22, bold: true, color: GR })], { after: 0 }),
    akap(t("Instalacje wodne, grzewcze i ogrzewanie podłogowe", { size: 9, color: SZ }), { after: 200 }),
    akap([t("Oferta " + D.numer, { size: 12, bold: true }), t("    z dnia " + D.data + " · ważna do " + D.wazna, { size: 9, color: SZ })], { after: 160 }),
    ...(D.test ? [akap(t(D.test, { size: 8.5, bold: true, color: MI }), { after: 160 })] : []),
    akap([t("Dla: ", { color: SZ, size: 9 }), t(D.klient, { bold: true }), t(D.klientAdres ? ", " + D.klientAdres : "")]),
    akap([t("Obiekt: ", { color: SZ, size: 9 }), t(D.obiekt || "–", { bold: true }), t(D.obiektOpis ? ", " + D.obiektOpis : "")], { after: 240 }),
    akap(t(D.tytul, { size: 16, bold: true }), { after: 200 }),
    new Table({ rows: wiersze, width: { size: 100, type: WidthType.PERCENTAGE } }),
    akap(t(D.vatInfo, { size: 9, color: SZ }), { before: 200 }),
    ...(D.warunki ? [akap(t(D.warunki), { before: 120 })] : []),
    akap(t("Hydmar · oferta przygotowana w systemie HYDMAR AI", { size: 8, color: SZ }), { before: 400 })] }] });
  pobierzPlik(await Packer.toBlob(dok), nazwaPliku(D, "docx"));
}
window.HYDMAR_EKSPORT = { pdf: pdfOferty, word: wordOferty };
}
