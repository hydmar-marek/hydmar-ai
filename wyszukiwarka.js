// HYDMAR - "madra" wyszukiwarka cennika: rozumie zapisy branzowe (zawor 4-drogowy = zawor 4D, 1" = 1 cal,
// PEX-AL = PEX, CWU = C.W.U.), synonimy (piec = kociol, bojler = zasobnik, naczynie wzbiorcze = przeponowe),
// poczatki slow (zaw = zawor), drobne literowki i brak polskich znakow. Ten sam kod jest w serwerze MCP (bot wycen).
(function (glob) {
  const GRUPY = [   // [rdzen, poczatki slow, ktore znacza to samo]
    ["zawor", ["zawor", "zaw"]], ["kociol", ["kociol", "kotl", "piec", "piecy"]], ["zasobnik", ["zasobn", "bojler", "boiler"]],
    ["bufor", ["bufor"]], ["naczynie", ["naczyn", "expans", "ekspans"]], ["przepon", ["przepon", "wzbior"]],
    ["trojnik", ["trojnik", "trojn"]], ["zlaczka", ["zlaczk", "zlacz"]], ["kolano", ["kolan"]], ["podlog", ["podlog"]],
    ["grzejnik", ["grzejn", "kaloryf"]], ["rura", ["rur"]], ["pompa", ["pomp"]], ["sterownik", ["sterown", "regulator"]],
    ["silownik", ["silown", "napedzawor"]], ["rozdzielacz", ["rozdziel"]], ["separator", ["separat", "osadnik"]],
    ["izolacja", ["izolac", "otulin"]], ["kanaliz", ["kanaliz", "kan"]], ["mieszaj", ["mieszaj"]], ["pellet", ["pellet", "pelet", "pelle"]], ["ekogroszek", ["ekogroszek", "eko-groszek", "groszek"]],
  ];
  const bezOgonkow = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l");
  function tekst(s) {
    return " " + bezOgonkow(s).replace(/[”“″„]/g, '"').replace(/''/g, '"')
      .replace(/\b(4|cztero)\s*-?\s*(drogow\w*|dr\b\.?|d\b)/g, " 4d ")
      .replace(/\b(3|trzy|troj)\s*-?\s*(drogow\w*|dr\b\.?|d\b)/g, " 3d ")
      .replace(/(\d+(?:[.,]\d+)?(?:\/\d+)?)\s*(?:"|cal\w*)/g, "$1cal ")
      .replace(/(?:\bfi|ø)\s*(\d+)/g, " $1 ").replace(/(\d+)\s*mm\b/g, "$1 ")
      .replace(/(\d+(?:[.,]\d+)?)\s*(l|kw|w|bar|m|szt)\b/g, "$1 $2")
      .replace(/\bpe\s*-?\s*x(\s*-?\s*al)?\b/g, " pex ").replace(/\bpe\s*-?\s*rt\b/g, " pert ")
      .replace(/\bc\.?\s?w\.?\s?u\b\.?/g, " cwu ").replace(/\bc\.\s?o\b\.?/g, " co ") + " ";
  }
  function rdzen(t) { for (const [r, alt] of GRUPY) if (alt.some(a => t.startsWith(a))) return r; return t; }
  function tokeny(s) {
    const w = [];
    for (const t of tekst(s).split(/[^a-z0-9\/.x]+/).map(x => x.replace(/^[.\/]+|[.\/]+$/g, "")).filter(Boolean)) {
      w.push(rdzen(t));
      const m = t.match(/^(\d+)x(\d+(?:[.,]\d+)?)$/); if (m) w.push(m[1]);     // 16x2 -> takze 16
    }
    return w;
  }
  function lev1(a, b) {   // odleglosc edycyjna <= 1 (jedna literowka)
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, roz = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++roz > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return roz + (a.length - i) + (b.length - j) <= 1;
  }
  function pasuje(q, ts) {
    const liczba = /^\d/.test(q);
    for (const t of ts) {
      if (t === q) return 1;
      if (liczba) { if (t === q + "cal" || t.startsWith(q + "x") || t.startsWith(q + "/")) return 1; continue; }
      if (q.length >= 2 && t.startsWith(q)) return 1;
      if (q.length >= 5 && (lev1(q, t) || lev1(q, t.slice(0, q.length)))) return 0.9;
    }
    return 0;
  }
  // wynik 0..1: jaka czesc slow z zapytania pasuje do tekstu produktu
  function ocena(zapytanie, tekstProduktu, tokZapytania) {
    const q = tokZapytania || tokeny(zapytanie); if (!q.length) return { s: 1, brak: 0 };
    const ts = tokeny(tekstProduktu); let s = 0, brak = 0;
    for (const t of q) { const p = pasuje(t, ts); s += p; if (!p) brak++; }
    return { s: s / q.length, brak };
  }
  const wynik = (z, t, q) => ocena(z, t, q).s;
  // lista -> { trafione, podobne } posortowane od najlepszych
  function filtruj(lista, zapytanie, tekstFn) {
    const q = tokeny(zapytanie);
    if (!q.length) return { trafione: lista, podobne: [] };
    const oc = lista.map(x => ({ x, ...ocena("", tekstFn(x), q) })).filter(o => o.s > 0)
      .sort((a, b) => b.s - a.s || String(tekstFn(a.x)).length - String(tekstFn(b.x)).length);
    const trafione = oc.filter(o => o.brak === 0).map(o => o.x);
    return { trafione, podobne: trafione.length ? [] : oc.filter(o => o.s >= (q.length > 2 ? 0.6 : 0.5)).map(o => o.x) };
  }
  glob.HSzukaj = { tokeny, wynik, filtruj, bezOgonkow };
})(typeof window !== "undefined" ? window : globalThis);
