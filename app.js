// HYDMAR AI - panel (wersja TEST). Laczy sie WYLACZNIE z API Supabase projektu z konfiguracja.js
// kluczem publicznym (publishable/anon). Uprawnienia egzekwuje baza (RLS + czy_marek() wymagajace aal2):
// panel tylko wyswietla odpowiedni stan. Brak bibliotek zewnetrznych, brak service_role.
{
"use strict";
const CFG = window.HYDMAR_KONFIG || {};
const URL_API = String(CFG.supabaseUrl || "").replace(/\/+$/, "");
const KLUCZ = String(CFG.kluczPubliczny || "");
const PRODUKCJA = CFG.srodowisko === "PRODUKCJA";
const BAZA = PRODUKCJA ? "baza HYDMAR" : "baza HYDMAR TEST";
const UWAGA_DANE = PRODUKCJA ? "" : "Baza HYDMAR TEST – dane fikcyjne. ";
const SESJA = "hydmar_panel_sesja_v1";       // sessionStorage: wylogowanie po zamknieciu karty / przegladarki
const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

function bladKonfiguracji() {
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(URL_API) && !CFG.lokalnyTest) return "Nieprawidłowy adres Supabase w konfiguracji.";
  if (KLUCZ.startsWith("sb_secret_")) return "W konfiguracji jest klucz SECRET. Panel odmawia działania.";
  if (KLUCZ.startsWith("eyJ")) { const c = jwt(KLUCZ); if (!c || c.role !== "anon") return "Klucz w konfiguracji nie jest kluczem publicznym (anon)."; }
  else if (!KLUCZ.startsWith("sb_publishable_")) return "Brak publicznego klucza Supabase w konfiguracji.";
  return "";
}
function jwt(t) { try { const p = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(decodeURIComponent(escape(atob(p + "===".slice((p.length + 3) % 4))))); } catch (e) { return null; } }

// ---------------------------------------------------------------- sesja i API
let S = czytajSesje();
function czytajSesje() { try { return JSON.parse(sessionStorage.getItem(SESJA)) || null; } catch (e) { return null; } }
function zapiszSesje(s) { S = s; try { s ? sessionStorage.setItem(SESJA, JSON.stringify(s)) : sessionStorage.removeItem(SESJA); } catch (e) {} }
function zTokenu(j) { return { access: j.access_token, refresh: j.refresh_token, exp: Math.floor(Date.now() / 1000) + (j.expires_in || 3600) }; }
const claims = () => (S && jwt(S.access)) || {};
const rola = () => (claims().app_metadata || {}).hydmar_rola || "";
const aal2 = () => claims().aal === "aal2";

// Supabase zwraca najwyzej 1000 wierszy na zapytanie. Gdy przyjdzie pelna porcja, pobieramy wszystko
// stronami (limit/offset) w stalej kolejnosci - inaczej cennik, ceny i pozycje faktur bylyby uciete.
const PORCJA = 1000;
async function zapytanie(sciezka, o = {}) {
  const j = await zapytanieRaz(sciezka, o);
  if ((o.metoda || "GET") !== "GET" || !Array.isArray(j) || j.length < PORCJA || /[?&](limit|offset)=/.test(sciezka)) return j;
  let baza = sciezka + (sciezka.includes("?") ? "&" : "?");
  if (!/[?&]order=/.test(sciezka)) {
    const sel = decodeURIComponent((sciezka.match(/[?&]select=([^&]*)/) || [])[1] || "*"), pierwsza = sel === "*" ? "id" : sel.split(",")[0].trim();
    baza += "order=" + pierwsza + (pierwsza !== "id" && !/\/rest\/v1\/v_/.test(sciezka) ? ",id" : "") + "&";
  }
  const wszystko = [];
  for (let od = 0; od < 200 * PORCJA; od += PORCJA) {
    const s = await zapytanieRaz(baza + `limit=${PORCJA}&offset=${od}`, o) || [];
    wszystko.push(...s); if (s.length < PORCJA) break;
  }
  return wszystko;
}
async function zapytanieRaz(sciezka, { metoda = "GET", body, auth = true, naglowki = {} } = {}) {
  if (auth && S && S.exp - Date.now() / 1000 < 60) await odswiez();
  const h = { apikey: KLUCZ, "Content-Type": "application/json", ...naglowki };
  if (auth && S) h.Authorization = "Bearer " + S.access;
  let o;
  try { o = await fetch(URL_API + sciezka, { method: metoda, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch (e) { throw new Error("Brak połączenia z bazą. Sprawdź internet i spróbuj ponownie."); }
  const tekst = await o.text(); let j = null; try { j = tekst ? JSON.parse(tekst) : null; } catch (e) {}
  if (o.status === 401 && auth && S) { zapiszSesje(null); start(); throw new Error("Sesja wygasła. Zaloguj się ponownie."); }
  if (!o.ok) { const e = new Error(komunikat(o.status, j)); e.status = o.status; throw e; }
  return j;
}
function komunikat(kod, j) {
  const m = (j && (j.msg || j.message || j.error_description || j.error)) || "";
  if (/invalid login credentials/i.test(m)) return "Nieprawidłowy e-mail lub hasło.";
  if (/invalid totp|invalid code|mfa/i.test(m)) return "Nieprawidłowy kod z aplikacji. Spróbuj ponownie.";
  if (kod === 403 || /row-level security|permission denied/i.test(m)) return "Baza odmówiła zapisu (brak uprawnień). Do zapisu potrzebny jest kod MFA.";
  if (kod === 429) return "Zbyt wiele prób. Odczekaj chwilę.";
  return "Błąd bazy (" + kod + "). Spróbuj ponownie.";
}
async function odswiez() {
  try { const j = await zapytanie("/auth/v1/token?grant_type=refresh_token", { metoda: "POST", body: { refresh_token: S.refresh }, auth: false }); zapiszSesje(zTokenu(j)); }
  catch (e) { zapiszSesje(null); }
}

// ---------------------------------------------------------------- logowanie i MFA
function ekranLogowania(blad = "") {
  $("#ekran").innerHTML = `<div class="wejscie"><form class="card fl" id="f-log" novalidate>
   <div class="logo"><svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true"><rect width="34" height="34" rx="9" fill="#c26a32"/><path d="M17 6c4.5 6 7.5 10 7.5 13.5a7.5 7.5 0 0 1-15 0C9.5 16 12.5 12 17 6z" fill="#fff"/></svg><div><b>HYDMAR AI</b><small>${PRODUKCJA ? "panel firmy" : "wersja TEST · dane fikcyjne"}</small></div></div>
   <h1>Zaloguj się</h1><p class="info">${PRODUKCJA ? "Konto Marka." : "Konto testowe Marka."} Do dodawania i edycji potrzebny będzie kod z aplikacji uwierzytelniającej.</p>
   <label>E-mail<input id="l-email" type="email" autocomplete="username" required></label>
   <label>Hasło<input id="l-haslo" type="password" autocomplete="current-password" required></label>
   <p class="err" id="l-blad" ${blad ? "" : "hidden"}>${esc(blad)}</p>
   <button class="btn p" id="l-ok">Zaloguj</button></form></div>`;
  $("#l-email").focus();
  $("#f-log").onsubmit = async e => {
    e.preventDefault(); const b = $("#l-ok"); b.disabled = true; b.textContent = "Logowanie…";
    try {
      const j = await zapytanie("/auth/v1/token?grant_type=password", { metoda: "POST", body: { email: $("#l-email").value.trim(), password: $("#l-haslo").value }, auth: false });
      zapiszSesje(zTokenu(j)); $("#l-haslo").value = ""; await poZalogowaniu();
    } catch (er) { ekranLogowania(er.message); }
  };
}
async function poZalogowaniu() {
  if (rola() !== "marek") { const r = rola(); zapiszSesje(null); return ekranLogowania(r === "mcp" ? "Konto techniczne MCP nie loguje się do panelu." : "To konto nie ma dostępu do panelu HYDMAR."); }
  if (!aal2()) return ekranMfa();
  uruchomPanel();
}
async function czynnikTotp() {
  const u = await zapytanie("/auth/v1/user");
  return (u.factors || []).find(f => f.factor_type === "totp" && f.status === "verified");
}
async function ekranMfa(blad = "") {
  let f = null; try { f = await czynnikTotp(); } catch (e) {}
  const nazwaApl = PRODUKCJA ? "HYDMAR" : "HYDMAR TEST";
  $("#ekran").innerHTML = `<div class="wejscie"><form class="card fl" id="f-mfa" novalidate>
   <h1>Kod z aplikacji</h1><p class="info">${f ? `Wpisz 6-cyfrowy kod z aplikacji uwierzytelniającej (${nazwaApl}). Bez kodu panel działa tylko do podglądu.` : "To konto nie ma jeszcze kodu z aplikacji (MFA). Bez niego panel działa tylko do podglądu. Włączenie zajmie minutę."}</p>
   ${f ? `<label>Kod<input id="m-kod" class="kod" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*"></label>` : ""}
   <p class="err" id="m-blad" ${blad ? "" : "hidden"}>${esc(blad)}</p>
   ${f ? `<button class="btn p" id="m-ok">Potwierdź</button>` : `<button class="btn p" type="button" id="m-wlacz">Włącz MFA</button>`}<button class="btn" type="button" id="m-pomin">Tylko podgląd</button></form></div>`;
  $("#m-pomin").onclick = uruchomPanel;
  if (!f) { $("#m-wlacz").onclick = () => konfiguracjaMfa(); return; }
  $("#m-kod").focus();
  $("#f-mfa").onsubmit = async e => {
    e.preventDefault(); const kod = $("#m-kod").value.replace(/\D/g, "");
    if (kod.length !== 6) return ekranMfa("Kod ma 6 cyfr.");
    try {
      const c = await zapytanie(`/auth/v1/factors/${encodeURIComponent(f.id)}/challenge`, { metoda: "POST", body: {} });
      const j = await zapytanie(`/auth/v1/factors/${encodeURIComponent(f.id)}/verify`, { metoda: "POST", body: { challenge_id: c.id, code: kod } });
      zapiszSesje(zTokenu(j)); uruchomPanel();
    } catch (er) { ekranMfa(er.message); }
  };
}
// Wlaczenie MFA w panelu: Supabase tworzy czynnik TOTP i zwraca kod QR + sekret. Sekret widac tylko na tym ekranie
// (nie jest nigdzie zapisywany przez panel). Czynnik staje sie aktywny dopiero po wpisaniu poprawnego kodu.
async function konfiguracjaMfa() {
  const nazwaApl = PRODUKCJA ? "HYDMAR" : "HYDMAR TEST";
  let n;
  try {
    const u = await zapytanie("/auth/v1/user");
    for (const x of (u.factors || []).filter(x => x.factor_type === "totp" && x.status !== "verified"))
      await zapytanie(`/auth/v1/factors/${encodeURIComponent(x.id)}`, { metoda: "DELETE" });
    n = await zapytanie("/auth/v1/factors", { metoda: "POST", body: { factor_type: "totp", friendly_name: nazwaApl + " " + new Date().toISOString().slice(0, 16), issuer: nazwaApl } });
  } catch (er) { return ekranMfa("Nie udało się rozpocząć włączania MFA: " + er.message); }
  const t = n.totp || {}, sekret = String(t.secret || "").replace(/(.{4})/g, "$1 ").trim();
  const qr = /^data:image\/svg\+xml/.test(t.qr_code || "") ? t.qr_code : "";
  $("#ekran").innerHTML = `<div class="wejscie"><form class="card fl" id="f-wl" novalidate>
   <h1>Włącz MFA</h1>
   <p class="info">1. W aplikacji uwierzytelniającej (Google Authenticator, Microsoft Authenticator, menedżer haseł) dodaj konto, skanując kod QR. Na telefonie bez drugiego urządzenia: przepisz klucz ręcznie.</p>
   ${qr ? `<img class="qr" src="${esc(qr)}" alt="Kod QR do aplikacji uwierzytelniającej" width="200" height="200">` : ""}
   <label>Klucz do wpisania ręcznie (nazwa konta: ${esc(nazwaApl)})<input class="kod-sekret" value="${esc(sekret)}" readonly></label>
   <p class="info">Zapisz ten klucz w menedżerze haseł – po zamknięciu ekranu nie będzie go już widać.</p>
   <label>2. Wpisz 6-cyfrowy kod z aplikacji<input id="w-kod" class="kod" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*"></label>
   <p class="err" id="w-blad" hidden></p>
   <button class="btn p" id="w-ok">Włącz i zaloguj</button><button class="btn" type="button" id="w-anuluj">Anuluj</button></form></div>`;
  $("#w-anuluj").onclick = () => ekranMfa();
  $("#w-kod").focus();
  $("#f-wl").onsubmit = async e => {
    e.preventDefault(); const kod = $("#w-kod").value.replace(/\D/g, ""), b = $("#w-blad");
    if (kod.length !== 6) { b.textContent = "Kod ma 6 cyfr."; b.hidden = false; return; }
    try {
      const c = await zapytanie(`/auth/v1/factors/${encodeURIComponent(n.id)}/challenge`, { metoda: "POST", body: {} });
      const j = await zapytanie(`/auth/v1/factors/${encodeURIComponent(n.id)}/verify`, { metoda: "POST", body: { challenge_id: c.id, code: kod } });
      zapiszSesje(zTokenu(j)); uruchomPanel(); pokaz("MFA włączone. Od teraz logujesz się hasłem i kodem z aplikacji.");
    } catch (er) { b.textContent = er.message + " Sprawdź, czy czas w telefonie jest ustawiony automatycznie."; b.hidden = false; }
  };
}
async function wyloguj() {
  try { await zapytanie("/auth/v1/logout", { metoda: "POST" }); } catch (e) {}
  zapiszSesje(null); K = []; ekranLogowania();
}

// ---------------------------------------------------------------- dane
let K = [], widok = "pulpit", filtr = "wszyscy", szukaj = "", cofnij = null, ostatnie = 0;
const POLA = "id,typ,imie_nazwisko,firma,nip,telefon,email,adres,zrodlo,zgoda_rodo,notatki,aktywny,created_at,updated_at";
async function pobierzKlientow() {
  K = await zapytanie(`/rest/v1/klienci?select=${POLA}&aktywny=eq.true&order=created_at.desc`) || [];
  ostatnie = Date.now();
}
const nazwa = k => k.typ === "firma" ? (k.firma || "") : (k.imie_nazwisko || "");
const inicjaly = k => nazwa(k).split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0]).join("").toUpperCase() || "?";
const data = s => new Date(s).toLocaleDateString("pl-PL", { day: "numeric", month: "short", year: "numeric" });

// ---------------------------------------------------------------- widoki
const IKONY = {
  pulpit: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  klienci: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.9.7 3.1 2.4 3.5 5.2"/>',
  oferty: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  kalendarz: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  realizacje: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M21 17l-5-5-8 7"/>',
  cennik: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/>',
  zakupy: '<path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 8H6.2"/><circle cx="9.5" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/>'};
const MENU = [["pulpit", "Pulpit"], ["klienci", "Klienci"], ["oferty", "Oferty"], ["kalendarz", "Kalendarz"], ["realizacje", "Realizacje"], ["cennik", "Cennik"], ["zakupy", "Zakupy"]];
function uruchomPanel() {
  const em = esc(claims().email || "");
  $("#ekran").innerHTML = `<div class="app"><nav class="side" aria-label="Menu główne">
   <div class="logo"><svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true"><rect width="34" height="34" rx="9" fill="#c26a32"/><path d="M17 6c4.5 6 7.5 10 7.5 13.5a7.5 7.5 0 0 1-15 0C9.5 16 12.5 12 17 6z" fill="#fff"/></svg><div><b>HYDMAR AI</b><small>panel firmy</small></div></div>
   <div class="nav" id="nav">${MENU.map(([v, t, w]) => `<a href="#${v}" data-v="${v}" class="${w ? "off" : ""}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${IKONY[v]}</svg>${t}${w ? "<em>wkrótce</em>" : ""}</a>`).join("")}</div>
   <div class="env">${PRODUKCJA ? "<b>HYDMAR</b> baza firmowa" : "<b>TEST</b> baza HYDMAR TEST"}<div class="konto"><span>${em}</span><button id="wyloguj">Wyloguj</button></div></div></nav>
   <div><header class="top"><b>HYDMAR AI</b><button id="wyloguj2">Wyloguj</button></header><main id="main"><div class="ladowanie">Pobieranie klientów…</div></main></div></div>`;
  $("#wyloguj").onclick = wyloguj; $("#wyloguj2").onclick = wyloguj;
  trasa(true);
}
function pasekMfa() {
  return aal2() ? "" : `<div class="pasek"><span><b>Tryb podglądu.</b> Dodawanie i edycja wymagają kodu MFA – baza odrzuci zapis bez niego.</span><button class="btn" data-mfa>Podaj kod</button></div>`;
}
const przyciskDodaj = () => `<button class="btn p" data-dodaj ${aal2() ? "" : "disabled title=\"Wymaga kodu MFA\""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg>Dodaj klienta</button>`;
const wiersz = (k, z) => `<${z ? "button" : "li"} class="${z ? "row" : ""}" ${z ? `data-id="${esc(k.id)}"` : ""}><span class="av ${k.typ === "firma" ? "f" : ""}">${esc(inicjaly(k))}</span><span class="who"><b>${esc(nazwa(k))}</b><small>${esc(k.telefon || "bez telefonu")}${k.adres ? " · " + esc(k.adres) : ""}</small></span>${z ? `<span class="c">${esc(k.adres || "–")}</span><span class="c">${esc(k.zrodlo || "–")}</span><span class="tag ${k.zgoda_rodo ? "" : "n"}">${k.zgoda_rodo ? "RODO" : "brak RODO"}</span>` : ""}</${z ? "button" : "li"}>`;

function pulpit() {
  const teraz = new Date();
  const ten = K.filter(k => { const d = new Date(k.created_at); return d.getMonth() === teraz.getMonth() && d.getFullYear() === teraz.getFullYear(); }).length;
  const bezRodo = K.filter(k => !k.zgoda_rodo).length, g = teraz.getHours();
  return `${pasekMfa()}<div class="head"><div><h1>${g < 12 ? "Dzień dobry" : g < 18 ? "Cześć" : "Dobry wieczór"}, Marek</h1><p>${teraz.toLocaleDateString("pl-PL", { weekday: "long", day: "numeric", month: "long" })} · ${BAZA}</p></div>${przyciskDodaj()}</div>
  <div class="figs"><div class="card fig1 hero"><span>Klienci w bazie</span><b>${K.length}</b><small>aktywni</small></div><div class="card fig1"><span>Nowi w tym miesiącu</span><b>${ten}</b><small>${teraz.toLocaleDateString("pl-PL", { month: "long" })}</small></div><div class="card fig1"><span>Bez zgody RODO</span><b style="color:${bezRodo ? "var(--warn)" : "inherit"}">${bezRodo}</b><small>${bezRodo ? "do uzupełnienia" : "wszystko w porządku"}</small></div></div>
  ${kalPulpit()}
  <div class="two"><section class="card"><h2>Ostatnio dodani klienci</h2><ul class="mini">${K.slice(0, 5).map(k => wiersz(k, false)).join("") || '<li class="note">Brak klientów.</li>'}</ul><p style="margin:6px 0 10px"><a href="#klienci" style="color:var(--cu2);font-weight:600">Wszyscy klienci →</a></p></section>
  <section class="card"><h2>Na skróty</h2><ul class="mini steps"><li><a href="#kalendarz" style="color:var(--cu2);font-weight:600">Kalendarz →</a></li><li><a href="#oferty" style="color:var(--cu2);font-weight:600">Oferty i wyceny →</a></li><li><a href="#cennik" style="color:var(--cu2);font-weight:600">Cennik materiałów →</a></li><li><a href="#zakupy" style="color:var(--cu2);font-weight:600">Centrum zakupów →</a></li><li><a href="#klienci" style="color:var(--cu2);font-weight:600">Klienci →</a></li></ul></section></div>`;
}
function klienci() {
  const q = szukaj.trim().toLowerCase();
  const lista = K.filter(k => filtr === "wszyscy" || k.typ === filtr).filter(k => !q || [nazwa(k), k.telefon, k.email, k.adres, k.nip, k.notatki].join(" ").toLowerCase().includes(q)).sort((x, y) => nazwa(x).localeCompare(nazwa(y), "pl"));
  return `${pasekMfa()}<div class="head"><div><h1>Klienci</h1><p>${K.length} w bazie · ${lista.length} na liście · odświeżono ${new Date(ostatnie).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" })}</p></div>${przyciskDodaj()}</div>
  <div class="bar"><label class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input id="szukaj" type="search" placeholder="Szukaj: nazwisko, telefon, miejscowość…" value="${esc(szukaj)}" aria-label="Szukaj klienta"></label>
  <div class="seg" role="group" aria-label="Typ klienta">${[["wszyscy", "Wszyscy"], ["osoba", "Osoby"], ["firma", "Firmy"]].map(([v, t]) => `<button data-f="${v}" aria-pressed="${filtr === v}">${t}</button>`).join("")}</div><button class="btn" data-odswiez>Odśwież</button></div>
  <div class="card list"><div class="lh"><span></span><span>Klient</span><span>Adres</span><span>Źródło</span><span>RODO</span></div>${lista.map(k => wiersz(k, true)).join("") || `<div class="empty">${q ? "Nikogo nie znaleziono dla „" + esc(szukaj) + "”." : "Brak klientów."}</div>`}</div>
  <p class="note" style="margin-top:12px">${PRODUKCJA ? "" : "Baza HYDMAR TEST – wpisuj wyłącznie dane fikcyjne. "}Lista odświeża się sama co 30 s i po powrocie do karty.</p>`;
}
const OPISY = { oferty: "Oferty i wyceny: materiały, robocizna, narzut, VAT, cena końcowa, przewidywany zysk i PDF.", kalendarz: "Terminy prac i wizji lokalnych z klientem, adresem i liczbą dni.", realizacje: "Zdjęcia i opisy wykonanych prac przypisane do klientów.", cennik: "Ceny zakupu materiałów, historia zmian i dostawcy." };
function rysuj() {
  const m = $("#main"); if (!m) return;
  if (widok === "pulpit") m.innerHTML = pulpit();
  else if (widok === "klienci") m.innerHTML = klienci();
  else if (widok === "oferty") m.innerHTML = ofertaId ? kartaOferty() : listaOfert();
  else if (widok === "cennik") m.innerHTML = cennik();
  else if (widok === "realizacje") m.innerHTML = realizacjeWidok();
  else if (widok === "kalendarz") m.innerHTML = kalendarz();
  else if (widok === "zakupy") m.innerHTML = zakupyWidok();
  else m.innerHTML = `<div class="head"><div><h1>${esc(MENU.find(x => x[0] === widok)[1])}</h1><p>Moduł w przygotowaniu</p></div></div><div class="card soon"><h2>Wkrótce</h2><p class="note" style="font-size:15px">${OPISY[widok]}</p></div>`;
  document.querySelectorAll("#nav a").forEach(a => a.dataset.v === widok ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
}
async function trasa(pobierz) {
  const h = location.hash.slice(1); widok = MENU.some(x => x[0] === h) ? h : "pulpit";
  if (pobierz) { try { await pobierzKlientow(); if (widok === "oferty") await pobierzOferty(); if (widok === "cennik") await pobierzCennik(); if (widok === "zakupy") await pobierzZakupy(); if (widok === "realizacje") await rzOdswiezListe(); if (widok === "kalendarz" || widok === "pulpit") await Promise.all([kalPobierz(), widok === "kalendarz" && !O.length ? pobierzOferty() : null, widok === "kalendarz" && !RZ.length ? rzPobierz() : null]); } catch (e) { pokaz(e.message); } }
  rysuj();
}

// ---------------------------------------------------------------- formularz i karta klienta
function otworz(t, body, stopka) { $("#sh-t").textContent = t; $("#sh-b").innerHTML = body; $("#sh-f").innerHTML = stopka; $("#sheet").classList.add("on"); }
function zamknij() { $("#sheet").classList.remove("on"); }
function formularz(k) {
  k = k || { typ: "osoba", zgoda_rodo: false };
  const pole = (id, et, typ = "text", extra = "") => `<label>${et}<input id="k-${id}" type="${typ}" value="${esc(k[id] || "")}" ${extra}></label>`;
  otworz(k.id ? "Edytuj klienta" : "Nowy klient", `<form class="fl" id="form" novalidate>
   <label>Typ klienta<select id="k-typ" ${k.id ? "disabled" : ""}><option value="osoba" ${k.typ === "osoba" ? "selected" : ""}>Osoba prywatna</option><option value="firma" ${k.typ === "firma" ? "selected" : ""}>Firma</option></select></label>
   <div id="p-osoba">${pole("imie_nazwisko", "Imię i nazwisko *", "text", 'autocomplete="off"')}</div>
   <div id="p-firma" class="g2">${pole("firma", "Nazwa firmy *")}${pole("nip", "NIP", "text", 'inputmode="numeric"')}</div>
   <div class="g2">${pole("telefon", "Telefon", "tel", 'inputmode="tel"')}${pole("email", "E-mail", "email")}</div>
   ${pole("adres", "Adres lub miejscowość")}
   <label>Skąd klient<select id="k-zrodlo">${["", "polecenie", "telefon", "strona www", "Google", "Facebook", "inne"].map(z => `<option value="${z}" ${k.zrodlo === z ? "selected" : ""}>${z || "— wybierz —"}</option>`).join("")}</select></label>
   <label>Notatki<textarea id="k-notatki">${esc(k.notatki || "")}</textarea></label>
   <label class="chk"><input id="k-zgoda_rodo" type="checkbox" ${k.zgoda_rodo ? "checked" : ""}><span>Klient zgodził się na przetwarzanie danych (RODO)</span></label>
   <p class="err" id="blad" hidden></p></form>`,
   `${k.id ? `<button class="btn" id="usun" style="margin-right:auto;color:var(--warn)">Ukryj</button>` : ""}<button class="btn" data-close>Anuluj</button><button class="btn p" id="zapisz">${k.id ? "Zapisz zmiany" : "Dodaj klienta"}</button>`);
  const typ = () => { const f = $("#k-typ").value === "firma"; $("#p-osoba").hidden = f; $("#p-firma").hidden = !f; };
  typ(); $("#k-typ").onchange = typ;
  $("#zapisz").onclick = () => zapiszForm(k);
  $("#form").onsubmit = e => { e.preventDefault(); zapiszForm(k); };
  if (k.id) $("#usun").onclick = () => ukryj(k);
}
async function zapiszForm(k) {
  const v = n => $("#k-" + n).value.trim();
  const r = { typ: v("typ"), imie_nazwisko: v("imie_nazwisko"), firma: v("firma"), nip: v("nip").replace(/\D/g, ""), telefon: v("telefon"), email: v("email"), adres: v("adres"), zrodlo: v("zrodlo"), notatki: v("notatki"), zgoda_rodo: $("#k-zgoda_rodo").checked };
  const bledy = []; document.querySelectorAll("#form .inv").forEach(e => e.classList.remove("inv"));
  const zle = (p, t) => { bledy.push(t); $("#k-" + p).classList.add("inv"); };
  if (r.typ === "osoba" && r.imie_nazwisko.length < 3) zle("imie_nazwisko", "Podaj imię i nazwisko.");
  if (r.typ === "firma" && r.firma.length < 2) zle("firma", "Podaj nazwę firmy.");
  if (r.typ === "firma" && r.nip && r.nip.length !== 10) zle("nip", "NIP ma 10 cyfr.");
  if (r.telefon && r.telefon.replace(/\D/g, "").length < 9) zle("telefon", "Telefon ma co najmniej 9 cyfr.");
  if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) zle("email", "Sprawdź adres e-mail.");
  if (!r.telefon && !r.email) zle("telefon", "Podaj telefon albo e-mail.");
  const b = $("#blad");
  if (bledy.length) { b.textContent = bledy.join(" "); b.hidden = false; return; }
  for (const p of Object.keys(r)) if (r[p] === "") r[p] = null;
  if (r.typ === "osoba") { r.firma = null; r.nip = null; } else r.imie_nazwisko = null;
  const przycisk = $("#zapisz"); przycisk.disabled = true; przycisk.textContent = "Zapisywanie…";
  try {
    if (k.id) { const { typ, ...zm } = r; await zmienKlienta(k.id, zm); }
    else await zapytanie("/rest/v1/klienci", { metoda: "POST", body: r, naglowki: { Prefer: "return=minimal" } });
    await pobierzKlientow(); zamknij();
    pokaz(k.id ? "Zapisano zmiany w bazie." : `Dodano do bazy: ${nazwa(r)}`);
    if (!k.id && widok !== "klienci") location.hash = "klienci"; else rysuj();
  } catch (e) { b.textContent = e.message; b.hidden = false; przycisk.disabled = false; przycisk.textContent = k.id ? "Zapisz zmiany" : "Dodaj klienta"; }
}
// PATCH zwraca zmienione wiersze: RLS bez uprawnien NIE zwraca bledu, tylko pomija wiersz - wtedy 0 wierszy = brak zapisu
async function zmienKlienta(id, zm) {
  const w = await zapytanie(`/rest/v1/klienci?id=eq.${encodeURIComponent(id)}&select=id`, { metoda: "PATCH", body: zm, naglowki: { Prefer: "return=representation" } });
  if (!Array.isArray(w) || w.length !== 1) throw new Error("Baza nie zapisała zmiany (brak uprawnień). Do zapisu potrzebny jest kod MFA.");
}
async function ustawAktywny(k, a) { await zmienKlienta(k.id, { aktywny: a }); await pobierzKlientow(); rysuj(); }
async function ukryj(k) {
  try { await ustawAktywny(k, false); zamknij(); pokaz(`Ukryto: ${nazwa(k)}`, () => ustawAktywny(k, true)); }
  catch (e) { const b = $("#blad"); if (b) { b.textContent = e.message; b.hidden = false; } }
}
function szczegoly(id) {
  const k = K.find(x => String(x.id) === String(id)); if (!k) return;
  const p = (et, w) => w ? `<dt>${et}</dt><dd>${esc(w)}</dd>` : "";
  otworz(nazwa(k), `<dl class="dl">${p("Typ", k.typ === "firma" ? "Firma" : "Osoba prywatna")}${p("NIP", k.nip)}${p("Telefon", k.telefon)}${p("E-mail", k.email)}${p("Adres", k.adres)}${p("Źródło", k.zrodlo)}${p("RODO", k.zgoda_rodo ? "zgoda udzielona" : "brak zgody")}${p("Dodany", data(k.created_at))}${p("Zmieniony", k.updated_at && data(k.updated_at))}${p("Notatki", k.notatki)}</dl>`,
   `<button class="btn" data-close>Zamknij</button><button class="btn p" id="edytuj" ${aal2() ? "" : "disabled title=\"Wymaga kodu MFA\""}>Edytuj</button>`);
  $("#edytuj").onclick = () => formularz(k);
}
let tt;
function pokaz(t, fn) { cofnij = fn || null; $("#toast-t").textContent = t; $("#toast-u").hidden = !fn; $("#toast").classList.add("on"); clearTimeout(tt); tt = setTimeout(() => $("#toast").classList.remove("on"), 6000); }
$("#toast-u").onclick = async () => { const f = cofnij; cofnij = null; $("#toast").classList.remove("on"); if (f) { try { await f(); } catch (e) { pokaz(e.message); } } };

document.addEventListener("click", e => {
  if (e.target.closest("[data-close]")) return zamknij();
  if (e.target.closest("[data-mfa]")) return ekranMfa();
  if (e.target.closest("[data-odswiez]")) return trasa(true);
  const d = e.target.closest("[data-dodaj]"); if (d && !d.disabled) return formularz();
  const r = e.target.closest(".row[data-id]"); if (r) return szczegoly(r.dataset.id);
  const f = e.target.closest("[data-f]"); if (f) { filtr = f.dataset.f; rysuj(); }
});
document.addEventListener("input", e => { const id = e.target.id; if (id === "szukaj" || id === "cn-szukaj") { if (id === "szukaj") szukaj = e.target.value; else cnSzukaj = e.target.value; const p = e.target.selectionStart; rysuj(); const s = $("#" + id); s.focus(); s.setSelectionRange(p, p); } });
document.addEventListener("keydown", e => { if (e.key === "Escape") zamknij(); });
window.addEventListener("hashchange", () => { ofertaId = null; rzId = null; trasa(true); });
const odswiezJesliWidoczny = () => { if (S && $("#main") && document.visibilityState === "visible" && !$("#sheet").classList.contains("on") && !ofertaId && !rzBlokada() && !kalPrzeciaganie && !(widok === "zakupy" && ZK && Date.now() - zkCzas < 300000)) trasa(true); };
document.addEventListener("visibilitychange", odswiezJesliWidoczny);
setInterval(odswiezJesliWidoczny, 30000);


// ================================================================ MODUL OFERT
// Wszystkie ceny, VAT, wartosci i sumy liczy baza: przelicz_oferte() (koszt zakupu + regula cenowa, reguly VAT
// zalezne od typu budynku i metrazu). Panel zapisuje tylko to, na co pozwalaja uprawnienia kolumn i RLS
// (oferty i pozycje tylko w statusie 'szkic', zapis tylko z MFA). Usuwania pozycji baza nie dopuszcza.
let O = [], ofertaId = null, OBI = [], POZ = [], PROD = null, USL = null;
const STATUS = { szkic: "Szkic", do_zatwierdzenia: "Do zatwierdzenia", zatwierdzona: "Zatwierdzona", wyslana: "Wysłana", zaakceptowana: "Zaakceptowana", odrzucona: "Odrzucona", wygasla: "Wygasła" };
const TYP_BUD = { dom_jednorodzinny: "Dom jednorodzinny", lokal_mieszkalny: "Lokal mieszkalny", budynek_mieszany: "Budynek mieszany", lokal_uzytkowy: "Lokal użytkowy", inny: "Inny" };
const RODZ = { material: "Materiał", urzadzenie: "Urządzenie", robocizna: "Robocizna", robocizna_ryczalt: "Ryczałt", urzadzenie_klienta: "Urządzenie klienta", inne: "Inne" };
const VAT_PROC = { "23": 23, "8": 8, "5": 5, "0": 0, zw: 0 };
const zl = v => v == null || v === "" ? "–" : Number(v).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " zł";
const liczba = v => Number(v).toLocaleString("pl-PL", { maximumFractionDigits: 3 });
const nazwaKlienta = id => { const k = K.find(x => String(x.id) === String(id)); return k ? nazwa(k) : "klient nr " + id; };
const ofertaAkt = () => O.find(o => String(o.id) === String(ofertaId));
const edytowalna = () => aal2() && (ofertaAkt() || {}).status === "szkic";

async function pobierzOferty() {
  O = (await zapytanie("/rest/v1/oferty?select=id,numer,klient_id,obiekt_id,typ_oferty,tytul,status,data_oferty,wazna_do,warunki,widok,suma_netto,suma_vat,suma_brutto,ma_blokady,robocze,created_at") || [])
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  if (ofertaId) await pobierzSzczegoly();
}
async function pobierzSlowniki() {
  if (!PROD) PROD = (await zapytanie("/rest/v1/produkty?select=id,nazwa,rodzaj,jm_bazowa,czy_do_ofert,aktywny") || []).filter(p => p.aktywny && p.czy_do_ofert).sort((a, b) => a.nazwa.localeCompare(b.nazwa, "pl"));
  if (!USL) USL = (await zapytanie("/rest/v1/uslugi?select=id,nazwa,jm,cena_netto,norma_rbh,kategoria,aktywny") || []).filter(u => u.aktywny).sort((a, b) => a.nazwa.localeCompare(b.nazwa, "pl"));
}
async function pobierzSzczegoly() {
  const of = ofertaAkt(); if (!of) return;
  POZ = (await zapytanie(`/rest/v1/oferty_pozycje?select=*&oferta_id=eq.${encodeURIComponent(of.id)}`) || []).sort((a, b) => a.lp - b.lp);
  OBI = await zapytanie(`/rest/v1/obiekty?select=*&klient_id=eq.${encodeURIComponent(of.klient_id)}`) || [];
}
async function otworzOferte(id) { ofertaId = id; try { await pobierzSlowniki(); await pobierzSzczegoly(); } catch (e) { pokaz(e.message); } rysuj(); window.scrollTo(0, 0); }

const przyciskNowaOferta = () => `<button class="btn p" data-nowa-oferta ${aal2() ? "" : "disabled title=\"Wymaga kodu MFA\""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg>Nowa oferta</button>`;
// ---------------------------------------------------------------- asystent wycen: Claude (subskrypcja Marka) + lacze "HYDMAR wyceny"
function asystent(ofId) {
  const of = ofId ? O.find(o => String(o.id) === String(ofId)) : null;
  otworz(of ? "Popraw ofertę z asystentem" : "Wycena z asystentem", `<form class="fl" id="form-as" novalidate>
   <p class="info" style="margin:0">Otworzy się Claude z gotowym poleceniem. W rozmowie musi być włączone łącze <b>HYDMAR wyceny</b> (przycisk + w czacie). Asystent dobierze materiał z cennika, zaproponuje robociznę i zapisze <b>szkic</b> – zatwierdzasz tutaj, w Ofertach.</p>
   <label>${of ? `Co zmienić w ofercie ${esc(of.numer)}?` : "Co wycenić?"}<textarea id="as-tekst" rows="5" placeholder="${of ? "np. dodaj sterownik ST-294, robocizna 1800 zł, usuń poz. 3" : "np. Jan Kowalski, Chełm Śląski, tel. 600… – kotłownia z zaworem 4-drogowym i siłownikiem, dom 120 m²"}"></textarea></label>
   <p class="err" id="blad" hidden></p></form>`,
   `<button class="btn" data-close>Anuluj</button><button class="btn p" id="as-ok">Otwórz w Claude</button>`);
  setTimeout(() => $("#as-tekst").focus(), 50);
  $("#as-ok").onclick = () => {
    const t = $("#as-tekst").value.trim();
    if (t.length < 5) { $("#blad").textContent = "Napisz, co wycenić."; $("#blad").hidden = false; return; }
    const pol = of ? `Użyj łącza HYDMAR wyceny. Popraw szkic oferty ${of.numer} (oferta_id ${of.id}): ${t}\nPo zmianach pokaż podsumowanie oferty.`
                   : `Użyj łącza HYDMAR wyceny. Przygotuj szkic oferty: ${t}\nMateriały tylko z cennika, robociznę zaproponuj jako ryczałt (pokaż mi kwotę przed zapisem). Na koniec pokaż podsumowanie oferty.`;
    window.open("https://claude.ai/new?q=" + encodeURIComponent(pol), "_blank", "noopener");
    zamknij(); pokaz("Otwarto Claude. Gdy asystent zapisze szkic, kliknij Odśwież w Ofertach.");
  };
}
function listaOfert() {
  return `${pasekMfa()}<div class="head"><div><h1>Oferty</h1><p>${O.length} ofert · ceny liczy baza HYDMAR (koszt zakupu + narzut, VAT według reguł)</p></div><div class="akcje"><button class="btn" data-odswiez>Odśwież</button><button class="btn" data-asystent>✨ Wycena z asystentem</button>${przyciskNowaOferta()}</div></div>
  <div class="card list"><div class="lh lh-of"><span>Numer</span><span>Klient i tytuł</span><span>Status</span><span>Brutto</span></div>
  ${O.map(o => `<button class="row row-of" data-oferta="${esc(o.id)}"><span class="c nr">${esc(o.numer)}</span><span class="who"><b>${esc(nazwaKlienta(o.klient_id))}</b><small>${esc(o.tytul)} · ${esc(o.data_oferty)}</small></span><span class="tag ${o.ma_blokady ? "n" : ""}">${esc(STATUS[o.status] || o.status)}${o.ma_blokady && o.status === "szkic" ? " · do uzupełnienia" : ""}</span><span class="kw">${zl(o.suma_brutto)}</span></button>`).join("") || `<div class="empty">Brak ofert. Utwórz pierwszą.</div>`}</div>
  <p class="note" style="margin-top:12px">${UWAGA_DANE}Pozycje szkicu usuwa asystent (łącze „HYDMAR wyceny” w Claude); w panelu popraw ilość albo cenę.</p>`;
}

function podsumowanie() {
  const ok = POZ.filter(p => p.status_pozycji === "ok");
  let koszt = 0, kosztNieznany = 0, netto = 0;
  for (const p of ok) {
    netto += Number(p.wartosc_netto || 0);
    if (p.koszt_netto_jm == null) kosztNieznany++; else koszt += Number(p.koszt_netto_jm) * Number(p.ilosc);
  }
  const zysk = netto - koszt, marza = netto > 0 ? 100 * zysk / netto : 0;
  return { netto, koszt, zysk, marza, kosztNieznany, blokady: POZ.filter(p => p.status_pozycji && p.status_pozycji !== "ok"), nieprzeliczone: POZ.filter(p => !p.status_pozycji) };
}
function kartaOferty() {
  const of = ofertaAkt(); if (!of) return `<div class="empty">Nie znaleziono oferty.</div>`;
  const ob = OBI.find(o => String(o.id) === String(of.obiekt_id)) || {};
  const sp = podsumowanie(), ed = edytowalna();
  const sekcje = [...new Set(POZ.map(p => p.sekcja))];
  const wiersz = p => `<button class="row row-poz" data-poz="${esc(p.id)}" ${ed ? "" : "data-tylko-podglad"}><span class="c nr">${esc(p.lp)}</span>
    <span class="who"><b>${esc(p.nazwa_dla_klienta)}</b><small>${esc(RODZ[p.rodzaj] || p.rodzaj)} · ${liczba(p.ilosc)} ${esc(p.jm)} × ${zl(p.cena_netto_jm)} netto · VAT ${p.stawka_vat ? esc(p.stawka_vat) + "%" : "?"}${p.koszt_netto_jm != null ? " · koszt " + zl(Number(p.koszt_netto_jm) * Number(p.ilosc)) : ""}</small>
    ${(p.ostrzezenia || []).length ? `<small class="ostrz">${p.ostrzezenia.map(esc).join(" ")}</small>` : ""}</span>
    <span class="tag ${p.status_pozycji === "ok" ? "" : "n"}">${p.status_pozycji === "ok" ? "OK" : esc((p.status_pozycji || "do przeliczenia").replace(/_/g, " "))}</span><span class="kw">${zl(p.wartosc_netto)}</span></button>`;
  return `${pasekMfa()}<p style="margin:0 0 10px"><a href="#oferty" data-wroc style="color:var(--cu2);font-weight:600">← Wszystkie oferty</a></p>
  <div class="head"><div><h1>${esc(of.tytul)}</h1><p>${esc(of.numer)} · ${esc(nazwaKlienta(of.klient_id))} · ${esc(STATUS[of.status] || of.status)} · ważna do ${esc(of.wazna_do)}</p></div>
  <div class="akcje">${ed ? `<button class="btn" data-przelicz>Przelicz</button><button class="btn p" data-poz-dodaj><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg>Dodaj pozycję</button>` : ""}${of.status === "szkic" ? `<button class="btn" data-asystent="${esc(of.id)}">✨ Popraw z asystentem</button>` : ""}<div class="seg" role="group" aria-label="Wydruk oferty">${[["sumy_sekcji", "Sumy działów"], ["szczegolowa", "Szczegółowy"]].map(([v, t]) => `<button data-widok-druku="${v}" aria-pressed="${widokDruku(of) === v}">${t}</button>`).join("")}</div><button class="btn" data-eksport="pdf">PDF</button><button class="btn" data-eksport="word">Word</button></div></div>
  <div class="figs"><div class="card fig1 hero"><span>Cena dla klienta (brutto)</span><b>${zl(of.suma_brutto)}</b><small>netto ${zl(of.suma_netto)} · VAT ${zl(of.suma_vat)}</small></div>
   <div class="card fig1"><span>Przewidywany zysk</span><b style="color:${sp.zysk < 0 ? "var(--warn)" : "inherit"}">${zl(sp.zysk)}</b><small>marża ${sp.marza.toFixed(1)}% · koszt ${zl(sp.koszt)}${sp.kosztNieznany ? ` · ${sp.kosztNieznany} poz. bez kosztu` : ""}</small></div>
   <div class="card fig1"><span>Obiekt</span><b style="font-size:20px">${esc(TYP_BUD[ob.typ_budynku] || "–")}</b><small>${[ob.adres, ob.powierzchnia_m2 ? ob.powierzchnia_m2 + " m²" : "", of.typ_oferty === "montaz" ? "montaż" : "sprzedaż materiału"].filter(Boolean).map(esc).join(" · ")}</small></div></div>
  ${sp.blokady.length || sp.nieprzeliczone.length ? `<div class="pasek"><span><b>Do uzupełnienia przed wysłaniem:</b> ${sp.blokady.length} poz. wymaga decyzji${sp.nieprzeliczone.length ? `, ${sp.nieprzeliczone.length} nieprzeliczonych – kliknij Przelicz` : ""}. Pozycje z problemem nie wchodzą do sumy.</span></div>` : ""}
  ${sekcje.map(sek => `<h2 class="sek">${esc(sek)}</h2><div class="card list">${POZ.filter(p => p.sekcja === sek).map(wiersz).join("")}</div>`).join("") || `<div class="card empty">Brak pozycji. ${ed ? "Dodaj pierwszą pozycję." : ""}</div>`}
  <p class="note" style="margin-top:12px">Ceny netto i koszty widzisz tylko Ty. Pliki PDF i Word dla klienta zawierają tylko ceny brutto. ${ed ? "Kliknij pozycję, aby ją poprawić." : "Oferta tylko do odczytu (status inny niż szkic albo brak kodu MFA)."}</p>`;
}

function formularzOferty() {
  const kl = [...K].sort((a, b) => nazwa(a).localeCompare(nazwa(b), "pl"));
  const za14 = new Date(Date.now() + 14 * 864e5); const d = za14.getFullYear() + "-" + String(za14.getMonth() + 1).padStart(2, "0") + "-" + String(za14.getDate()).padStart(2, "0");
  otworz("Nowa oferta", `<form class="fl" id="form-of" novalidate>
   <label>Klient *<select id="o-klient"><option value="">— wybierz —</option>${kl.map(k => `<option value="${esc(k.id)}">${esc(nazwa(k))}${k.adres ? " · " + esc(k.adres) : ""}</option>`).join("")}</select></label>
   <label>Tytuł oferty *<input id="o-tytul" placeholder="np. Wymiana kotła i kotłownia"></label>
   <div class="g2"><label>Rodzaj<select id="o-typ"><option value="montaz">Montaż (usługa z materiałem)</option><option value="sprzedaz_materialu">Sprzedaż materiału</option></select></label>
   <label>Ważna do<input id="o-wazna" type="date" value="${d}"></label></div>
   <fieldset class="fs"><legend>Obiekt (potrzebny do VAT)</legend>
   <label>Adres obiektu<input id="o-adres" placeholder="ulica, miejscowość"></label>
   <div class="g2"><label>Typ budynku *<select id="o-bud">${Object.entries(TYP_BUD).map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></label>
   <label>Powierzchnia (m²)<input id="o-m2" type="number" inputmode="decimal" min="1" step="0.1"></label></div></fieldset>
   <p class="err" id="blad" hidden></p></form>`,
   `<button class="btn" data-close>Anuluj</button><button class="btn p" id="o-zapisz">Utwórz ofertę</button>`);
  $("#o-klient").onchange = () => { const k = K.find(x => String(x.id) === $("#o-klient").value); if (k && !$("#o-adres").value) $("#o-adres").value = k.adres || ""; };
  $("#o-zapisz").onclick = zapiszOferte;
}
async function zapiszOferte() {
  const b = $("#blad"), v = id => $("#" + id).value.trim();
  const klient = v("o-klient"), tytul = v("o-tytul"), m2 = v("o-m2");
  const bledy = []; if (!klient) bledy.push("Wybierz klienta."); if (tytul.length < 3) bledy.push("Podaj tytuł.");
  if (m2 && !(Number(m2) > 0)) bledy.push("Powierzchnia musi być dodatnia.");
  if (bledy.length) { b.textContent = bledy.join(" "); b.hidden = false; return; }
  const p = $("#o-zapisz"); p.disabled = true; p.textContent = "Tworzenie…";
  try {
    await zapytanie("/rest/v1/obiekty", { metoda: "POST", body: { klient_id: Number(klient), adres: v("o-adres") || null, typ_budynku: v("o-bud"), powierzchnia_m2: m2 ? Number(m2) : null }, naglowki: { Prefer: "return=minimal" } });
    const obiekty = await zapytanie(`/rest/v1/obiekty?select=id&klient_id=eq.${encodeURIComponent(klient)}`) || [];
    const obiekt = Math.max(...obiekty.map(o => Number(o.id)));
    const t = new Date(), pref = `HT/${t.getFullYear()}/${String(t.getMonth() + 1).padStart(2, "0")}/`;
    await pobierzOferty();
    let nr = O.filter(o => String(o.numer).startsWith(pref)).length + 1, numer;
    for (let proba = 0; proba < 5; proba++, nr++) {
      numer = pref + String(nr).padStart(3, "0");
      try { await zapytanie("/rest/v1/oferty", { metoda: "POST", body: { numer, klient_id: Number(klient), obiekt_id: obiekt, typ_oferty: v("o-typ"), tytul, wazna_do: v("o-wazna") || null }, naglowki: { Prefer: "return=minimal" } }); break; }
      catch (e) { if (e.status !== 409 || proba === 4) throw e; }
    }
    await pobierzOferty();
    const nowa = O.find(o => o.numer === numer);
    zamknij(); pokaz(`Utworzono ofertę ${numer}`);
    if (nowa) await otworzOferte(nowa.id); else rysuj();
  } catch (e) { b.textContent = e.message; b.hidden = false; p.disabled = false; p.textContent = "Utwórz ofertę"; }
}

function formularzPozycji(poz) {
  const nowa = !poz; poz = poz || { rodzaj: "material", ilosc: 1, sekcja: [...new Set(POZ.map(p => p.sekcja))].pop() || "Materiały" };
  const sekcje = [...new Set(["Kotłownia", "Instalacja", "Materiały", "Robocizna", ...POZ.map(p => p.sekcja)])];
  otworz(nowa ? "Nowa pozycja" : "Pozycja " + poz.lp, `<form class="fl" id="form-poz" novalidate>
   <label>Rodzaj<select id="p-rodzaj" ${nowa ? "" : "disabled"}>${["material", "urzadzenie", "robocizna", "robocizna_ryczalt", "urzadzenie_klienta"].map(r => `<option value="${r}" ${poz.rodzaj === r ? "selected" : ""}>${RODZ[r]}</option>`).join("")}</select></label>
   <div id="p-prod-w"><label>Produkt z kartoteki *<input id="p-szukaj" placeholder="Szukaj: kocioł, zawór, miedź…" autocomplete="off"></label>
     <select id="p-prod" size="6" class="lista-wyb"></select></div>
   <div id="p-usl-w"><label>Usługa z cennika *<select id="p-usl">${(USL || []).map(u => `<option value="${esc(u.id)}" ${String(poz.usluga_id) === String(u.id) ? "selected" : ""}>${esc(u.nazwa)} – ${zl(u.cena_netto)}/${esc(u.jm)} netto</option>`).join("")}</select></label></div>
   <div id="p-naz-w"><label>Nazwa dla klienta *<input id="p-nazwa" value="${esc(poz.nazwa_dla_klienta || "")}"></label></div>
   <div class="g2"><label>Ilość *<input id="p-ilosc" type="number" inputmode="decimal" min="0.001" step="any" value="${esc(poz.ilosc)}"></label>
     <label>Jednostka<input id="p-jm" value="${esc(poz.jm || "")}" readonly></label></div>
   <div id="p-rycz-w" class="g2"><label>Kwota ryczałtu netto *<input id="p-cena" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(poz.cena_reczna_netto ?? "")}"></label>
     <label>Szacowane roboczogodziny<input id="p-rbh" type="number" inputmode="decimal" min="0" step="0.5" value="${esc(poz.plan_rbh ?? "")}"></label></div>
   <div id="p-reczna-w"><label>Cena ręczna netto (opcjonalnie, zamiast narzutu)<input id="p-reczna" type="number" inputmode="decimal" min="0" step="0.01" value="${poz.rodzaj !== "robocizna_ryczalt" ? esc(poz.cena_reczna_netto ?? "") : ""}"></label></div>
   <label>Sekcja oferty<input id="p-sekcja" list="p-sekcje" value="${esc(poz.sekcja)}"><datalist id="p-sekcje">${sekcje.map(x => `<option value="${esc(x)}">`).join("")}</datalist></label>
   <p class="err" id="blad" hidden></p></form>`,
   `<button class="btn" data-close>Anuluj</button><button class="btn p" id="p-zapisz">${nowa ? "Dodaj i przelicz" : "Zapisz i przelicz"}</button>`);
  const rysujProd = () => { const q = $("#p-szukaj").value.trim(), r = $("#p-rodzaj").value;
    const w = HSzukaj.filtruj((PROD || []).filter(p => r === "urzadzenie" ? p.rodzaj === "urzadzenie" : p.rodzaj !== "urzadzenie"), q, p => p.nazwa);
    $("#p-prod").innerHTML = (w.trafione.length ? w.trafione : w.podobne)
      .slice(0, 60).map(p => `<option value="${esc(p.id)}" ${String(poz.produkt_id) === String(p.id) ? "selected" : ""}>${esc(p.nazwa)} (${esc(p.jm_bazowa)})</option>`).join(""); };
  const ustawJm = () => { const r = $("#p-rodzaj").value;
    if (r === "material" || r === "urzadzenie") { const p = (PROD || []).find(x => String(x.id) === $("#p-prod").value); if (p) { $("#p-jm").value = p.jm_bazowa; if (nowa || !$("#p-nazwa").value) $("#p-nazwa").value = p.nazwa.replace(/\s*\(FIKCYJN[AYE]\)/i, ""); } }
    else if (r === "robocizna") { const u = (USL || []).find(x => String(x.id) === $("#p-usl").value); if (u) { $("#p-jm").value = u.jm; if (nowa || !$("#p-nazwa").value) $("#p-nazwa").value = u.nazwa; } }
    else { $("#p-jm").value = r === "robocizna_ryczalt" ? "ryczalt" : "szt";
      if (!$("#p-nazwa").value) $("#p-nazwa").value = r === "robocizna_ryczalt" ? "Robocizna – ryczałt" : "Urządzenie klienta (montaż)"; } };
  const tryb = () => { const r = $("#p-rodzaj").value, mat = r === "material" || r === "urzadzenie";
    $("#p-prod-w").hidden = !mat; $("#p-usl-w").hidden = r !== "robocizna"; $("#p-rycz-w").hidden = r !== "robocizna_ryczalt"; $("#p-reczna-w").hidden = !mat;
    if (mat) rysujProd(); ustawJm(); };
  $("#p-rodzaj").onchange = tryb; $("#p-szukaj").oninput = rysujProd; $("#p-prod").onchange = ustawJm; $("#p-usl").onchange = ustawJm;
  tryb();
  $("#p-zapisz").onclick = () => zapiszPozycje(poz, nowa);
}
async function zapiszPozycje(poz, nowa) {
  const b = $("#blad"), v = id => $("#" + id).value.trim(), r = $("#p-rodzaj").value, bledy = [];
  const w = { sekcja: v("p-sekcja") || "Pozycje", rodzaj: r, nazwa_dla_klienta: v("p-nazwa"), ilosc: Number(v("p-ilosc")), jm: v("p-jm"),
              produkt_id: null, usluga_id: null, cena_reczna_netto: null, plan_rbh: null };
  if (r === "material" || r === "urzadzenie") { w.produkt_id = Number(v("p-prod")) || null; if (!w.produkt_id) bledy.push("Wybierz produkt z listy."); if (v("p-reczna")) w.cena_reczna_netto = Number(v("p-reczna")); }
  if (r === "robocizna") { w.usluga_id = Number(v("p-usl")) || null; if (!w.usluga_id) bledy.push("Wybierz usługę."); }
  if (r === "robocizna_ryczalt") { if (!(Number(v("p-cena")) > 0)) bledy.push("Podaj kwotę ryczałtu."); w.cena_reczna_netto = Number(v("p-cena")) || null; w.plan_rbh = v("p-rbh") ? Number(v("p-rbh")) : null; }
  if (!(w.ilosc > 0)) bledy.push("Ilość musi być większa od zera.");
  if (w.nazwa_dla_klienta.length < 2) bledy.push("Podaj nazwę dla klienta.");
  if (!w.jm) bledy.push("Brak jednostki.");
  if (bledy.length) { b.textContent = bledy.join(" "); b.hidden = false; return; }
  const p = $("#p-zapisz"); p.disabled = true; p.textContent = "Zapisywanie…";
  try {
    if (nowa) await zapytanie("/rest/v1/oferty_pozycje", { metoda: "POST", body: { oferta_id: ofertaId, lp: Math.max(0, ...POZ.map(x => x.lp)) + 1, ...w }, naglowki: { Prefer: "return=minimal" } });
    else { const { rodzaj, ...zm } = w; const z = await zapytanie(`/rest/v1/oferty_pozycje?id=eq.${encodeURIComponent(poz.id)}&select=id`, { metoda: "PATCH", body: zm, naglowki: { Prefer: "return=representation" } });
      if (!Array.isArray(z) || z.length !== 1) throw new Error("Baza nie zapisała zmiany (oferta nie jest szkicem albo brak kodu MFA)."); }
    await przelicz(); zamknij(); pokaz(nowa ? "Dodano pozycję i przeliczono ofertę." : "Zapisano i przeliczono.");
  } catch (e) { b.textContent = e.message; b.hidden = false; p.disabled = false; p.textContent = nowa ? "Dodaj i przelicz" : "Zapisz i przelicz"; }
}
async function przelicz() {
  await zapytanie("/rest/v1/rpc/przelicz_oferte", { metoda: "POST", body: { p_oferta_id: Number(ofertaId) } });
  await pobierzOferty(); rysuj();
}
function oknoVat(poz) {
  otworz("Decyzja VAT – poz. " + poz.lp, `<form class="fl" novalidate><p class="info" style="margin:0">${esc(poz.vat_uzasadnienie || "Reguła VAT wymaga Twojej decyzji.")}</p>
   <label>Stawka VAT<select id="v-st"><option value="8">8%</option><option value="23">23%</option></select></label>
   <label>Uzasadnienie *<input id="v-uz" placeholder="np. dom 120 m², montaż w budynku mieszkalnym"></label><p class="err" id="blad" hidden></p></form>`,
   `<button class="btn" data-close>Anuluj</button><button class="btn p" id="v-ok">Zatwierdź stawkę</button>`);
  $("#v-ok").onclick = async () => { const uz = $("#v-uz").value.trim(), b = $("#blad");
    if (uz.length < 5) { b.textContent = "Podaj uzasadnienie."; b.hidden = false; return; }
    try { await zapytanie("/rest/v1/rpc/decyzja_vat", { metoda: "POST", body: { p_pozycja_id: Number(poz.id), p_stawka: $("#v-st").value, p_uzasadnienie: uz } }); await przelicz(); zamknij(); pokaz("Zapisano decyzję VAT."); }
    catch (e) { b.textContent = e.message; b.hidden = false; } };
}
function kliknietaPozycja(id) {
  const p = POZ.find(x => String(x.id) === String(id)); if (!p) return;
  if (!edytowalna()) return pokaz(aal2() ? "Oferta nie jest szkicem – zmiany wymagają nowej wersji." : "Do edycji potrzebny jest kod MFA.");
  if (p.status_pozycji === "vat_do_decyzji") return oknoVat(p);
  formularzPozycji(p);
}

// ---------------------------------------------------------------- dokument dla klienta: PDF albo Word (tylko ceny brutto)
const widokLok = {};   // wybor widoku wydruku dla ofert, ktorych nie mozna juz zmienic w bazie
const widokDruku = of => widokLok[of.id] || of.widok || "sumy_sekcji";
async function ustawWidokDruku(w) {
  const of = ofertaAkt(); widokLok[of.id] = w;
  if (of.status === "szkic" && aal2()) { try { await zapytanie(`/rest/v1/oferty?id=eq.${encodeURIComponent(of.id)}`, { metoda: "PATCH", body: { widok: w } }); of.widok = w; } catch (e) { /* zostaje wybor lokalny */ } }
  rysuj(); pokaz(w === "szczegolowa" ? "Wydruk: szczegółowy (każda pozycja)." : "Wydruk: tylko sumy działów.");
}
function daneDokumentu() {
  const of = ofertaAkt(), ob = OBI.find(o => String(o.id) === String(of.obiekt_id)) || {}, k = K.find(x => String(x.id) === String(of.klient_id)) || {};
  const brutto = p => Number(p.wartosc_netto || 0) * (1 + (VAT_PROC[p.stawka_vat] || 0) / 100);
  const widoczne = POZ.filter(p => p.widoczna !== false && p.status_pozycji === "ok");
  const blok = of.ma_blokady || POZ.some(p => p.status_pozycji !== "ok");
  const stawki = [...new Set(widoczne.map(p => p.stawka_vat + "%"))];
  const szczeg = widokDruku(of) === "szczegolowa";
  return { szczegolowa: szczeg, numer: of.numer, data: of.data_oferty, wazna: of.wazna_do, tytul: of.tytul, klient: nazwaKlienta(of.klient_id), klientAdres: k.adres || "",
    obiekt: ob.adres || "", obiektOpis: [TYP_BUD[ob.typ_budynku], ob.powierzchnia_m2 ? ob.powierzchnia_m2 + " m²" : ""].filter(Boolean).join(", "),
    test: [PRODUKCJA ? "" : "WERSJA TESTOWA – DANE FIKCYJNE", blok ? "OFERTA ROBOCZA: NIE WSZYSTKIE POZYCJE SĄ WYCENIONE" : ""].filter(Boolean).join(" · "),
    sekcje: [...new Set(widoczne.map(p => p.sekcja))].map(s => ({ nazwa: s, suma: zl(widoczne.filter(p => p.sekcja === s).reduce((a, p) => a + brutto(p), 0)),
      pozycje: !szczeg ? [] : widoczne.filter(p => p.sekcja === s).map(p => ({ nazwa: p.nazwa_dla_klienta, ilosc: liczba(p.ilosc) + " " + p.jm, brutto: zl(brutto(p)) })) })),
    razem: zl(of.suma_brutto), vatInfo: "Ceny zawierają podatek VAT" + (stawki.length ? " (" + stawki.join(", ") + ")" : "") + ".", warunki: of.warunki || "" };
}
async function eksport(rodzaj, przycisk) {
  if (!POZ.some(p => p.status_pozycji === "ok")) return pokaz("Oferta nie ma jeszcze wycenionych pozycji.");
  const t = przycisk.textContent; przycisk.disabled = true; przycisk.textContent = "Przygotowanie…";
  try { await window.HYDMAR_EKSPORT[rodzaj](daneDokumentu()); pokaz(rodzaj === "pdf" ? "Pobrano plik PDF." : "Pobrano plik Word (.docx) – możesz go edytować."); }
  catch (e) { pokaz("Nie udało się przygotować pliku: " + e.message); }
  finally { przycisk.disabled = false; przycisk.textContent = t; }
}

document.addEventListener("click", e => {
  if (e.target.closest("[data-wroc]")) { e.preventDefault(); ofertaId = null; return trasa(true); }
  if (e.target.closest("[data-widok-druku]")) return ustawWidokDruku(e.target.closest("[data-widok-druku]").dataset.widokDruku);
  if (e.target.closest("[data-asystent]")) return asystent(e.target.closest("[data-asystent]").dataset.asystent);
  if (e.target.closest("[data-nowa-oferta]") && !e.target.closest("[data-nowa-oferta]").disabled) return formularzOferty();
  const o = e.target.closest("[data-oferta]"); if (o) return otworzOferte(o.dataset.oferta);
  if (e.target.closest("[data-poz-dodaj]")) return pobierzSlowniki().then(() => formularzPozycji()).catch(er => pokaz(er.message));
  const p = e.target.closest("[data-poz]"); if (p) return kliknietaPozycja(p.dataset.poz);
  if (e.target.closest("[data-przelicz]")) return przelicz().then(() => pokaz("Przeliczono w bazie.")).catch(er => pokaz(er.message));
  const ek = e.target.closest("[data-eksport]"); if (ek && !ek.disabled) return eksport(ek.dataset.eksport, ek);
});

// ================================================================ MODUL CENNIKA
// Ceny zakupu sa tylko dopisywane (historia zostaje). Nowa cena idzie przez wniosek: zglos_zmiane_ceny(),
// potem zatwierdz_wniosek() (tylko Marek z MFA) - wpis trafia do ceny_zakupu i dziennika zmian.
// Produkty, dostawcy i powiazania kodow hurtowni: zapis tylko kolumn, na ktore pozwalaja uprawnienia bazy.
let CN = null, cnZakl = "produkty", cnSzukaj = "", cnKat = "", cnTrend = "", cnProdukt = null, cnHist = {};
const ZRODLO = { faktura: "Faktura", oferta_hurtowni: "Oferta hurtowni", internet: "Internet", recznie: "Ręcznie", korekta: "Korekta" };
const RODZ_PROD = { material: "Materiał", urzadzenie: "Urządzenie", narzedzie: "Narzędzie", chemia: "Chemia" };
const GRUPY = { kociol: "Kocioł", pompa_ciepla: "Pompa ciepła", zasobnik_bufor: "Zasobnik / bufor", inne_urzadzenie: "Inne urządzenie" };
const dzis = () => { const t = new Date(); return t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0"); };
const cena4 = v => v == null ? "–" : Number(v).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 4 }) + " zł";
const VAT_ZAKUPU = 23;   // ceny zakupu materialow: brutto = netto + 23% VAT (tylko do podgladu; oferty licza VAT z zatwierdzonych regul)
const brutto = v => v == null || v === "" ? null : Math.round(Number(v) * (100 + VAT_ZAKUPU)) / 100;
const bezFikc = t => String(t || "").replace(/\s*\(FIKCYJN[AYE]\)/i, "");

async function pobierzCennik() {
  const [prod, kat, dost, pd, akt, wn, jm] = await Promise.all([
    zapytanie("/rest/v1/produkty?select=id,nazwa,kategoria_id,rodzaj,grupa_urzadzen,jm_bazowa,producent,ean,aktywny,czy_do_ofert,dostawca_preferowany_id"),
    zapytanie("/rest/v1/kategorie?select=id,nazwa,nadrzedna_id"),
    zapytanie("/rest/v1/dostawcy?select=id,nazwa,nip,rabat_domyslny_proc,aktywny"),
    zapytanie("/rest/v1/produkty_dostawcow?select=id,produkt_id,dostawca_id,kod_dostawcy,nazwa_u_dostawcy,jm_dostawcy,przelicznik"),
    zapytanie("/rest/v1/v_cena_aktualna?select=pd_id,produkt_id,dostawca_id,cena_id,data_ceny,cena_jm_dostawcy,cena_jm_bazowa,wiek_dni"),
    zapytanie("/rest/v1/wnioski_zmian?select=id,rodzaj,dane_przed,dane_po,uzasadnienie,zglosil,status,utworzono,wygasa,decyzja_kto,decyzja_kiedy,komentarz&rodzaj=eq.nowa_cena"),
    zapytanie("/rest/v1/jednostki?select=kod,opis")]);
  // trend ceny: aktualna cena dostawcy vs ostatnia INNA cena wczesniej (historia z faktur; ceny poprawione korekta pomijamy)
  let hist = [], net = [], zak = [];
  try { zak = await zapytanie("/rest/v1/v_dostawcy_zakupy?select=dostawca_id,faktur,faktur_bez_pozycji,pozycji,produktow_z_faktur,produktow_w_cenniku,ostatnia_faktura") || []; } catch (e) {}
  try { hist = await zapytanie("/rest/v1/ceny_zakupu?select=id,produkt_dostawcy_id,data_ceny,cena_netto,korekta_do_id") || []; } catch (e) {}
  try { net = await zapytanie("/rest/v1/ceny_internetowe?select=id,produkt_id,url,sklep,nazwa_w_sklepie,cena_brutto,ilosc_jm,wysylka_brutto,cena_poprzednia_brutto,dostepny,pewnosc,zrodlo,sprawdzono,blad,uwagi&aktywny=eq.true") || []; } catch (e) {}
  const netWg = {}; for (const c of net) (netWg[c.produkt_id] = netWg[c.produkt_id] || []).push(c);
  CN = { prod: (prod || []).sort((a, b) => a.nazwa.localeCompare(b.nazwa, "pl")), kat: (kat || []).sort((a, b) => a.nazwa.localeCompare(b.nazwa, "pl")),
         dost: (dost || []).sort((a, b) => a.nazwa.localeCompare(b.nazwa, "pl")), pd: pd || [], akt: akt || [],
         wn: (wn || []).sort((a, b) => String(b.utworzono).localeCompare(String(a.utworzono))), jm: (jm || []).sort((a, b) => a.kod.localeCompare(b.kod, "pl")) };
  CN.net = netWg;
  CN.zak = {}; for (const z of zak) CN.zak[z.dostawca_id] = z;
  const poprawione = new Set(hist.filter(c => c.korekta_do_id).map(c => String(c.korekta_do_id)));
  const wgPd = {}; for (const c of hist) if (!poprawione.has(String(c.id))) (wgPd[c.produkt_dostawcy_id] = wgPd[c.produkt_dostawcy_id] || []).push(c);
  CN.trend = {};
  for (const a of CN.akt) {
    const h = (wgPd[a.pd_id] || []).sort((x, y) => String(y.data_ceny).localeCompare(String(x.data_ceny)) || Number(y.id) - Number(x.id));
    const i = h.findIndex(c => String(c.id) === String(a.cena_id)), teraz = Number(a.cena_jm_dostawcy);
    const pop = h.slice(i < 0 ? 0 : i + 1).find(c => Math.abs(Number(c.cena_netto) - teraz) >= 0.005);
    if (pop && Number(pop.cena_netto) > 0) CN.trend[a.pd_id] = { zm: 100 * (teraz - Number(pop.cena_netto)) / Number(pop.cena_netto), poprz: Number(pop.cena_netto), data: pop.data_ceny };
  }
  cnHist = {}; ostatnie = Date.now();
}
// znacznik przy cenie: ▲ podrozal (czerwony) / ▼ potanial (zielony), zmiany ponizej 0,5% pomijamy
const cnTrendPd = pdId => { const t = CN.trend && CN.trend[pdId]; return t && Math.abs(t.zm) >= 0.5 ? t : null; };
// ceny z internetu (P12): najtansza oferta w przeliczeniu na jm z cennika, porownanie BRUTTO z cena zakupu brutto
const NET_PROG = 10;   // znacznik "taniej w internecie" od 10% (decyzja Marka)
const cnNetJm = c => Number(c.cena_brutto) / Number(c.ilosc_jm || 1);
// do znacznika liczy sie tylko oferta, ktora da sie zamowic (sklep nie pokazuje "niedostepny")
const cnNetNaj = pid => ((CN.net && CN.net[pid]) || []).filter(c => c.dostepny !== false).sort((a, b) => cnNetJm(a) - cnNetJm(b))[0];
const cnNetRoznica = pid => { const c = cnNetNaj(pid), n = cnNajlepsza(pid); if (!c || !n) return null; const zak = brutto(n.cena_jm_bazowa); return zak > 0 ? 100 * (cnNetJm(c) - zak) / zak : null; };
const cnNetTaniej = pid => { const r = cnNetRoznica(pid); return r != null && r <= -NET_PROG; };
const cnNetZnacznik = (pid, jm) => { if (!cnNetTaniej(pid)) return ""; const c = cnNetNaj(pid), r = cnNetRoznica(pid);
  return `<em class="trend net" title="${esc(c.sklep)}: ${zl(cnNetJm(c))} brutto / ${esc(jm || "")}${c.wysylka_brutto ? " + wysyłka " + zl(c.wysylka_brutto) : ""} (sprawdzono ${esc(String(c.sprawdzono).slice(0, 10))})">🌐 ${Math.abs(r).toLocaleString("pl-PL", { maximumFractionDigits: 0 })}% taniej</em>`; };
const cnZnacznik = (pdId, jm) => { const t = cnTrendPd(pdId); if (!t) return "";
  return `<em class="trend ${t.zm > 0 ? "gora" : "dol"}" title="Poprzednio ${zl(t.poprz)} netto / ${esc(jm || "")} (${esc(t.data)})">${t.zm > 0 ? "▲" : "▼"} ${Math.abs(t.zm).toLocaleString("pl-PL", { maximumFractionDigits: 1 })}%</em>`; };
const cnDost = id => (CN.dost.find(d => String(d.id) === String(id)) || {}).nazwa || "dostawca nr " + id;
const cnKatN = id => (CN.kat.find(k => String(k.id) === String(id)) || {}).nazwa || "";
const cnPd = id => CN.pd.find(x => String(x.id) === String(id));
const cnProd = id => CN.prod.find(x => String(x.id) === String(id));
const cnAkt = pdId => CN.akt.find(a => String(a.pd_id) === String(pdId));
// najtansza aktualna cena produktu w jednostce bazowej (po przeliczniku) - tak samo liczy koszt_produktu() w bazie
const cnNajlepsza = pid => CN.akt.filter(a => String(a.produkt_id) === String(pid)).sort((a, b) => Number(a.cena_jm_bazowa) - Number(b.cena_jm_bazowa))[0];
const cnOczekujace = () => CN.wn.filter(w => w.status === "oczekuje" && new Date(w.wygasa) > new Date());

function cennik() {
  if (!CN) return `<div class="ladowanie">Pobieranie cennika…</div>`;
  const ocz = cnOczekujace().length;
  const zakl = [["produkty", "Produkty"], ["dostawcy", "Dostawcy"], ["wnioski", "Zmiany cen" + (ocz ? ` (${ocz})` : "")]];
  const przycisk = cnZakl === "dostawcy" ? `<button class="btn p" data-cn-nowy-dost ${aal2() ? "" : "disabled title=\"Wymaga kodu MFA\""}>+ Dostawca</button>`
    : cnZakl === "produkty" ? `<button class="btn p" data-cn-nowy-prod ${aal2() ? "" : "disabled title=\"Wymaga kodu MFA\""}>+ Produkt</button>` : "";
  const bezCeny = CN.prod.filter(p => p.aktywny && !cnNajlepsza(p.id)).length, stare = CN.prod.filter(p => { const n = cnNajlepsza(p.id); return n && n.wiek_dni > 90; }).length;
  return `${pasekMfa()}<div class="head"><div><h1>Cennik</h1><p>${CN.prod.length} produktów · ${CN.dost.length} dostawców · ceny zakupu netto i brutto${(() => { const t = CN.prod.filter(p => cnNetTaniej(p.id)).length; return t ? ` · <a href="#cennik" data-cn-net-filtr style="color:var(--cu2);font-weight:600">🌐 ${t} taniej w internecie</a>` : ""; })()}</p></div>${przycisk}</div>
  <div class="figs"><div class="card fig1 hero"><span>Produkty z ceną</span><b>${CN.prod.length - bezCeny}</b><small>z ${CN.prod.length} w kartotece</small></div>
   <div class="card fig1"><span>Bez ceny zakupu</span><b style="color:${bezCeny ? "var(--warn)" : "inherit"}">${bezCeny}</b><small>${bezCeny ? "oferta pokaże „brak kosztu”" : "wszystko wycenione"}</small></div>
   <div class="card fig1"><span>Zmiany do decyzji</span><b style="color:${ocz ? "var(--warn)" : "inherit"}">${ocz}</b><small>${stare ? stare + " cen starszych niż 90 dni" : "ceny aktualne"}</small></div></div>
  <div class="bar"><div class="seg" role="group" aria-label="Widok cennika">${zakl.map(([v, t]) => `<button data-cn-zakl="${v}" aria-pressed="${cnZakl === v}">${t}</button>`).join("")}</div><button class="btn" data-odswiez>Odśwież</button></div>
  ${cnZakl === "dostawcy" ? cnListaDostawcow() : cnZakl === "wnioski" ? cnListaWnioskow() : cnListaProduktow()}
  <p class="note" style="margin-top:12px">${UWAGA_DANE}Ceny zakupu nie są nadpisywane: każda nowa cena dopisuje się do historii, a oferty liczą koszt z najtańszej aktualnej ceny.</p>`;
}
function cnListaProduktow() {
  const q = cnSzukaj.trim();
  const zKat = CN.prod.filter(p => (!cnKat || String(p.kategoria_id) === cnKat) && (!cnTrend || (() => { const n = cnNajlepsza(p.id), t = n && cnTrendPd(n.pd_id); return cnTrend === "net" ? cnNetTaniej(p.id) : t && (cnTrend === "gora" ? t.zm > 0 : t.zm < 0); })()));
  // madra wyszukiwarka (wyszukiwarka.js): 4-drogowy = 4D, 1" = 1 cal, piec = kociol, poczatki slow, literowki
  const wynikSz = HSzukaj.filtruj(zKat, q, p => [p.nazwa, p.producent, p.ean, cnKatN(p.kategoria_id), ...CN.pd.filter(x => String(x.produkt_id) === String(p.id)).map(x => x.kod_dostawcy + " " + x.nazwa_u_dostawcy)].join(" "));
  const podobne = !wynikSz.trafione.length && wynikSz.podobne.length, lista = podobne ? wynikSz.podobne.slice(0, 60) : wynikSz.trafione;
  return `<div class="bar"><label class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input id="cn-szukaj" type="search" placeholder="Szukaj: nazwa, kod hurtowni, producent…" value="${esc(cnSzukaj)}" aria-label="Szukaj produktu"></label>
   <select id="cn-kat" aria-label="Kategoria" class="sel"><option value="">Wszystkie kategorie</option>${CN.kat.map(k => `<option value="${esc(k.id)}" ${cnKat === String(k.id) ? "selected" : ""}>${esc(k.nazwa)}</option>`).join("")}</select>
   <select id="cn-trend" aria-label="Zmiana ceny" class="sel"><option value="">Wszystkie ceny</option><option value="gora" ${cnTrend === "gora" ? "selected" : ""}>▲ Podrożały</option><option value="dol" ${cnTrend === "dol" ? "selected" : ""}>▼ Potaniały</option><option value="net" ${cnTrend === "net" ? "selected" : ""}>🌐 Taniej w internecie</option></select></div>
  ${podobne ? `<p class="note" style="margin:0 0 10px">Nie ma dokładnie „${esc(q)}” – pokazuję najbardziej podobne.</p>` : ""}
  <div class="card list"><div class="lh lh-cn lh-cnp"><span>Produkt</span><span>Najtańszy dostawca</span><span>Data ceny</span><span>Netto</span><span>Brutto (23%)</span></div>
  ${lista.map(p => { const n = cnNajlepsza(p.id);
    return `<button class="row row-cn row-cnp" data-cn-prod="${esc(p.id)}"><span class="who"><b>${esc(bezFikc(p.nazwa))}</b><small>${esc([cnKatN(p.kategoria_id), RODZ_PROD[p.rodzaj], p.producent].filter(Boolean).join(" · "))}${p.aktywny ? "" : " · nieaktywny"}</small></span>
     <span class="c">${n ? esc(bezFikc(cnDost(n.dostawca_id))) : "–"}</span>
     <span class="tag ${!n || n.wiek_dni > 90 ? "n" : ""}">${!n ? "brak ceny" : n.wiek_dni > 90 ? n.wiek_dni + " dni" : esc(n.data_ceny)}</span>
     <span class="kw">${n ? cena4(n.cena_jm_bazowa) + `<small> / ${esc(p.jm_bazowa)}</small>` + cnZnacznik(n.pd_id, (cnPd(n.pd_id) || {}).jm_dostawcy) : "–"}</span>
     <span class="kw kw-b">${n ? cena4(brutto(n.cena_jm_bazowa)) + `<small> / ${esc(p.jm_bazowa)}</small>` + cnNetZnacznik(p.id, p.jm_bazowa) : "–"}</span></button>`; }).join("") || `<div class="empty">${q ? "Nic nie znaleziono dla „" + esc(cnSzukaj) + "”." : "Brak produktów."}</div>`}</div>`;
}
// licznik: produkty kupione u dostawcy na fakturach KSeF (produkt od kilku dostawcow liczy sie u kazdego); w podpowiedzi szczegoly
function cnDostLicznik(d) {
  const z = CN.zak && CN.zak[d.id], wCenniku = CN.pd.filter(x => String(x.dostawca_id) === String(d.id)).length;
  if (!z) return `<span class="kw">${wCenniku} prod.</span>`;
  const n = Number(z.produktow_z_faktur || 0), reczne = Math.max(0, Number(z.produktow_w_cenniku || 0) - n);
  const opis = `Faktur KSeF: ${z.faktur}, pozycji: ${z.pozycji}, produktów z faktur: ${n}` + (reczne ? `, dodanych ręcznie/z cennika: ${reczne}` : "")
    + (Number(z.faktur_bez_pozycji) ? `, faktur czekających na pozycje: ${z.faktur_bez_pozycji}` : "") + (z.ostatnia_faktura ? `, ostatnia faktura: ${z.ostatnia_faktura}` : "");
  return `<span class="kw" title="${esc(opis)}">${n} prod.<small class="dl">${z.faktur} fakt.${reczne ? ` · +${reczne} z cennika` : ""}${Number(z.faktur_bez_pozycji) ? ` · ⚠ ${z.faktur_bez_pozycji} bez poz.` : ""}</small></span>`;
}
function cnListaDostawcow() {
  return `<div class="card list"><div class="lh lh-cn"><span>Dostawca</span><span>NIP</span><span>Status</span><span>Produkty</span></div>
  ${CN.dost.map(d => `<button class="row row-cn" data-cn-dost="${esc(d.id)}"><span class="who"><b>${esc(bezFikc(d.nazwa))}</b><small>rabat domyślny ${liczba(d.rabat_domyslny_proc || 0)}%</small></span>
   <span class="c">${esc(d.nip || "–")}</span><span class="tag ${d.aktywny ? "" : "n"}">${d.aktywny ? "aktywny" : "nieaktywny"}</span>${cnDostLicznik(d)}</button>`).join("") || `<div class="empty">Brak dostawców.</div>`}</div>`;
}
function cnOpisWniosku(w) {
  const pd = cnPd(w.dane_po && w.dane_po.pd_id) || {}, p = cnProd(pd.produkt_id) || {};
  const stara = w.dane_przed && w.dane_przed.cena_netto, nowa = w.dane_po && w.dane_po.cena_netto;
  const zm = stara ? (100 * (Number(nowa) - Number(stara)) / Number(stara)) : null;
  return { produkt: bezFikc(p.nazwa || "produkt?"), dost: pd.dostawca_id ? bezFikc(cnDost(pd.dostawca_id)) : "", jm: pd.jm_dostawcy || "", stara, nowa, zm };
}
function cnListaWnioskow() {
  const ocz = cnOczekujace(), pozost = CN.wn.filter(w => !ocz.includes(w)).slice(0, 15);
  const wiersz = (w, akcje) => { const o = cnOpisWniosku(w);
    return `<div class="row row-wn"><span class="who"><b>${esc(o.produkt)}</b><small>${esc(o.dost)} · zgłosił ${esc(w.zglosil || "?")} · ${esc(data(w.utworzono))}${w.dane_po && w.dane_po.zrodlo ? " · " + esc(ZRODLO[w.dane_po.zrodlo] || w.dane_po.zrodlo) : ""}</small>
     ${w.uzasadnienie ? `<small>${esc(w.uzasadnienie)}</small>` : ""}${!akcje && w.komentarz ? `<small>Komentarz: ${esc(w.komentarz)}</small>` : ""}</span>
     <span class="kw">${o.stara != null ? `<s>${zl(o.stara)}</s> → ` : ""}${zl(o.nowa)}<small> netto / ${esc(o.jm)}</small><small class="brutto">${zl(brutto(o.nowa))} brutto</small>${o.zm != null ? `<small class="${Math.abs(o.zm) > 30 ? "ostrz" : ""}">${o.zm > 0 ? "+" : ""}${o.zm.toFixed(1)}%</small>` : ""}</span>
     ${akcje ? `<span class="akcje"><button class="btn" data-cn-odrzuc="${esc(w.id)}" ${aal2() ? "" : "disabled"}>Odrzuć</button><button class="btn p" data-cn-zatw="${esc(w.id)}" ${aal2() ? "" : "disabled title=\"Wymaga kodu MFA\""}>Zatwierdź</button></span>`
       : `<span class="tag ${w.status === "zatwierdzony" ? "" : "n"}">${esc(w.status === "oczekuje" ? "wygasł" : w.status)}</span>`}</div>`; };
  return `<h2 class="sek">Do decyzji</h2><div class="card list">${ocz.map(w => wiersz(w, true)).join("") || `<div class="empty">Brak zgłoszonych zmian cen. Zgłoszenia od ChatGPT/MCP pojawią się tutaj.</div>`}</div>
  <h2 class="sek">Ostatnie decyzje</h2><div class="card list">${pozost.map(w => wiersz(w, false)).join("") || `<div class="empty">Jeszcze nic.</div>`}</div>`;
}

// ---------------------------------------------------------------- karta produktu: dostawcy, aktualne ceny, historia
async function cnOtworzProdukt(id) {
  cnProdukt = id; const p = cnProd(id); if (!p) return;
  const pds = CN.pd.filter(x => String(x.produkt_id) === String(id));
  try { for (const x of pds) if (!cnHist[x.id]) cnHist[x.id] = (await zapytanie(`/rest/v1/ceny_zakupu?select=id,data_ceny,cena_netto,zrodlo,zatwierdzil,zatwierdzono_at&produkt_dostawcy_id=eq.${encodeURIComponent(x.id)}`) || [])
      .sort((a, b) => String(b.data_ceny).localeCompare(String(a.data_ceny)) || Number(b.id) - Number(a.id)); }
  catch (e) { return pokaz(e.message); }
  const n = cnNajlepsza(id), ed = aal2() ? "" : "disabled title=\"Wymaga kodu MFA\"";
  const blok = x => { const h = cnHist[x.id] || [], a = cnAkt(x.id);
    return `<div class="pd-blok"><div class="pd-gl"><div><b>${esc(bezFikc(cnDost(x.dostawca_id)))}</b>${n && String(n.pd_id) === String(x.id) ? ` <span class="tag">najtańszy</span>` : ""}
      <small>kod ${esc(x.kod_dostawcy)} · ${esc(x.nazwa_u_dostawcy)}${Number(x.przelicznik) !== 1 || x.jm_dostawcy !== p.jm_bazowa ? ` · 1 ${esc(x.jm_dostawcy)} = ${liczba(x.przelicznik)} ${esc(p.jm_bazowa)}` : ""}</small></div>
      <button class="btn" data-cn-cena="${esc(x.id)}" ${ed}>Nowa cena</button></div>
      ${a ? `<p class="pd-akt">${zl(a.cena_jm_dostawcy)} netto ${cnZnacznik(x.id, x.jm_dostawcy)} · ${zl(brutto(a.cena_jm_dostawcy))} brutto / ${esc(x.jm_dostawcy)}${Number(x.przelicznik) !== 1 ? ` · ${cena4(a.cena_jm_bazowa)} netto / ${esc(p.jm_bazowa)}` : ""} <small>od ${esc(a.data_ceny)}</small></p>` : `<p class="pd-akt" style="color:var(--warn)">Brak ceny zakupu</p>`}
      ${h.length ? `<table class="hist"><thead><tr><th>Data</th><th>Netto</th><th>Brutto</th><th>Zmiana</th><th>Źródło</th><th>Zatwierdził</th></tr></thead><tbody>${h.map((c, i) => { const pop = h[i + 1], zm = pop && Number(pop.cena_netto) ? 100 * (Number(c.cena_netto) - Number(pop.cena_netto)) / Number(pop.cena_netto) : null;
        return `<tr><td>${esc(c.data_ceny)}</td><td>${zl(c.cena_netto)}</td><td>${zl(brutto(c.cena_netto))}</td><td>${zm == null ? "–" : (zm > 0 ? "+" : "") + zm.toFixed(1) + "%"}</td><td>${esc(ZRODLO[c.zrodlo] || c.zrodlo)}</td><td>${esc(c.zatwierdzil || "–")}</td></tr>`; }).join("")}</tbody></table>` : ""}</div>`; };
  otworz(bezFikc(p.nazwa), `<dl class="dl"><dt>Kategoria</dt><dd>${esc(cnKatN(p.kategoria_id) || "–")}</dd><dt>Rodzaj</dt><dd>${esc(RODZ_PROD[p.rodzaj] || p.rodzaj)}${p.grupa_urzadzen ? " · " + esc(GRUPY[p.grupa_urzadzen]) : ""}</dd><dt>Jednostka</dt><dd>${esc(p.jm_bazowa)}</dd>
     ${p.producent ? `<dt>Producent</dt><dd>${esc(p.producent)}</dd>` : ""}${p.ean ? `<dt>EAN</dt><dd>${esc(p.ean)}</dd>` : ""}<dt>Koszt do ofert</dt><dd>${n ? cena4(n.cena_jm_bazowa) + " netto · " + cena4(brutto(n.cena_jm_bazowa)) + " brutto / " + esc(p.jm_bazowa) : "brak – oferta pokaże „brak kosztu”"}</dd>
     <dt>W ofertach</dt><dd>${p.czy_do_ofert && p.aktywny ? "tak" : "nie"}</dd></dl>
   <h3 class="pd-h">Dostawcy i historia cen</h3>${pds.map(blok).join("") || `<p class="note">Produkt nie ma jeszcze dostawcy. Dodaj dostawcę z kodem hurtowni, potem cenę.</p>`}
   ${cnNetSekcja(p, n)}`,
   `<button class="btn" data-cn-edytuj-prod="${esc(p.id)}" ${ed} style="margin-right:auto">Edytuj produkt</button><button class="btn" data-cn-dodaj-pd="${esc(p.id)}" ${ed}>+ Dostawca</button><button class="btn p" data-close>Zamknij</button>`);
}

// ---------------------------------------------------------------- ceny w sklepach internetowych (karta produktu)
function cnNetSekcja(p, n) {
  const l = ((CN.net && CN.net[p.id]) || []).slice().sort((a, b) => cnNetJm(a) - cnNetJm(b)), ed = aal2() ? "" : "disabled title=\"Wymaga kodu MFA\"";
  const zak = n ? brutto(n.cena_jm_bazowa) : null;
  return `<h3 class="pd-h">Ceny w internecie</h3>${l.length ? `<div class="net-lista">${l.map(c => { const j = cnNetJm(c), r = zak ? 100 * (j - zak) / zak : null;
    return `<div class="net-w"><div><a class="lnk" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(c.sklep)} ↗</a>${c.pewnosc === "prawdopodobne" ? ` <span class="tag n" title="${esc(c.uwagi || "odpowiednik, nie ten sam model")}">odpowiednik</span>` : ""}${c.dostepny === false ? ` <span class="tag n">niedostępny</span>` : ""}
      <small>${esc(c.nazwa_w_sklepie || "")}${c.uwagi ? " · " + esc(c.uwagi) : ""}</small>
      <small>sprawdzono ${esc(String(c.sprawdzono).slice(0, 10))} · ${c.zrodlo === "bot" ? "dodał bot" : c.zrodlo === "recznie" ? "dodano ręcznie" : "automat"}${c.cena_poprzednia_brutto ? ` · wcześniej ${zl(c.cena_poprzednia_brutto)}` : ""}</small>
      ${c.blad ? `<small class="ostrz">⚠ ${esc(c.blad)}</small>` : ""}</div>
     <div class="net-c"><b>${zl(c.cena_brutto)}</b><small>brutto${Number(c.ilosc_jm) !== 1 ? ` za ${liczba(c.ilosc_jm)} ${esc(p.jm_bazowa)} · ${cena4(j)} / ${esc(p.jm_bazowa)}` : ""}</small>${c.wysylka_brutto ? `<small>+ wysyłka ${zl(c.wysylka_brutto)}</small>` : ""}
      ${r != null ? `<em class="trend ${r <= -NET_PROG ? "net" : r < 0 ? "dol" : "gora"}">${r < 0 ? "taniej" : "drożej"} o ${Math.abs(r).toLocaleString("pl-PL", { maximumFractionDigits: 1 })}%</em>` : ""}
      <button class="btn lnk-btn" data-cn-net-usun="${esc(c.id)}" ${ed}>Usuń</button></div></div>`; }).join("")}</div>
     <p class="note">Porównanie brutto z ceną zakupu brutto${zak ? ` (${zl(zak)} / ${esc(p.jm_bazowa)})` : ""}, bez kosztu wysyłki. Automat odświeża ceny co noc.</p>`
   : `<p class="note">Brak cen z internetu. Poproś bota w Claude: „sprawdź ceny w internecie dla ${esc(bezFikc(p.nazwa))}” albo dodaj link ręcznie.</p>`}
   <p><button class="btn" data-cn-net-dodaj="${esc(p.id)}" ${ed}>+ Link ze sklepu</button></p>`;
}
function cnFormNet(pid) {
  const p = cnProd(pid);
  otworz("Cena w sklepie internetowym", `<form class="fl" id="form-net" novalidate><p class="info" style="margin:0"><b>${esc(bezFikc(p.nazwa))}</b> · jednostka w cenniku: ${esc(p.jm_bazowa)}</p>
   <label>Link do strony produktu w sklepie *<input id="n-url" type="url" inputmode="url" placeholder="https://sklep.pl/produkt/..."></label>
   <div class="g2"><label>Cena brutto ze strony *<input id="n-cena" type="number" inputmode="decimal" min="0" step="0.01"></label>
   <label>Ile ${esc(p.jm_bazowa)} w tej ofercie<input id="n-ilosc" type="number" inputmode="decimal" min="0" step="0.001" value="1"></label></div>
   <label>Wysyłka brutto (opcjonalnie)<input id="n-wys" type="number" inputmode="decimal" min="0" step="0.01"></label>
   <p class="err" id="blad" hidden></p></form>`, `<button class="btn" data-close>Anuluj</button><button class="btn p" id="n-ok">Zapisz</button>`);
  $("#n-ok").onclick = async () => {
    const b = $("#blad"), url = $("#n-url").value.trim(), cena = Number($("#n-cena").value), il = Number($("#n-ilosc").value || 1), bt = $("#n-ok");
    const bl = []; if (!/^https:\/\/[^\s/]+\.[^\s/]+\/\S*$/.test(url)) bl.push("Podaj link https:// do strony produktu."); if (!(cena > 0)) bl.push("Podaj cenę brutto."); if (!(il > 0)) bl.push("Ilość musi być większa od zera.");
    if (bl.length) { b.textContent = bl.join(" "); b.hidden = false; return; }
    bt.disabled = true; bt.textContent = "Zapisywanie…";
    try {
      const w = await zapytanie("/rest/v1/ceny_internetowe?select=id", { metoda: "POST", body: { produkt_id: Number(pid), url, sklep: new URL(url).hostname, cena_brutto: cena, ilosc_jm: il,
        wysylka_brutto: $("#n-wys").value === "" ? null : Number($("#n-wys").value), zrodlo: "recznie", pewnosc: "pewne" }, naglowki: { Prefer: "return=representation" } });
      if (!Array.isArray(w) || !w.length) throw new Error("Baza nie zapisała ceny (brak uprawnień). Potrzebny jest kod MFA.");
      await pobierzCennik(); rysuj(); cnOtworzProdukt(pid); pokaz("Zapisano cenę ze sklepu. Automat będzie ją odświeżał co noc.");
    } catch (er) { b.textContent = /duplicate|409/.test(er.message) ? "Ten link jest już zapisany dla tego produktu." : er.message; b.hidden = false; bt.disabled = false; bt.textContent = "Zapisz"; }
  };
}
async function cnNetUsun(x) {
  if (x.dataset.pewne !== "1") { x.dataset.pewne = "1"; x.textContent = "Na pewno?"; return; }
  x.disabled = true;
  try {
    const w = await zapytanie(`/rest/v1/ceny_internetowe?id=eq.${encodeURIComponent(x.dataset.cnNetUsun)}&select=id`, { metoda: "DELETE", naglowki: { Prefer: "return=representation" } });
    if (!Array.isArray(w) || w.length !== 1) throw new Error("Baza nie usunęła linku (brak uprawnień).");
    const pid = cnProdukt; await pobierzCennik(); rysuj(); cnOtworzProdukt(pid); pokaz("Usunięto link ze sklepu.");
  } catch (er) { pokaz(er.message); x.disabled = false; }
}

// ---------------------------------------------------------------- nowa cena: wniosek + od razu zatwierdzenie (Marek z MFA)
function cnFormCeny(pdId) {
  const x = cnPd(pdId), p = cnProd(x.produkt_id), a = cnAkt(pdId);
  otworz("Nowa cena zakupu", `<form class="fl" id="form-cn" novalidate><p class="info" style="margin:0"><b>${esc(bezFikc(p.nazwa))}</b><br>${esc(bezFikc(cnDost(x.dostawca_id)))} · kod ${esc(x.kod_dostawcy)}<br>Obecnie: ${a ? zl(a.cena_jm_dostawcy) + " / " + esc(x.jm_dostawcy) + " (od " + esc(a.data_ceny) + ")" : "brak ceny"}</p>
   <div class="g2"><label>Cena netto po rabacie za 1 ${esc(x.jm_dostawcy)} *<input id="c-cena" type="number" inputmode="decimal" min="0" step="0.01"><small id="c-brutto" class="brutto">brutto: –</small></label>
   <label>Data ceny *<input id="c-data" type="date" value="${dzis()}" max="${dzis()}"></label></div>
   <label>Źródło *<select id="c-zrodlo">${Object.entries(ZRODLO).map(([v, t]) => `<option value="${v}" ${v === "faktura" ? "selected" : ""}>${t}</option>`).join("")}</select></label>
   <label>Uzasadnienie / nr faktury<input id="c-uz" placeholder="np. FV 123/12/2026"></label>
   <label class="chk"><input id="c-od-razu" type="checkbox" checked><span>Zatwierdź od razu (inaczej trafi do „Zmiany cen” do decyzji)</span></label>
   <p class="err" id="blad" hidden></p></form>`,
   `<button class="btn" data-close>Anuluj</button><button class="btn p" id="c-ok">Zapisz cenę</button>`);
  let potw = false;
  $("#c-cena").oninput = () => { const v = $("#c-cena").value; $("#c-brutto").textContent = "brutto (VAT " + VAT_ZAKUPU + "%): " + (v === "" ? "–" : zl(brutto(v))); };
  $("#c-ok").onclick = async () => {
    const b = $("#blad"), cena = Number($("#c-cena").value), d = $("#c-data").value, bt = $("#c-ok");
    const bl = []; if (!($("#c-cena").value !== "" && cena >= 0)) bl.push("Podaj cenę."); if (!d) bl.push("Podaj datę."); else if (d > dzis()) bl.push("Data nie może być z przyszłości.");
    if (bl.length) { b.textContent = bl.join(" "); b.hidden = false; return; }
    if (a && !potw && Math.abs(cena - Number(a.cena_jm_dostawcy)) / Number(a.cena_jm_dostawcy || 1) > 0.3) {
      potw = true; b.textContent = `Zmiana o ${(100 * (cena - Number(a.cena_jm_dostawcy)) / Number(a.cena_jm_dostawcy)).toFixed(0)}% – sprawdź jednostkę (${x.jm_dostawcy}). Kliknij ponownie, aby zapisać.`; b.hidden = false; return; }
    bt.disabled = true; bt.textContent = "Zapisywanie…";
    try {
      const id = await zapytanie("/rest/v1/rpc/zglos_zmiane_ceny", { metoda: "POST", body: { p_pd_id: Number(pdId), p_cena: cena, p_data: d, p_zrodlo: $("#c-zrodlo").value, p_uzasadnienie: $("#c-uz").value.trim() || null } });
      if ($("#c-od-razu").checked) await zapytanie("/rest/v1/rpc/zatwierdz_wniosek", { metoda: "POST", body: { p_wniosek_id: Number(id), p_komentarz: "zatwierdzone przy wpisie w panelu" } });
      await pobierzCennik(); PROD = null; rysuj();
      pokaz($("#c-od-razu").checked ? "Zapisano nową cenę w bazie." : "Zgłoszono zmianę ceny do decyzji.");
      await cnOtworzProdukt(p.id);
    } catch (e) { b.textContent = e.message; b.hidden = false; bt.disabled = false; bt.textContent = "Zapisz cenę"; }
  };
}
async function cnDecyzja(id, zatw) {
  if (zatw) {
    try { await zapytanie("/rest/v1/rpc/zatwierdz_wniosek", { metoda: "POST", body: { p_wniosek_id: Number(id), p_komentarz: null } }); await pobierzCennik(); PROD = null; rysuj(); pokaz("Zatwierdzono – cena dopisana do historii."); }
    catch (e) { pokaz(e.message); }
    return;
  }
  otworz("Odrzucić zmianę ceny?", `<form class="fl" novalidate><label>Powód *<input id="w-kom" placeholder="np. zła jednostka, cena z promocji"></label><p class="err" id="blad" hidden></p></form>`,
   `<button class="btn" data-close>Anuluj</button><button class="btn p" id="w-ok">Odrzuć</button>`);
  $("#w-ok").onclick = async () => { const k = $("#w-kom").value.trim(), b = $("#blad");
    if (k.length < 3) { b.textContent = "Podaj powód."; b.hidden = false; return; }
    try { await zapytanie("/rest/v1/rpc/odrzuc_wniosek", { metoda: "POST", body: { p_wniosek_id: Number(id), p_komentarz: k } }); await pobierzCennik(); zamknij(); rysuj(); pokaz("Odrzucono zmianę ceny."); }
    catch (e) { b.textContent = e.message; b.hidden = false; } };
}

// ---------------------------------------------------------------- produkt, dostawca, powiazanie z hurtownia
async function cnPatch(tab, id, zm) {
  const w = await zapytanie(`/rest/v1/${tab}?id=eq.${encodeURIComponent(id)}&select=id`, { metoda: "PATCH", body: zm, naglowki: { Prefer: "return=representation" } });
  if (!Array.isArray(w) || w.length !== 1) throw new Error("Baza nie zapisała zmiany (brak uprawnień). Do zapisu potrzebny jest kod MFA.");
}
function cnFormProduktu(p) {
  const nowy = !p; p = p || { rodzaj: "material", jm_bazowa: "szt", aktywny: true, czy_do_ofert: true };
  otworz(nowy ? "Nowy produkt" : "Edytuj produkt", `<form class="fl" id="form-pr" novalidate>
   <label>Nazwa *<input id="r-nazwa" value="${esc(p.nazwa || "")}" autocomplete="off"></label>
   <div class="g2"><label>Kategoria<select id="r-kat"><option value="">— brak —</option>${CN.kat.map(k => `<option value="${esc(k.id)}" ${String(p.kategoria_id) === String(k.id) ? "selected" : ""}>${esc(k.nazwa)}</option>`).join("")}</select></label>
   <label>Jednostka *<select id="r-jm">${CN.jm.map(j => `<option value="${esc(j.kod)}" ${p.jm_bazowa === j.kod ? "selected" : ""}>${esc(j.kod)} – ${esc(j.opis)}</option>`).join("")}</select></label></div>
   <div class="g2"><label>Rodzaj<select id="r-rodzaj">${Object.entries(RODZ_PROD).map(([v, t]) => `<option value="${v}" ${p.rodzaj === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
   <label id="r-grupa-w">Grupa urządzeń<select id="r-grupa"><option value="">— brak —</option>${Object.entries(GRUPY).map(([v, t]) => `<option value="${v}" ${p.grupa_urzadzen === v ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>
   <div class="g2"><label>Producent<input id="r-prod" value="${esc(p.producent || "")}"></label><label>EAN<input id="r-ean" inputmode="numeric" value="${esc(p.ean || "")}"></label></div>
   <label class="chk"><input id="r-oferty" type="checkbox" ${p.czy_do_ofert ? "checked" : ""}><span>Dostępny w ofertach</span></label>
   <label class="chk"><input id="r-akt" type="checkbox" ${p.aktywny ? "checked" : ""}><span>Aktywny</span></label>
   <p class="err" id="blad" hidden></p></form>`,
   `<button class="btn" data-close>Anuluj</button><button class="btn p" id="r-ok">${nowy ? "Dodaj produkt" : "Zapisz zmiany"}</button>`);
  const gr = () => { $("#r-grupa-w").hidden = $("#r-rodzaj").value !== "urzadzenie"; }; gr(); $("#r-rodzaj").onchange = gr;
  $("#r-ok").onclick = async () => {
    const v = id => $("#" + id).value.trim(), b = $("#blad"), bt = $("#r-ok");
    const r = { nazwa: v("r-nazwa"), kategoria_id: v("r-kat") ? Number(v("r-kat")) : null, jm_bazowa: v("r-jm"), rodzaj: v("r-rodzaj"),
      grupa_urzadzen: v("r-rodzaj") === "urzadzenie" ? (v("r-grupa") || null) : null, producent: v("r-prod") || null, ean: v("r-ean") || null, czy_do_ofert: $("#r-oferty").checked, aktywny: $("#r-akt").checked };
    if (r.nazwa.length < 3) { b.textContent = "Podaj nazwę produktu."; b.hidden = false; return; }
    bt.disabled = true; bt.textContent = "Zapisywanie…";
    try {
      if (nowy) await zapytanie("/rest/v1/produkty", { metoda: "POST", body: r, naglowki: { Prefer: "return=minimal" } }); else await cnPatch("produkty", p.id, r);
      await pobierzCennik(); PROD = null; rysuj();
      const nw = nowy ? CN.prod.filter(x => x.nazwa === r.nazwa).sort((a, c) => Number(c.id) - Number(a.id))[0] : cnProd(p.id);
      pokaz(nowy ? "Dodano produkt. Dodaj dostawcę i cenę." : "Zapisano produkt.");
      if (nw) await cnOtworzProdukt(nw.id); else zamknij();
    } catch (e) { b.textContent = e.message; b.hidden = false; bt.disabled = false; bt.textContent = nowy ? "Dodaj produkt" : "Zapisz zmiany"; }
  };
}
function cnFormPowiazania(produktId) {
  const p = cnProd(produktId), zajete = CN.pd.filter(x => String(x.produkt_id) === String(produktId)).map(x => String(x.dostawca_id));
  const dost = CN.dost.filter(d => d.aktywny && !zajete.includes(String(d.id)));
  otworz("Dostawca produktu", `<form class="fl" id="form-pd" novalidate><p class="info" style="margin:0"><b>${esc(bezFikc(p.nazwa))}</b> · jednostka ${esc(p.jm_bazowa)}</p>
   <label>Dostawca *<select id="d-dost">${dost.map(d => `<option value="${esc(d.id)}">${esc(bezFikc(d.nazwa))}</option>`).join("")}</select></label>
   <div class="g2"><label>Kod u dostawcy *<input id="d-kod" autocomplete="off"></label><label>Jednostka u dostawcy *<select id="d-jm">${CN.jm.map(j => `<option value="${esc(j.kod)}" ${p.jm_bazowa === j.kod ? "selected" : ""}>${esc(j.kod)} – ${esc(j.opis)}</option>`).join("")}</select></label></div>
   <label>Nazwa u dostawcy *<input id="d-naz" value="${esc(bezFikc(p.nazwa))}"></label>
   <label>Ile ${esc(p.jm_bazowa)} w 1 jednostce dostawcy *<input id="d-prz" type="number" inputmode="decimal" min="0.0001" step="any" value="1"></label>
   <p class="note" style="margin:0">Np. rura sprzedawana w sztangach 4 m, a w ofercie w metrach: jednostka dostawcy „szt”, przelicznik 4.</p>
   <p class="err" id="blad" hidden></p></form>`,
   `<button class="btn" data-close>Anuluj</button><button class="btn p" id="d-ok" ${dost.length ? "" : "disabled"}>Dodaj</button>`);
  if (!dost.length) { $("#blad").textContent = "Wszyscy aktywni dostawcy są już przypisani. Dodaj nowego dostawcę w zakładce Dostawcy."; $("#blad").hidden = false; }
  $("#d-ok").onclick = async () => {
    const v = id => $("#" + id).value.trim(), b = $("#blad"), bt = $("#d-ok");
    const r = { produkt_id: Number(produktId), dostawca_id: Number(v("d-dost")), kod_dostawcy: v("d-kod"), nazwa_u_dostawcy: v("d-naz"), jm_dostawcy: v("d-jm"), przelicznik: Number(v("d-prz")) };
    const bl = []; if (!r.kod_dostawcy) bl.push("Podaj kod u dostawcy."); if (r.nazwa_u_dostawcy.length < 2) bl.push("Podaj nazwę u dostawcy."); if (!(r.przelicznik > 0)) bl.push("Przelicznik musi być większy od zera.");
    if (bl.length) { b.textContent = bl.join(" "); b.hidden = false; return; }
    bt.disabled = true; bt.textContent = "Zapisywanie…";
    try { await zapytanie("/rest/v1/produkty_dostawcow", { metoda: "POST", body: r, naglowki: { Prefer: "return=minimal" } });
      await pobierzCennik(); rysuj(); pokaz("Dodano dostawcę. Wpisz teraz cenę."); await cnOtworzProdukt(produktId); }
    catch (e) { b.textContent = e.status === 409 ? "Ten kod jest już przypisany u tego dostawcy." : e.message; b.hidden = false; bt.disabled = false; bt.textContent = "Dodaj"; }
  };
}
// ---------------------------------------------------------------- karta dostawcy: co od niego kupilem (produkty i faktury)
async function cnOtworzDostawce(id) {
  const d = CN.dost.find(x => String(x.id) === String(id)); if (!d) return;
  let fa = [], poz = [];
  try {
    fa = (await zapytanie(`/rest/v1/faktury_zakupowe?select=id,numer,data,suma_netto,numer_ksef&dostawca_id=eq.${encodeURIComponent(id)}&order=data.desc`)) || [];
    if (fa.length) poz = (await zapytanie(`/rest/v1/faktury_pozycje?select=faktura_id,dopasowany_pd_id,ilosc,jm,cena_netto,wartosc_netto&faktura_id=in.(${fa.map(f => Number(f.id)).join(",")})`)) || [];
  } catch (e) { return pokaz(e.message); }
  const dataF = Object.fromEntries(fa.map(f => [f.id, f.data]));
  const zakupy = {};   // pd_id -> { ile faktur, ilosc, wartosc, ostatnio }
  for (const p of poz) { if (!p.dopasowany_pd_id) continue; const z = zakupy[p.dopasowany_pd_id] ||= { n: 0, ilosc: 0, wart: 0, ost: "" };
    z.n++; z.ilosc += Number(p.ilosc) || 0; z.wart += Number(p.wartosc_netto) || 0; if ((dataF[p.faktura_id] || "") > z.ost) z.ost = dataF[p.faktura_id]; }
  const pds = CN.pd.filter(x => String(x.dostawca_id) === String(id)).map(x => ({ x, p: cnProd(x.produkt_id) || {}, a: cnAkt(x.id), z: zakupy[x.id] }))
    .sort((u, w) => String((w.z && w.z.ost) || "").localeCompare(String((u.z && u.z.ost) || "")) || String(u.p.nazwa).localeCompare(String(w.p.nazwa), "pl"));
  const suma = fa.reduce((t, f) => t + (Number(f.suma_netto) || 0), 0);
  const wiersz = ({ x, p, a, z }) => `<tr class="klik" data-cn-prod="${esc(x.produkt_id)}"><td><b>${esc(bezFikc(p.nazwa || x.nazwa_u_dostawcy))}</b><small>kod ${esc(x.kod_dostawcy)}${z ? ` · kupione ${liczba(Math.round(z.ilosc * 100) / 100)} ${esc(x.jm_dostawcy)}, ${z.n}× , ostatnio ${esc(z.ost)}` : ""}</small></td>
    <td class="r">${a ? zl(a.cena_jm_dostawcy) : "–"}<small>/ ${esc(x.jm_dostawcy)}</small></td><td class="r">${a ? zl(brutto(a.cena_jm_dostawcy)) : "–"}</td></tr>`;
  otworz(bezFikc(d.nazwa), `<dl class="dl"><dt>NIP</dt><dd>${esc(d.nip || "–")}</dd><dt>Status</dt><dd>${d.aktywny ? "aktywny" : "nieaktywny – faktury nie trafiają do cennika"}</dd>
     <dt>Faktury</dt><dd>${fa.length}${fa.length ? ` · ${zl(suma)} netto · ${zl(brutto(suma))} brutto` : ""}</dd><dt>Produkty</dt><dd>${pds.length}</dd></dl>
   ${pds.length > 8 ? `<label class="search" style="margin:12px 0 0"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input id="ds-szukaj" type="search" placeholder="Szukaj w produktach tej firmy…" aria-label="Szukaj w produktach dostawcy"></label>` : ""}
   <h3 class="pd-h">Produkty od tej firmy</h3>
   ${pds.length ? `<table class="hist ds-prod"><thead><tr><th>Produkt</th><th class="r">Netto</th><th class="r">Brutto</th></tr></thead><tbody>${pds.map(wiersz).join("")}</tbody></table>`
     : `<p class="note">Brak produktów z faktur tej firmy${d.aktywny ? "" : " (firma wyłączona)"}.</p>`}
   ${fa.length ? `<h3 class="pd-h">Faktury</h3><table class="hist"><thead><tr><th>Data</th><th>Numer</th><th class="r">Netto</th><th class="r">Brutto</th></tr></thead><tbody>${fa.map(f => `<tr><td>${esc(f.data)}</td><td>${esc(f.numer)}</td><td class="r">${zl(f.suma_netto)}</td><td class="r">${zl(brutto(f.suma_netto))}</td></tr>`).join("")}</tbody></table>` : ""}`,
   `<button class="btn" data-cn-edytuj-dost="${esc(d.id)}" ${aal2() ? "" : "disabled title=\"Wymaga kodu MFA\""} style="margin-right:auto">Edytuj dostawcę</button><button class="btn p" data-close>Zamknij</button>`);
  const sz = $("#ds-szukaj");
  if (sz) sz.oninput = () => { const q = HSzukaj.tokeny(sz.value); document.querySelectorAll(".ds-prod tbody tr").forEach(tr => { tr.hidden = q.length > 0 && HSzukaj.wynik("", tr.innerText, q) < 0.99; }); };
}

function cnFormDostawcy(d) {
  const nowy = !d; d = d || { aktywny: true, rabat_domyslny_proc: 0 };
  const ile = nowy ? 0 : CN.pd.filter(x => String(x.dostawca_id) === String(d.id)).length;
  otworz(nowy ? "Nowy dostawca" : bezFikc(d.nazwa), `<form class="fl" id="form-ds" novalidate>
   <label>Nazwa hurtowni *<input id="s-nazwa" value="${esc(d.nazwa || "")}"></label>
   <div class="g2"><label>NIP<input id="s-nip" inputmode="numeric" value="${esc(d.nip || "")}"></label><label>Rabat domyślny (%)<input id="s-rabat" type="number" inputmode="decimal" min="0" max="100" step="0.01" value="${esc(d.rabat_domyslny_proc ?? 0)}"></label></div>
   <label class="chk"><input id="s-akt" type="checkbox" ${d.aktywny ? "checked" : ""}><span>Aktywny</span></label>
   ${nowy ? "" : `<p class="note" style="margin:0">Przypisanych produktów: ${ile}.</p>`}<p class="err" id="blad" hidden></p></form>`,
   `<button class="btn" data-close>Anuluj</button><button class="btn p" id="s-ok" ${aal2() ? "" : "disabled title=\"Wymaga kodu MFA\""}>${nowy ? "Dodaj dostawcę" : "Zapisz zmiany"}</button>`);
  $("#s-ok").onclick = async () => {
    const v = id => $("#" + id).value.trim(), b = $("#blad"), bt = $("#s-ok");
    const r = { nazwa: v("s-nazwa"), nip: v("s-nip").replace(/\D/g, "") || null, rabat_domyslny_proc: Number(v("s-rabat") || 0), aktywny: $("#s-akt").checked };
    const bl = []; if (r.nazwa.length < 2) bl.push("Podaj nazwę."); if (r.nip && r.nip.length !== 10) bl.push("NIP ma 10 cyfr."); if (!(r.rabat_domyslny_proc >= 0 && r.rabat_domyslny_proc <= 100)) bl.push("Rabat 0–100%.");
    if (bl.length) { b.textContent = bl.join(" "); b.hidden = false; return; }
    bt.disabled = true; bt.textContent = "Zapisywanie…";
    try { if (nowy) await zapytanie("/rest/v1/dostawcy", { metoda: "POST", body: r, naglowki: { Prefer: "return=minimal" } }); else await cnPatch("dostawcy", d.id, r);
      await pobierzCennik(); zamknij(); rysuj(); pokaz(nowy ? "Dodano dostawcę: " + r.nazwa : "Zapisano dostawcę."); }
    catch (e) { b.textContent = e.message; b.hidden = false; bt.disabled = false; bt.textContent = nowy ? "Dodaj dostawcę" : "Zapisz zmiany"; }
  };
}

document.addEventListener("click", e => {
  const g = s => e.target.closest(s);
  let x;
  if ((x = g("[data-cn-zakl]"))) { cnZakl = x.dataset.cnZakl; return rysuj(); }
  if ((x = g("[data-cn-prod]"))) return cnOtworzProdukt(x.dataset.cnProd);
  if ((x = g("[data-cn-dost]"))) return cnOtworzDostawce(x.dataset.cnDost);
  if ((x = g("[data-cn-edytuj-dost]")) && !x.disabled) return cnFormDostawcy(CN.dost.find(d => String(d.id) === x.dataset.cnEdytujDost));
  if ((x = g("[data-cn-cena]")) && !x.disabled) return cnFormCeny(x.dataset.cnCena);
  if ((x = g("[data-cn-dodaj-pd]")) && !x.disabled) return cnFormPowiazania(x.dataset.cnDodajPd);
  if ((x = g("[data-cn-net-dodaj]")) && !x.disabled) return cnFormNet(x.dataset.cnNetDodaj);
  if ((x = g("[data-cn-net-usun]")) && !x.disabled) return cnNetUsun(x);
  if (g("[data-cn-net-filtr]")) { e.preventDefault(); cnTrend = "net"; cnZakl = "produkty"; return rysuj(); }
  if ((x = g("[data-cn-edytuj-prod]")) && !x.disabled) return cnFormProduktu(cnProd(x.dataset.cnEdytujProd));
  if ((x = g("[data-cn-nowy-prod]")) && !x.disabled) return cnFormProduktu();
  if ((x = g("[data-cn-nowy-dost]")) && !x.disabled) return cnFormDostawcy();
  if ((x = g("[data-cn-zatw]")) && !x.disabled) { x.disabled = true; return cnDecyzja(x.dataset.cnZatw, true); }
  if ((x = g("[data-cn-odrzuc]")) && !x.disabled) return cnDecyzja(x.dataset.cnOdrzuc, false);
});
document.addEventListener("change", e => { if (e.target.id === "cn-kat") { cnKat = e.target.value; rysuj(); } if (e.target.id === "cn-trend") { cnTrend = e.target.value; rysuj(); } });

// ================================================================ MODUL REALIZACJI
// Tabele realizacje + realizacje_zdjecia, zdjecia w PRYWATNYM buckecie Storage "realizacje" (podglad przez linki
// podpisane na 1 h). Uprawnienia egzekwuje baza: odczyt Marek i MCP, zapis i usuwanie tylko Marek z MFA (aal2).
// Zdjecia sa zmniejszane w telefonie przed wyslaniem (1600 px + miniatura 400 px), bo darmowy plan ma 1 GB na pliki.
let RZ = [], RZF = [], rzId = null, rzSzukaj = "", rzKlient = "", rzRodzaj = "", rzOd = "", rzDo = "", rzZajety = false;
const RZ_RODZ = { kotlownia_gazowa: "Kotłownia gazowa", kotlownia_weglowa: "Kotłownia węglowa", kotlownia_drewno_pellet: "Kotłownia drewno / pellet",
  pompa_ciepla: "Pompa ciepła", podlogowka: "Ogrzewanie podłogowe", co: "Instalacja CO", grzejniki: "Grzejniki", wod_kan: "Wod-kan",
  gaz: "Instalacja gazowa", lazienka: "Łazienka / biały montaż", serwis: "Serwis / naprawa", inne: "Inne" };
const RZ_URL = {};   // sciezka -> {u: podpisany adres, t: waznosc}
const rzAkt = () => RZ.find(r => String(r.id) === String(rzId));
const rzFotki = id => RZF.filter(f => String(f.realizacja_id) === String(id)).sort((a, b) => a.kolejnosc - b.kolejnosc || a.id - b.id);
const rzData = d => d ? new Date(d + "T12:00:00").toLocaleDateString("pl-PL", { day: "numeric", month: "short", year: "numeric" }) : "";
const rzOkres = r => r.data_rozpoczecia && r.data_zakonczenia && r.data_rozpoczecia !== r.data_zakonczenia ? `${rzData(r.data_rozpoczecia)} – ${rzData(r.data_zakonczenia)}` : rzData(r.data_zakonczenia || r.data_rozpoczecia) || "bez daty";
const rzBlokada = () => widok === "realizacje" && (rzZajety || !!rzId);

async function rzPobierz() {
  RZ = (await zapytanie("/rest/v1/realizacje?select=id,klient_id,oferta_id,tytul,rodzaj_pracy,adres,data_rozpoczecia,data_zakonczenia,opis,created_at,updated_at") || [])
    .sort((a, b) => String(b.data_zakonczenia || b.data_rozpoczecia || b.created_at).localeCompare(String(a.data_zakonczenia || a.data_rozpoczecia || a.created_at)) || b.id - a.id);
  RZF = await zapytanie("/rest/v1/realizacje_zdjecia?select=id,realizacja_id,sciezka,miniatura,podpis,kolejnosc,szerokosc,wysokosc") || [];
}
// ---- Storage
async function rzStorage(sciezka, { metoda = "POST", body, typ = "application/json" } = {}) {
  if (S && S.exp - Date.now() / 1000 < 60) await odswiez();
  if (!S) throw new Error("Sesja wygasła. Zaloguj się ponownie.");
  let o;
  try { o = await fetch(URL_API + "/storage/v1/" + sciezka, { method: metoda, headers: { apikey: KLUCZ, Authorization: "Bearer " + S.access, "Content-Type": typ }, body: typ === "application/json" && body !== undefined ? JSON.stringify(body) : body }); }
  catch (e) { throw new Error("Brak połączenia. Sprawdź internet i spróbuj ponownie."); }
  const t = await o.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch (e) {}
  if (!o.ok) {
    const m = (j && (j.message || j.error)) || "";
    throw new Error(/row-level security|unauthorized|403/i.test(m + (j && j.statusCode)) ? "Baza odmówiła zapisu zdjęcia (brak uprawnień). Potrzebny jest kod MFA." : /too large|413/i.test(m + (j && j.statusCode)) ? "Zdjęcie jest za duże." : "Błąd zapisu zdjęcia (" + o.status + ").");
  }
  return j;
}
async function rzPodpisz(sciezki) {
  const brak = [...new Set(sciezki.filter(s => s && !(RZ_URL[s] && RZ_URL[s].t > Date.now())))];
  for (let i = 0; i < brak.length; i += 100) {
    const w = await rzStorage("object/sign/realizacje", { body: { expiresIn: 3600, paths: brak.slice(i, i + 100) } }) || [];
    for (const x of w) if (x.signedURL) RZ_URL[x.path] = { u: URL_API + "/storage/v1" + x.signedURL, t: Date.now() + 55 * 60 * 1000 };
  }
}
const rzSrc = s => (RZ_URL[s] || {}).u || "";
async function rzWczytajObraz(zrodlo) {
  return new Promise((ok, zle) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => zle(new Error("Nie udało się odczytać zdjęcia.")); i.src = zrodlo; });
}
async function rzSkaluj(img, max, obrot = 0) {
  const sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height, sk = Math.min(1, max / Math.max(sw, sh));
  const w = Math.round(sw * sk), h = Math.round(sh * sk), bok = obrot % 180 !== 0;
  const c = document.createElement("canvas"); c.width = bok ? h : w; c.height = bok ? w : h;
  const x = c.getContext("2d"); x.translate(c.width / 2, c.height / 2); x.rotate(obrot * Math.PI / 180); x.drawImage(img, -w / 2, -h / 2, w, h);
  const blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", max > 800 ? 0.82 : 0.75));
  if (!blob) throw new Error("Telefon nie przygotował zdjęcia.");
  return { blob, w: c.width, h: c.height };
}
async function rzWyslijZdjecie(rid, img, obrot = 0) {
  const duze = await rzSkaluj(img, 1600, obrot), male = await rzSkaluj(img, 400, obrot);
  const id = crypto.randomUUID(), sciezka = `${rid}/${id}.jpg`, miniatura = `${rid}/${id}_m.jpg`;
  await rzStorage("object/realizacje/" + sciezka, { body: duze.blob, typ: "image/jpeg" });
  try { await rzStorage("object/realizacje/" + miniatura, { body: male.blob, typ: "image/jpeg" }); }
  catch (e) { await rzUsunPliki([sciezka]).catch(() => {}); throw e; }
  return { sciezka, miniatura, szerokosc: duze.w, wysokosc: duze.h, rozmiar_b: duze.blob.size };
}
async function rzUsunPliki(sciezki) {
  sciezki = sciezki.filter(Boolean); if (!sciezki.length) return [];
  return await rzStorage("object/realizacje", { metoda: "DELETE", body: { prefixes: sciezki } }) || [];
}

// ---- widoki
function realizacjeWidok() { return rzId && rzAkt() ? rzKarta() : rzLista(); }
const przyciskNowaRealizacja = () => `<button class="btn p" data-rz-nowa ${aal2() ? "" : "disabled title=\"Wymaga kodu MFA\""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg>Nowa realizacja</button>`;
function rzFiltruj() {
  const q = rzSzukaj.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l");
  const n = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l");
  return RZ.filter(r => {
    if (rzKlient && String(r.klient_id) !== rzKlient) return false;
    if (rzRodzaj && r.rodzaj_pracy !== rzRodzaj) return false;
    const od = r.data_rozpoczecia || r.data_zakonczenia || "", dok = r.data_zakonczenia || r.data_rozpoczecia || "";
    if (rzOd && (!dok || dok < rzOd)) return false;
    if (rzDo && (!od || od > rzDo)) return false;
    if (!q) return true;
    const t = n([r.tytul, r.adres, r.opis, nazwaKlienta(r.klient_id), RZ_RODZ[r.rodzaj_pracy], rzFotki(r.id).map(f => f.podpis).join(" ")].join(" "));
    return q.split(/\s+/).every(s => t.includes(s));
  });
}
function rzLista() {
  const lista = rzFiltruj(), klienciRz = [...new Set(RZ.map(r => String(r.klient_id)))].map(id => [id, nazwaKlienta(id)]).sort((a, b) => a[1].localeCompare(b[1], "pl"));
  const filtry = rzKlient || rzRodzaj || rzOd || rzDo;
  return `${pasekMfa()}<div class="head"><div><h1>Realizacje</h1><p>${RZ.length} realizacji · ${RZF.length} zdjęć${lista.length !== RZ.length ? ` · ${lista.length} na liście` : ""}</p></div><div class="akcje"><button class="btn" data-odswiez>Odśwież</button>${przyciskNowaRealizacja()}</div></div>
  <div class="bar"><label class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input id="rz-szukaj" type="search" placeholder="Szukaj: tytuł, adres, opis, klient…" value="${esc(rzSzukaj)}" aria-label="Szukaj realizacji"></label></div>
  <div class="rz-filtry"><label>Klient<select id="rz-klient"><option value="">Wszyscy</option>${klienciRz.map(([id, n]) => `<option value="${esc(id)}" ${rzKlient === id ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
   <label>Rodzaj pracy<select id="rz-rodzaj"><option value="">Wszystkie</option>${Object.entries(RZ_RODZ).map(([v, t]) => `<option value="${v}" ${rzRodzaj === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
   <label>Od<input id="rz-od" type="date" value="${esc(rzOd)}"></label><label>Do<input id="rz-do" type="date" value="${esc(rzDo)}"></label>
   ${filtry ? `<button class="btn" data-rz-wyczysc>Wyczyść filtry</button>` : ""}</div>
  <div class="rz-siatka">${lista.map(r => { const f = rzFotki(r.id), ok = f[0]; return `<button class="card rz-karta" data-rz-otworz="${esc(r.id)}">
    <span class="rz-okl">${ok && rzSrc(ok.miniatura || ok.sciezka) ? `<img src="${esc(rzSrc(ok.miniatura || ok.sciezka))}" alt="" loading="lazy">` : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">${IKONY.realizacje}</svg>`}${f.length ? `<em>${f.length} ${f.length === 1 ? "zdjęcie" : f.length < 5 ? "zdjęcia" : "zdjęć"}</em>` : ""}</span>
    <span class="rz-opis"><b>${esc(r.tytul)}</b><small>${esc(nazwaKlienta(r.klient_id))}${r.adres ? " · " + esc(r.adres) : ""}</small><span class="rz-meta"><span class="tag">${esc(RZ_RODZ[r.rodzaj_pracy] || r.rodzaj_pracy)}</span><small>${esc(rzOkres(r))}</small></span></span></button>`; }).join("")
    || `<div class="card empty">${RZ.length ? "Brak realizacji dla wybranych filtrów." : "Nie ma jeszcze realizacji. Dodaj pierwszą przyciskiem „Nowa realizacja”."}</div>`}</div>`;
}
function rzKarta() {
  const r = rzAkt(), f = rzFotki(r.id), ed = aal2(), of = O.find(o => String(o.id) === String(r.oferta_id));
  const p = (et, w) => w ? `<dt>${et}</dt><dd>${w}</dd>` : "";
  return `${pasekMfa()}<button class="wstecz" data-rz-wstecz>← Realizacje</button>
  <div class="head"><div><h1>${esc(r.tytul)}</h1><p>${esc(nazwaKlienta(r.klient_id))} · ${esc(rzOkres(r))}</p></div><div class="akcje"><button class="btn" data-rz-edytuj ${ed ? "" : "disabled title=\"Wymaga kodu MFA\""}>Edytuj</button></div></div>
  <div class="two rz-dwa"><section class="card rz-dane"><dl class="dl">${p("Rodzaj pracy", esc(RZ_RODZ[r.rodzaj_pracy] || r.rodzaj_pracy))}${p("Klient", esc(nazwaKlienta(r.klient_id)))}${p("Adres", r.adres && `${esc(r.adres)} <a class="lnk" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.adres)}" target="_blank" rel="noopener noreferrer">mapa ↗</a>`)}
   ${p("Rozpoczęcie", esc(rzData(r.data_rozpoczecia)))}${p("Zakończenie", esc(rzData(r.data_zakonczenia)))}${r.oferta_id ? p("Oferta", `<button class="lnk" data-rz-oferta="${esc(r.oferta_id)}">${esc(of ? of.numer + " – " + of.tytul : "oferta nr " + r.oferta_id)} →</button>`) : ""}</dl>
   ${r.opis ? `<h2 class="rz-h">Opis wykonanych prac</h2><p class="rz-tekst">${esc(r.opis)}</p>` : ""}</section>
  <section class="card rz-zdj"><div class="rz-zdj-g"><h2>Zdjęcia <small>${f.length}</small></h2>${ed ? `<div class="akcje"><label class="btn p rz-plik"><input type="file" accept="image/*" capture="environment" data-rz-wgraj hidden>📷 Zrób zdjęcie</label><label class="btn rz-plik"><input type="file" accept="image/*" multiple data-rz-wgraj hidden>🖼 Z galerii</label></div>` : `<p class="note">Dodawanie zdjęć wymaga kodu MFA.</p>`}</div>
   <p class="rz-postep" id="rz-postep" hidden></p>
   <div class="rz-fotki">${f.map((x, i) => `<button class="rz-fot" data-rz-foto="${esc(x.id)}" aria-label="Zdjęcie ${i + 1}${x.podpis ? ": " + esc(x.podpis) : ""}">${rzSrc(x.miniatura || x.sciezka) ? `<img src="${esc(rzSrc(x.miniatura || x.sciezka))}" alt="" loading="lazy">` : ""}${i === 0 ? "<em>okładka</em>" : ""}${x.podpis ? `<small>${esc(x.podpis)}</small>` : ""}</button>`).join("") || `<p class="note">Brak zdjęć.${ed ? " Dodaj je z telefonu przyciskami powyżej – możesz zaznaczyć kilka naraz." : ""}</p>`}</div></section></div>`;
}

// ---- formularz realizacji
async function rzFormularz(r) {
  const nowa = !r; r = r || { klient_id: rzKlient || "", rodzaj_pracy: "", data_zakonczenia: new Date().toISOString().slice(0, 10) };
  const kl = K.slice().sort((a, b) => nazwa(a).localeCompare(nazwa(b), "pl"));
  if (r.klient_id && !kl.some(k => String(k.id) === String(r.klient_id))) kl.push({ id: r.klient_id, imie_nazwisko: nazwaKlienta(r.klient_id), typ: "osoba" });
  const pole = (id, et, typ = "text", extra = "") => `<label>${et}<input id="r-${id}" type="${typ}" value="${esc(r[id] || "")}" ${extra}></label>`;
  otworz(nowa ? "Nowa realizacja" : "Edytuj realizację", `<form class="fl" id="rz-form" novalidate>
   <label>Klient *<select id="r-klient_id"><option value="">— wybierz klienta —</option>${kl.map(k => `<option value="${esc(k.id)}" ${String(r.klient_id) === String(k.id) ? "selected" : ""}>${esc(nazwa(k))}${k.adres ? " · " + esc(k.adres) : ""}</option>`).join("")}</select></label>
   <label>Oferta, z której wynika (opcjonalnie)<select id="r-oferta_id"><option value="">— bez oferty —</option></select></label>
   ${pole("tytul", "Tytuł *", "text", 'maxlength="200" placeholder="np. Kotłownia gazowa Thelia 18 kW"')}
   <label>Rodzaj pracy *<select id="r-rodzaj_pracy"><option value="">— wybierz —</option>${Object.entries(RZ_RODZ).map(([v, t]) => `<option value="${v}" ${r.rodzaj_pracy === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
   ${pole("adres", "Adres inwestycji", "text", 'autocomplete="off"')}
   <div class="g2">${pole("data_rozpoczecia", "Data rozpoczęcia", "date")}${pole("data_zakonczenia", "Data zakończenia", "date")}</div>
   <label>Opis wykonanych prac<textarea id="r-opis" rows="6">${esc(r.opis || "")}</textarea></label>
   <p class="err" id="rz-blad" hidden></p></form>`,
   `${nowa ? "" : `<button class="btn" id="rz-usun" style="margin-right:auto;color:var(--warn)">Usuń</button>`}<button class="btn" data-close>Anuluj</button><button class="btn p" id="rz-zapisz">${nowa ? "Dodaj realizację" : "Zapisz zmiany"}</button>`);
  let oferty = [];
  const zaladujOferty = async () => {
    const kid = $("#r-klient_id").value, sel = $("#r-oferta_id"); oferty = [];
    sel.innerHTML = `<option value="">— bez oferty —</option>`;
    if (!kid) return;
    try { oferty = await zapytanie(`/rest/v1/oferty?select=id,numer,tytul,status,obiekt_id,data_oferty&klient_id=eq.${encodeURIComponent(kid)}`) || []; } catch (e) {}
    oferty.sort((a, b) => String(b.data_oferty).localeCompare(String(a.data_oferty)));
    sel.innerHTML += oferty.map(o => `<option value="${esc(o.id)}" ${String(r.oferta_id) === String(o.id) ? "selected" : ""}>${esc(o.numer)} – ${esc(o.tytul)} (${esc(STATUS[o.status] || o.status)})</option>`).join("");
  };
  $("#r-klient_id").onchange = async () => {
    const k = K.find(x => String(x.id) === $("#r-klient_id").value);
    if (k && k.adres && !$("#r-adres").value.trim()) $("#r-adres").value = k.adres;
    r.oferta_id = null; await zaladujOferty();
  };
  $("#r-oferta_id").onchange = async () => {
    const o = oferty.find(x => String(x.id) === $("#r-oferta_id").value); if (!o) return;
    if (!$("#r-tytul").value.trim()) $("#r-tytul").value = o.tytul;
    try { const ob = (await zapytanie(`/rest/v1/obiekty?select=id,adres&id=eq.${encodeURIComponent(o.obiekt_id)}`) || [])[0]; if (ob && ob.adres) $("#r-adres").value = ob.adres; } catch (e) {}
  };
  await zaladujOferty();
  $("#rz-zapisz").onclick = () => rzZapisz(r, nowa);
  $("#rz-form").onsubmit = e => { e.preventDefault(); rzZapisz(r, nowa); };
  if (!nowa) $("#rz-usun").onclick = () => rzUsun(r);
}
async function rzZapisz(r, nowa) {
  const v = n => $("#r-" + n).value.trim(), b = $("#rz-blad");
  const d = { klient_id: v("klient_id"), oferta_id: v("oferta_id") || null, tytul: v("tytul"), rodzaj_pracy: v("rodzaj_pracy"), adres: v("adres") || null,
              data_rozpoczecia: v("data_rozpoczecia") || null, data_zakonczenia: v("data_zakonczenia") || null, opis: v("opis") || null };
  const bl = []; document.querySelectorAll("#rz-form .inv").forEach(e => e.classList.remove("inv"));
  const zle = (p, t) => { bl.push(t); $("#r-" + p).classList.add("inv"); };
  if (!d.klient_id) zle("klient_id", "Wybierz klienta.");
  if (d.tytul.length < 3) zle("tytul", "Podaj tytuł (min. 3 znaki).");
  if (!d.rodzaj_pracy) zle("rodzaj_pracy", "Wybierz rodzaj pracy.");
  if (d.data_rozpoczecia && d.data_zakonczenia && d.data_zakonczenia < d.data_rozpoczecia) zle("data_zakonczenia", "Data zakończenia jest przed rozpoczęciem.");
  if (bl.length) { b.textContent = bl.join(" "); b.hidden = false; return; }
  d.klient_id = Number(d.klient_id); if (d.oferta_id) d.oferta_id = Number(d.oferta_id);
  const p = $("#rz-zapisz"); p.disabled = true; p.textContent = "Zapisywanie…";
  try {
    let id = r.id;
    if (nowa) {
      const w = await zapytanie("/rest/v1/realizacje?select=id", { metoda: "POST", body: d, naglowki: { Prefer: "return=representation" } });
      id = Array.isArray(w) && w[0] && w[0].id; if (!id) throw new Error("Baza nie zapisała realizacji (brak uprawnień). Potrzebny jest kod MFA.");
    } else {
      const w = await zapytanie(`/rest/v1/realizacje?id=eq.${encodeURIComponent(r.id)}&select=id`, { metoda: "PATCH", body: d, naglowki: { Prefer: "return=representation" } });
      if (!Array.isArray(w) || w.length !== 1) throw new Error("Baza nie zapisała zmiany (brak uprawnień). Potrzebny jest kod MFA.");
    }
    await rzPobierz(); if (!O.length) { try { await pobierzOferty(); } catch (e) {} }
    zamknij(); rzId = id; rysuj(); window.scrollTo(0, 0);
    pokaz(nowa ? "Dodano realizację. Teraz możesz dodać zdjęcia." : "Zapisano zmiany w bazie.");
  } catch (e) { b.textContent = /innego klienta/.test(e.message) ? "Wybrana oferta należy do innego klienta." : e.message; b.hidden = false; p.disabled = false; p.textContent = nowa ? "Dodaj realizację" : "Zapisz zmiany"; }
}
async function rzUsun(r) {
  const p = $("#rz-usun"), f = rzFotki(r.id), b = $("#rz-blad");
  if (p.dataset.pewne !== "1") { p.dataset.pewne = "1"; p.textContent = f.length ? `Usuń z ${f.length} zdjęciami – na pewno?` : "Na pewno usunąć?"; return; }
  p.disabled = true; p.textContent = "Usuwanie…";
  try {
    for (const x of f) await rzUsunFoto(x, true);
    const w = await zapytanie(`/rest/v1/realizacje?id=eq.${encodeURIComponent(r.id)}&select=id`, { metoda: "DELETE", naglowki: { Prefer: "return=representation" } });
    if (!Array.isArray(w) || w.length !== 1) throw new Error("Baza nie usunęła realizacji (brak uprawnień). Potrzebny jest kod MFA.");
    await rzPobierz(); zamknij(); rzId = null; rysuj(); pokaz("Usunięto realizację: " + r.tytul);
  } catch (e) { await rzPobierz().catch(() => {}); b.textContent = e.message; b.hidden = false; p.disabled = false; p.textContent = "Usuń"; p.dataset.pewne = ""; }
}

// ---- zdjecia
async function rzWgraj(pliki) {
  const r = rzAkt(); if (!r || !pliki.length) return;
  const pp = $("#rz-postep"), bledy = []; let dodane = 0, kol = Math.max(0, ...rzFotki(r.id).map(f => f.kolejnosc)) + 1;
  rzZajety = true; document.querySelectorAll(".rz-plik").forEach(x => x.classList.add("wylacz"));
  try {
    for (let i = 0; i < pliki.length; i++) {
      pp.hidden = false; pp.textContent = `Wysyłanie zdjęcia ${i + 1} z ${pliki.length}…`;
      let u = null, plik = null;
      try {
        u = URL.createObjectURL(pliki[i]); const img = await rzWczytajObraz(u);
        plik = await rzWyslijZdjecie(r.id, img);
        const w = await zapytanie("/rest/v1/realizacje_zdjecia?select=id", { metoda: "POST", body: { realizacja_id: r.id, kolejnosc: kol++, ...plik }, naglowki: { Prefer: "return=representation" } });
        if (!Array.isArray(w) || !w.length) throw new Error("Baza nie zapisała zdjęcia.");
        dodane++;
      } catch (e) {
        if (plik) await rzUsunPliki([plik.sciezka, plik.miniatura]).catch(() => {});
        bledy.push(`${pliki[i].name || "zdjęcie " + (i + 1)}: ${/odczytać/.test(e.message) ? "nieobsługiwany format (np. HEIC na komputerze)" : e.message}`);
      } finally { if (u) URL.revokeObjectURL(u); }
    }
  } finally {
    rzZajety = false;
    try { await rzPobierz(); await rzPodpisz(rzFotki(r.id).map(f => f.miniatura || f.sciezka)); } catch (e) {}
    rysuj();
  }
  if (bledy.length) { const q = $("#rz-postep"); if (q) { q.hidden = false; q.classList.add("err"); q.textContent = `Dodano ${dodane} z ${pliki.length}. Nie udało się: ` + bledy.join("; "); } }
  else pokaz(dodane === 1 ? "Dodano zdjęcie." : `Dodano ${dodane} zdjęć.`);
}
async function rzUsunFoto(x, cicho) {
  const w = await zapytanie(`/rest/v1/realizacje_zdjecia?id=eq.${encodeURIComponent(x.id)}&select=id`, { metoda: "DELETE", naglowki: { Prefer: "return=representation" } });
  if (!Array.isArray(w) || w.length !== 1) throw new Error("Baza nie usunęła zdjęcia (brak uprawnień). Potrzebny jest kod MFA.");
  try { await rzUsunPliki([x.sciezka, x.miniatura]); } catch (e) { if (!cicho) pokaz("Zdjęcie usunięte z realizacji, ale plik został w magazynie: " + e.message); }
}
async function rzZmienFoto(x, zm) {
  const w = await zapytanie(`/rest/v1/realizacje_zdjecia?id=eq.${encodeURIComponent(x.id)}&select=id`, { metoda: "PATCH", body: zm, naglowki: { Prefer: "return=representation" } });
  if (!Array.isArray(w) || w.length !== 1) throw new Error("Baza nie zapisała zmiany (brak uprawnień). Potrzebny jest kod MFA.");
}
async function rzPodglad(fid) {
  const r = rzAkt(); if (!r) return;
  const f = rzFotki(r.id), i = f.findIndex(x => String(x.id) === String(fid)), x = f[i]; if (!x) return;
  try { await rzPodpisz([x.sciezka, f[i - 1] && f[i - 1].sciezka, f[i + 1] && f[i + 1].sciezka]); } catch (e) { pokaz(e.message); }
  const ed = aal2();
  otworz(`Zdjęcie ${i + 1} z ${f.length}`, `<div class="rz-duze" id="rz-duze"><img src="${esc(rzSrc(x.sciezka))}" alt="${esc(x.podpis || "Zdjęcie realizacji")}">
    ${i > 0 ? `<button class="rz-nav l" data-rz-foto="${esc(f[i - 1].id)}" aria-label="Poprzednie">‹</button>` : ""}${i < f.length - 1 ? `<button class="rz-nav r" data-rz-foto="${esc(f[i + 1].id)}" aria-label="Następne">›</button>` : ""}</div>
   <form class="fl" id="rz-ff" novalidate><label>Podpis<input id="rz-podpis" value="${esc(x.podpis || "")}" maxlength="300" placeholder="np. przed montażem, po montażu" ${ed ? "" : "disabled"}></label>
   ${ed ? `<div class="akcje rz-akcje"><button type="button" class="btn" data-rz-ruch="-1" ${i === 0 ? "disabled" : ""}>← Wcześniej</button><button type="button" class="btn" data-rz-ruch="1" ${i === f.length - 1 ? "disabled" : ""}>Później →</button><button type="button" class="btn" data-rz-okladka ${i === 0 ? "disabled" : ""}>Ustaw jako okładkę</button><button type="button" class="btn" data-rz-obroc>↻ Obróć</button></div>` : ""}
   <p class="err" id="rz-fb" hidden></p></form>`,
   `${ed ? `<button class="btn" id="rz-fusun" style="margin-right:auto;color:var(--warn)">Usuń zdjęcie</button>` : ""}<button class="btn" data-close>Zamknij</button>${ed ? `<button class="btn p" id="rz-fzapisz">Zapisz podpis</button>` : ""}`);
  const blad = t => { const b = $("#rz-fb"); b.textContent = t; b.hidden = false; };
  const po = async (fn, tekst) => { try { await fn(); await rzPobierz(); rysuj(); const nowe = rzFotki(r.id).find(y => String(y.id) === String(x.id)); nowe ? rzPodglad(nowe.id) : zamknij(); if (tekst) pokaz(tekst); } catch (e) { blad(e.message); } };
  // przesuwanie palcem miedzy zdjeciami
  const d = $("#rz-duze"); let sx = null;
  d.addEventListener("touchstart", e => { sx = e.touches[0].clientX; }, { passive: true });
  d.addEventListener("touchend", e => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 50) { const n = f[i + (dx < 0 ? 1 : -1)]; if (n) rzPodglad(n.id); } });
  if (!ed) return;
  $("#rz-fzapisz").onclick = () => po(() => rzZmienFoto(x, { podpis: $("#rz-podpis").value.trim() || null }), "Zapisano podpis.");
  $("#rz-ff").onsubmit = e => { e.preventDefault(); $("#rz-fzapisz").click(); };
  document.querySelectorAll("[data-rz-ruch]").forEach(bt => bt.onclick = () => po(async () => {
    const j = i + Number(bt.dataset.rzRuch), y = f[j]; if (!y) return;
    const kx = x.kolejnosc, ky = y.kolejnosc === kx ? kx + Number(bt.dataset.rzRuch) : y.kolejnosc;
    await rzZmienFoto(x, { kolejnosc: ky }); await rzZmienFoto(y, { kolejnosc: kx });
  }));
  $("[data-rz-okladka]").onclick = () => po(() => rzZmienFoto(x, { kolejnosc: Math.min(...f.map(y => y.kolejnosc)) - 1 }), "Ustawiono okładkę.");
  $("[data-rz-obroc]").onclick = async e => {
    const bt = e.currentTarget; bt.disabled = true; bt.textContent = "Obracanie…";
    await po(async () => {
      const o = await fetch(rzSrc(x.sciezka)); if (!o.ok) throw new Error("Nie udało się pobrać zdjęcia.");
      const u = URL.createObjectURL(await o.blob());
      try {
        const nowy = await rzWyslijZdjecie(r.id, await rzWczytajObraz(u), 90);
        try { await rzZmienFoto(x, nowy); } catch (er) { await rzUsunPliki([nowy.sciezka, nowy.miniatura]).catch(() => {}); throw er; }
        await rzUsunPliki([x.sciezka, x.miniatura]).catch(() => {});
        await rzPodpisz([nowy.sciezka, nowy.miniatura]);
      } finally { URL.revokeObjectURL(u); }
    }, "Obrócono zdjęcie.");
  };
  $("#rz-fusun").onclick = async e => {
    const bt = e.currentTarget;
    if (bt.dataset.pewne !== "1") { bt.dataset.pewne = "1"; bt.textContent = "Na pewno usunąć?"; return; }
    bt.disabled = true;
    try { await rzUsunFoto(x); await rzPobierz(); zamknij(); rysuj(); pokaz("Usunięto zdjęcie."); } catch (er) { blad(er.message); bt.disabled = false; }
  };
}
async function rzOtworz(id) {
  rzId = id; window.scrollTo(0, 0);
  try { if (!O.length) await pobierzOferty(); await rzPodpisz(rzFotki(id).map(f => f.miniatura || f.sciezka)); } catch (e) { pokaz(e.message); }
  rysuj();
}
async function rzOdswiezListe() {
  await rzPobierz();
  const okl = RZ.map(r => rzFotki(r.id)[0]).filter(Boolean).map(f => f.miniatura || f.sciezka);
  try { await rzPodpisz(okl); } catch (e) { pokaz(e.message); }
  if (rzId) await rzPodpisz(rzFotki(rzId).map(f => f.miniatura || f.sciezka)).catch(() => {});
}

document.addEventListener("click", e => {
  const g = s => e.target.closest(s); let x;
  if (g("[data-rz-nowa]") && !g("[data-rz-nowa]").disabled) return rzFormularz();
  if ((x = g("[data-rz-otworz]"))) return rzOtworz(x.dataset.rzOtworz);
  if (g("[data-rz-wstecz]")) { rzId = null; rysuj(); return; }
  if (g("[data-rz-edytuj]") && !g("[data-rz-edytuj]").disabled) return rzFormularz(rzAkt());
  if ((x = g("[data-rz-foto]"))) return rzPodglad(x.dataset.rzFoto);
  if (g("[data-rz-wyczysc]")) { rzKlient = rzRodzaj = rzOd = rzDo = ""; return rysuj(); }
  if ((x = g("[data-rz-oferta]"))) {
    const id = x.dataset.rzOferta; rzId = null;
    history.replaceState(null, "", "#oferty"); widok = "oferty";
    return pobierzOferty().then(() => otworzOferte(id)).catch(er => pokaz(er.message));
  }
});
document.addEventListener("change", e => {
  const t = e.target;
  if (t.matches("[data-rz-wgraj]")) { const p = [...t.files]; t.value = ""; return rzWgraj(p); }
  if (t.id === "rz-klient") { rzKlient = t.value; rysuj(); }
  if (t.id === "rz-rodzaj") { rzRodzaj = t.value; rysuj(); }
  if (t.id === "rz-od") { rzOd = t.value; rysuj(); }
  if (t.id === "rz-do") { rzDo = t.value; rysuj(); }
});
document.addEventListener("input", e => { if (e.target.id === "rz-szukaj") { rzSzukaj = e.target.value; const p = e.target.selectionStart; rysuj(); const s = $("#rz-szukaj"); s.focus(); s.setSelectionRange(p, p); } });


// ================================================================ MODUL KALENDARZA
// Wspolny harmonogram HYDMAR: tabela wydarzenia (P11). Widok miesiaca, tygodnia i dnia, przesuwanie przeciaganiem
// (komputer) albo przyciskami (telefon), przypomnienia: w panelu (Pulpit, powiadomienie gdy panel otwarty) i plik .ics
// z alarmem do kalendarza w telefonie. Zapis tylko z MFA - egzekwuje baza (RLS).
let KAL = [], kalWidok = "", kalData = null, kalPrzeciaganie = false, kalPobrano = 0;
const KAL_R = { wizja: ["Wizja lokalna", "#2f7fb5"], wycena: ["Wycena", "#8a5cc2"], montaz: ["Montaż", "#c26a32"], serwis: ["Serwis", "#1d7a4f"], odbior: ["Odbiór", "#b8860b"], inne: ["Inne", "#6b7785"] };
const KAL_ST = { zaplanowane: "Zaplanowane", wykonane: "Wykonane", odwolane: "Odwołane" };
const KAL_PRZ = [["", "bez przypomnienia"], ["0", "w chwili rozpoczęcia"], ["15", "15 min wcześniej"], ["30", "30 min wcześniej"], ["60", "1 godz. wcześniej"], ["120", "2 godz. wcześniej"], ["1440", "1 dzień wcześniej"], ["2880", "2 dni wcześniej"], ["10080", "tydzień wcześniej"]];
const KAL_DNI = ["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"], KAL_H = 48;
const kDz = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const kPlus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
const kPon = d => kPlus(kDz(d), -((d.getDay() + 6) % 7));
const kKlucz = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const kZKlucza = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
const kGodz = d => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const kDzis = () => kDz(new Date());
const kTel = () => matchMedia("(max-width:700px)").matches;
const kP = e => new Date(e.poczatek), kK = e => new Date(e.koniec);
// koniec wydarzenia calodniowego jest wylaczny (00:00 dnia po ostatnim dniu)
const kOstatniDzien = e => e.caly_dzien ? kDz(new Date(kK(e).getTime() - 1)) : kDz(kK(e));
const kWielodniowe = e => e.caly_dzien || kKlucz(kDz(kP(e))) !== kKlucz(kOstatniDzien(e));
const kWDniu = (e, d) => { const s = kDz(d), k = kPlus(s, 1), p = kP(e), q = kK(e); return p < k && (q > s || (q.getTime() === p.getTime() && p >= s)); };
const kDniaWyd = d => KAL.filter(e => kWDniu(e, d)).sort((a, b) => (b.caly_dzien - a.caly_dzien) || kP(a) - kP(b));
const kDataTxt = d => d.toLocaleDateString("pl-PL", { weekday: "short", day: "numeric", month: "short" });
function kOkres(e) {
  const p = kP(e), q = kK(e), ost = kOstatniDzien(e);
  if (e.caly_dzien) return kKlucz(p) === kKlucz(ost) ? `${kDataTxt(p)}, cały dzień` : `${kDataTxt(p)} – ${kDataTxt(ost)} (${Math.round((ost - kDz(p)) / 864e5) + 1} dni)`;
  if (kKlucz(p) === kKlucz(q)) return `${kDataTxt(p)}, ${kGodz(p)}–${kGodz(q)}`;
  return `${kDataTxt(p)} ${kGodz(p)} – ${kDataTxt(q)} ${kGodz(q)}`;
}
const kKolor = e => (KAL_R[e.rodzaj] || KAL_R.inne)[1];
const kKlasa = e => e.status === "odwolane" ? " odw" : e.status === "wykonane" ? " wyk" : "";

async function kalPobierz() {
  const od = new Date(); od.setFullYear(od.getFullYear() - 1);
  KAL = await zapytanie(`/rest/v1/wydarzenia?select=*&koniec=gte.${encodeURIComponent(od.toISOString())}`) || [];
  kalPobrano = Date.now(); kalPrzypomnienia();
}

// ---------------- widoki
function kalendarz() {
  if (!kalWidok) kalWidok = kTel() ? "dzien" : "miesiac";
  if (!kalData) kalData = kDzis();
  const d = kalData;
  const etykieta = kalWidok === "miesiac" ? d.toLocaleDateString("pl-PL", { month: "long", year: "numeric" })
    : kalWidok === "tydzien" ? (() => { const a = kPon(d), b = kPlus(a, 6); return `${a.getDate()}${a.getMonth() !== b.getMonth() ? " " + a.toLocaleDateString("pl-PL", { month: "short" }) : ""} – ${b.getDate()} ${b.toLocaleDateString("pl-PL", { month: "short", year: "numeric" })}`; })()
    : d.toLocaleDateString("pl-PL", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const powiad = "Notification" in window && Notification.permission === "default";
  return `${pasekMfa()}<div class="head"><div><h1>Kalendarz</h1><p>Wspólny harmonogram HYDMAR · ${KAL.filter(e => e.status === "zaplanowane" && kK(e) >= new Date()).length} zaplanowanych</p></div><div class="akcje">${powiad ? `<button class="btn" data-kal-powiad>🔔 Powiadomienia</button>` : ""}<button class="btn" data-odswiez>Odśwież</button>${przyciskNoweWyd()}</div></div>
  <div class="kal-pasek"><div class="kal-nav"><button class="btn" data-kal-krok="-1" aria-label="Wcześniej">‹</button><button class="btn" data-kal-dzis>Dziś</button><button class="btn" data-kal-krok="1" aria-label="Później">›</button></div>
   <h2 class="kal-et">${esc(etykieta)}</h2>
   <div class="seg" role="group" aria-label="Widok kalendarza">${[["miesiac", "Miesiąc"], ["tydzien", "Tydzień"], ["dzien", "Dzień"]].map(([v, t]) => `<button data-kal-widok="${v}" aria-pressed="${kalWidok === v}">${t}</button>`).join("")}</div></div>
  ${kalWidok === "miesiac" ? kalMiesiac() : kalWidok === "tydzien" ? (kTel() ? kalTydzienLista() : kalSiatka(Array.from({ length: 7 }, (_, i) => kPlus(kPon(d), i)))) : kalSiatka([kDz(d)])}
  <div class="kal-leg">${Object.entries(KAL_R).map(([k, [t, c]]) => `<span><i style="background:${c}"></i>${t}</span>`).join("")}</div>
  ${kalNajblizsze(14, "Najbliższe 14 dni")}`;
}
const przyciskNoweWyd = () => `<button class="btn p" data-kal-nowe ${aal2() ? "" : "disabled title=\"Wymaga kodu MFA\""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg>Nowe wydarzenie</button>`;
const kChip = (e, dzien) => `<button class="kal-chip${kKlasa(e)}" style="--k:${kKolor(e)}" data-kal-wyd="${esc(e.id)}" ${aal2() ? `draggable="true" data-kal-z="${dzien}"` : ""} title="${esc(kOkres(e) + " · " + e.tytul)}">${!e.caly_dzien && kKlucz(kP(e)) === dzien ? `<b>${kGodz(kP(e))}</b> ` : ""}${esc(e.tytul)}</button>`;
function kalMiesiac() {
  const d = kalData, start = kPon(new Date(d.getFullYear(), d.getMonth(), 1)), dzis = kKlucz(kDzis()), max = kTel() ? 2 : 3;
  let h = `<div class="kal-mies"><div class="kal-mies-n">${KAL_DNI.map(x => `<span>${x}</span>`).join("")}</div><div class="kal-mies-s">`;
  for (let i = 0; i < 42; i++) {
    const dz = kPlus(start, i), k = kKlucz(dz), w = kDniaWyd(dz);
    h += `<div class="kal-dz${dz.getMonth() !== d.getMonth() ? " inny" : ""}${k === dzis ? " dzis" : ""}" data-kal-drop="${k}" data-kal-dzien="${k}"><span class="kal-nr">${dz.getDate()}</span>${w.slice(0, max).map(e => kChip(e, k)).join("")}${w.length > max ? `<span class="kal-wiecej">+${w.length - max}</span>` : ""}</div>`;
  }
  return h + "</div></div>";
}
function kalTydzienLista() {
  const a = kPon(kalData), dzis = kKlucz(kDzis());
  return `<div class="kal-lista">${Array.from({ length: 7 }, (_, i) => kPlus(a, i)).map(d => { const w = kDniaWyd(d), k = kKlucz(d); return `<section class="card kal-ld${k === dzis ? " dzis" : ""}"><button class="kal-ld-n" data-kal-dzien="${k}">${esc(d.toLocaleDateString("pl-PL", { weekday: "long", day: "numeric", month: "long" }))}</button>${w.map(e => kWiersz(e, k)).join("") || `<p class="note">Brak wydarzeń.</p>`}</section>`; }).join("")}</div>`;
}
const kWiersz = (e, k) => `<button class="kal-w${kKlasa(e)}" style="--k:${kKolor(e)}" data-kal-wyd="${esc(e.id)}"><span class="kal-w-g">${e.caly_dzien || (k && kWielodniowe(e) && kKlucz(kP(e)) !== k) ? "cały dzień" : kGodz(kP(e))}</span><span class="kal-w-t"><b>${esc(e.tytul)}</b><small>${esc((KAL_R[e.rodzaj] || KAL_R.inne)[0])}${e.klient_id ? " · " + esc(nazwaKlienta(e.klient_id)) : ""}${e.adres ? " · " + esc(e.adres) : ""}</small></span>${e.status !== "zaplanowane" ? `<span class="tag ${e.status === "odwolane" ? "n" : ""}">${KAL_ST[e.status]}</span>` : ""}</button>`;
function kalSiatka(dni) {
  const czas = dni.flatMap(d => kDniaWyd(d).filter(e => !kWielodniowe(e)));
  let h0 = 6, h1 = 21;
  for (const e of czas) { h0 = Math.min(h0, kP(e).getHours()); h1 = Math.max(h1, Math.min(24, kK(e).getHours() + (kK(e).getMinutes() ? 1 : 0))); }
  const dzis = kKlucz(kDzis()), teraz = new Date(), ed = aal2();
  const n = `<div class="kal-s-n"><span></span>${dni.map(d => `<button data-kal-dzien="${kKlucz(d)}" class="${kKlucz(d) === dzis ? "dzis" : ""}">${KAL_DNI[(d.getDay() + 6) % 7]} <b>${d.getDate()}</b></button>`).join("")}</div>`;
  const cd = `<div class="kal-s-cd"><span>cały<br>dzień</span>${dni.map(d => { const k = kKlucz(d); return `<div data-kal-drop="${k}">${kDniaWyd(d).filter(kWielodniowe).map(e => kChip(e, k)).join("")}</div>`; }).join("")}</div>`;
  const kol = dni.map(d => {
    const k = kKlucz(d), w = kDniaWyd(d).filter(e => !kWielodniowe(e)).sort((a, b) => kP(a) - kP(b));
    // ukladanie nakladajacych sie wydarzen obok siebie
    const tory = [], grupy = []; let g = null, gKon = 0;
    for (const e of w) {
      const p = kP(e).getTime(), q = Math.max(kK(e).getTime(), p + 15 * 60000);
      if (!g || p >= gKon) { g = []; grupy.push(g); gKon = 0; tory.length = 0; }
      let t = tory.findIndex(x => x <= p); if (t < 0) { t = tory.length; tory.push(0); }
      tory[t] = q; gKon = Math.max(gKon, q); g.push([e, t]); g.tor = tory.length;
    }
    const el = grupy.flatMap(gr => gr.map(([e, t]) => {
      const p = kP(e), q = kK(e), top = ((p.getHours() - h0) * 60 + p.getMinutes()) / 60 * KAL_H, wys = Math.max(22, (q - p) / 36e5 * KAL_H - 2), szer = 100 / gr.tor;
      return `<button class="kal-ev${kKlasa(e)}" style="--k:${kKolor(e)};top:${top}px;height:${wys}px;left:${t * szer}%;width:calc(${szer}% - 3px)" data-kal-wyd="${esc(e.id)}" ${ed ? `draggable="true" data-kal-z="${k}"` : ""}><b>${kGodz(p)}–${kGodz(q)}</b> ${esc(e.tytul)}${wys > 50 && e.adres ? `<small>${esc(e.adres)}</small>` : ""}</button>`;
    })).join("");
    const linia = k === dzis && teraz.getHours() >= h0 && teraz.getHours() < h1 ? `<i class="kal-teraz" style="top:${((teraz.getHours() - h0) * 60 + teraz.getMinutes()) / 60 * KAL_H}px"></i>` : "";
    return `<div class="kal-kol" data-kal-kol="${k}" data-h0="${h0}" style="height:${(h1 - h0) * KAL_H}px">${el}${linia}</div>`;
  }).join("");
  const skala = Array.from({ length: h1 - h0 }, (_, i) => `<span style="top:${i * KAL_H}px">${String(h0 + i).padStart(2, "0")}:00</span>`).join("");
  return `<div class="card kal-s" style="--dni:${dni.length}">${n}${cd}<div class="kal-s-g"><div class="kal-skala" style="height:${(h1 - h0) * KAL_H}px">${skala}</div>${kol}</div></div>
   ${ed ? `<p class="note">${kTel() ? "Dotknij pustego miejsca, żeby dodać wydarzenie o tej godzinie." : "Kliknij puste miejsce, żeby dodać wydarzenie. Przeciągnij wydarzenie, żeby zmienić termin."}</p>` : ""}`;
}
function kalNajblizsze(dni, tytul) {
  const teraz = new Date(), gr = kPlus(kDzis(), dni + 1);
  const w = KAL.filter(e => e.status === "zaplanowane" && kK(e) >= teraz && kP(e) < gr).sort((a, b) => kP(a) - kP(b));
  if (!w.length) return `<section class="card kal-najb"><h2>${tytul}</h2><p class="note">Brak zaplanowanych wydarzeń.</p></section>`;
  const grupy = {}; for (const e of w) { const k = kKlucz(kP(e) < kDzis() ? kDzis() : kDz(kP(e))); (grupy[k] = grupy[k] || []).push(e); }
  const nazwaDnia = k => { const r = Math.round((kZKlucza(k) - kDzis()) / 864e5); return r === 0 ? "Dziś" : r === 1 ? "Jutro" : kZKlucza(k).toLocaleDateString("pl-PL", { weekday: "long", day: "numeric", month: "long" }); };
  return `<section class="card kal-najb"><h2>${tytul}</h2>${Object.entries(grupy).map(([k, l]) => `<h3>${esc(nazwaDnia(k))}</h3>${l.map(e => kWiersz(e, k)).join("")}`).join("")}</section>`;
}

// ---------------- szczegoly wydarzenia
function kalSzczegoly(id) {
  const e = KAL.find(x => String(x.id) === String(id)); if (!e) return;
  const ed = aal2(), p = (et, w) => w ? `<dt>${et}</dt><dd>${w}</dd>` : "";
  const of = O.find(o => String(o.id) === String(e.oferta_id)), rz = RZ.find(r => String(r.id) === String(e.realizacja_id));
  const prz = KAL_PRZ.find(x => x[0] === (e.przypomnienie_min == null ? "" : String(e.przypomnienie_min)));
  otworz(e.tytul, `<p class="kal-sz-r"><span class="kal-kropka" style="background:${kKolor(e)}"></span>${esc((KAL_R[e.rodzaj] || KAL_R.inne)[0])}${e.status !== "zaplanowane" ? ` · <span class="tag ${e.status === "odwolane" ? "n" : ""}">${KAL_ST[e.status]}</span>` : ""}</p>
   <dl class="dl">${p("Termin", esc(kOkres(e)))}${p("Klient", e.klient_id && esc(nazwaKlienta(e.klient_id)))}
   ${p("Telefon", e.telefon && `<a class="lnk" href="tel:${esc(e.telefon.replace(/[^\d+]/g, ""))}">${esc(e.telefon)}</a>`)}
   ${p("Adres", e.adres && `${esc(e.adres)} <a class="lnk" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.adres)}" target="_blank" rel="noopener noreferrer">nawiguj ↗</a>`)}
   ${p("Oferta", e.oferta_id && `<button class="lnk" data-kal-oferta="${esc(e.oferta_id)}">${esc(of ? of.numer + " – " + of.tytul : "oferta nr " + e.oferta_id)} →</button>`)}
   ${p("Realizacja", e.realizacja_id && `<button class="lnk" data-kal-realizacja="${esc(e.realizacja_id)}">${esc(rz ? rz.tytul : "realizacja nr " + e.realizacja_id)} →</button>`)}
   ${p("Przypomnienie", prz && e.przypomnienie_min != null && esc(prz[1]))}${p("Opis", e.opis && `<span class="rz-tekst">${esc(e.opis)}</span>`)}${p("Notatki", e.notatki && `<span class="rz-tekst">${esc(e.notatki)}</span>`)}</dl>
   ${ed ? `<div class="kal-przes"><span class="note">Przesuń:</span><button class="btn" data-kal-przes="-1">−1 dzień</button><button class="btn" data-kal-przes="1">+1 dzień</button><button class="btn" data-kal-przes="7">+1 tydzień</button></div>` : ""}
   <p class="err" id="kal-sb" hidden></p>`,
   `<button class="btn" data-kal-ics="${esc(e.id)}">📅 Do kalendarza w telefonie</button>${ed && e.status === "zaplanowane" ? `<button class="btn" data-kal-wykonane>✓ Wykonane</button>` : ""}<button class="btn p" data-kal-edytuj ${ed ? "" : "disabled title=\"Wymaga kodu MFA\""}>Edytuj</button>`);
  const blad = t => { const b = $("#kal-sb"); b.textContent = t; b.hidden = false; };
  document.querySelectorAll("[data-kal-przes]").forEach(b => b.onclick = async () => { try { await kalPrzesun(e, Number(b.dataset.kalPrzes) * 1440); kalSzczegoly(e.id); } catch (er) { blad(er.message); } });
  const wyk = $("[data-kal-wykonane]"); if (wyk) wyk.onclick = async () => { try { await kalZmien(e.id, { status: "wykonane" }); await kalPobierz(); rysuj(); kalSzczegoly(e.id); pokaz("Oznaczono jako wykonane."); } catch (er) { blad(er.message); } };
  $("[data-kal-edytuj]").onclick = () => kalFormularz(e);
}
async function kalZmien(id, zm) {
  const w = await zapytanie(`/rest/v1/wydarzenia?id=eq.${encodeURIComponent(id)}&select=id`, { metoda: "PATCH", body: zm, naglowki: { Prefer: "return=representation" } });
  if (!Array.isArray(w) || w.length !== 1) throw new Error("Baza nie zapisała zmiany (brak uprawnień). Potrzebny jest kod MFA.");
}
// przesuniecie o minuty (z zachowaniem dlugosci); "Cofnij" w komunikacie przywraca poprzedni termin
async function kalPrzesun(e, minuty, nowyPoczatek) {
  const p = kP(e), q = kK(e), np = nowyPoczatek || new Date(p.getTime() + minuty * 60000);
  // dni kalendarzowe (zmiana czasu letni/zimowy): przesuwamy po dacie lokalnej, nie o 24 h
  const dni = Math.round((kDz(np) - kDz(p)) / 864e5);
  const zP = nowyPoczatek || (minuty % 1440 === 0 ? kPlus(p, dni) : np), zK = minuty % 1440 === 0 && !nowyPoczatek ? kPlus(q, dni) : new Date(q.getTime() + (zP - p));
  if (zP.getTime() === p.getTime()) return;
  const stare = { poczatek: e.poczatek, koniec: e.koniec };
  await kalZmien(e.id, { poczatek: zP.toISOString(), koniec: zK.toISOString() });
  await kalPobierz(); rysuj();
  pokaz(`Przesunięto: ${e.tytul} → ${kDataTxt(zP)}${e.caly_dzien ? "" : " " + kGodz(zP)}`, async () => { await kalZmien(e.id, stare); await kalPobierz(); rysuj(); });
}

// ---------------- formularz
async function kalFormularz(e, wstepne) {
  const nowe = !e;
  if (nowe) {
    const p = (wstepne && wstepne.poczatek) || (() => { const t = new Date(); t.setMinutes(0, 0, 0); t.setHours(t.getHours() + 1); const d = kalData && kKlucz(kalData) !== kKlucz(kDzis()) ? kalData : kDzis(); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), t.getHours() < 7 || t.getHours() > 19 ? 8 : t.getHours()); })();
    e = { rodzaj: "wizja", poczatek: p.toISOString(), koniec: new Date(p.getTime() + 36e5).toISOString(), caly_dzien: !!(wstepne && wstepne.caly_dzien), przypomnienie_min: 1440, status: "zaplanowane" };
    if (e.caly_dzien) { e.poczatek = kDz(p).toISOString(); e.koniec = kPlus(kDz(p), 1).toISOString(); }
  }
  const p = kP(e), ost = e.caly_dzien ? kOstatniDzien(e) : kK(e);
  const kl = K.slice().sort((a, b) => nazwa(a).localeCompare(nazwa(b), "pl"));
  if (e.klient_id && !kl.some(k => String(k.id) === String(e.klient_id))) kl.push({ id: e.klient_id, imie_nazwisko: nazwaKlienta(e.klient_id), typ: "osoba" });
  const pole = (id, et, wart, typ = "text", extra = "") => `<label>${et}<input id="w-${id}" type="${typ}" value="${esc(wart || "")}" ${extra}></label>`;
  otworz(nowe ? "Nowe wydarzenie" : "Edytuj wydarzenie", `<form class="fl" id="kal-form" novalidate>
   <div class="kal-rodz" role="radiogroup" aria-label="Rodzaj">${Object.entries(KAL_R).map(([k, [t, c]]) => `<label style="--k:${c}"><input type="radio" name="w-rodzaj" value="${k}" ${e.rodzaj === k ? "checked" : ""}><span>${t}</span></label>`).join("")}</div>
   <label>Klient<select id="w-klient_id"><option value="">— bez klienta —</option>${kl.map(k => `<option value="${esc(k.id)}" ${String(e.klient_id) === String(k.id) ? "selected" : ""}>${esc(nazwa(k))}${k.adres ? " · " + esc(k.adres) : ""}</option>`).join("")}</select></label>
   <div class="g2">${pole("telefon", "Telefon", e.telefon, "tel", 'inputmode="tel"')}${pole("adres", "Adres inwestycji", e.adres, "text", 'autocomplete="off"')}</div>
   ${pole("tytul", "Tytuł", e.tytul, "text", 'maxlength="200" placeholder="puste = rodzaj + klient"')}
   <label class="chk"><input id="w-caly" type="checkbox" ${e.caly_dzien ? "checked" : ""}><span>Cały dzień / kilka dni</span></label>
   <div class="g2"><label>Od<span class="kal-dt"><input id="w-od-d" type="date" value="${kKlucz(p)}"><input id="w-od-g" type="time" step="900" value="${kGodz(p)}"></span></label>
   <label>Do<span class="kal-dt"><input id="w-do-d" type="date" value="${kKlucz(ost)}"><input id="w-do-g" type="time" step="900" value="${kGodz(kK(e))}"></span></label></div>
   <div class="g2"><label>Oferta<select id="w-oferta_id"><option value="">— bez oferty —</option></select></label><label>Realizacja<select id="w-realizacja_id"><option value="">— bez realizacji —</option></select></label></div>
   <div class="g2"><label>Przypomnienie<select id="w-przyp">${KAL_PRZ.map(([v, t]) => `<option value="${v}" ${(e.przypomnienie_min == null ? "" : String(e.przypomnienie_min)) === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
   <label>Status<select id="w-status">${Object.entries(KAL_ST).map(([v, t]) => `<option value="${v}" ${e.status === v ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>
   <label>Opis<textarea id="w-opis" rows="3" placeholder="co jest do zrobienia">${esc(e.opis || "")}</textarea></label>
   <label>Notatki<textarea id="w-notatki" rows="3" placeholder="np. klucze u sąsiada, wjazd od podwórza">${esc(e.notatki || "")}</textarea></label>
   <p class="err" id="kal-blad" hidden></p></form>`,
   `${nowe ? "" : `<button class="btn" id="kal-usun" style="margin-right:auto;color:var(--warn)">Usuń</button>`}<button class="btn" data-close>Anuluj</button><button class="btn p" id="kal-zapisz">${nowe ? "Dodaj" : "Zapisz zmiany"}</button>`);
  const cd = () => { const c = $("#w-caly").checked; $("#w-od-g").hidden = c; $("#w-do-g").hidden = c; };
  cd(); $("#w-caly").onchange = cd;
  let dotkniety = !nowe;
  $("#w-caly").addEventListener("change", () => { dotkniety = true; });
  document.querySelectorAll("[name=w-rodzaj]").forEach(r => r.onchange = () => { if (!dotkniety && r.value === "montaz") { $("#w-caly").checked = true; cd(); } });
  // koniec idzie za poczatkiem (zachowana dlugosc)
  let dl = kK(e) - kP(e);
  const odczyt = () => { const c = $("#w-caly").checked; return [new Date($("#w-od-d").value + "T" + (c ? "00:00" : $("#w-od-g").value || "00:00")), new Date($("#w-do-d").value + "T" + (c ? "00:00" : $("#w-do-g").value || "00:00"))]; };
  const ustawKoniec = () => { const [a] = odczyt(); if (isNaN(a)) return; const b = new Date(a.getTime() + ($("#w-caly").checked ? Math.max(0, dl - 864e5) : dl)); $("#w-do-d").value = kKlucz(b); if (!$("#w-caly").checked) $("#w-do-g").value = kGodz(b); };
  ["#w-od-d", "#w-od-g"].forEach(s => $(s).addEventListener("change", ustawKoniec));
  ["#w-do-d", "#w-do-g"].forEach(s => $(s).addEventListener("change", () => { const [a, b] = odczyt(); if (!isNaN(a) && !isNaN(b) && b >= a) dl = b - a + ($("#w-caly").checked ? 864e5 : 0); }));
  let oferty = [], realiz = [], auto = { telefon: e.telefon || "", adres: e.adres || "" };
  const zaladuj = async () => {
    const kid = $("#w-klient_id").value, so = $("#w-oferta_id"), sr = $("#w-realizacja_id");
    so.innerHTML = `<option value="">— bez oferty —</option>`; sr.innerHTML = `<option value="">— bez realizacji —</option>`; oferty = []; realiz = [];
    if (!kid) return;
    try { [oferty, realiz] = await Promise.all([zapytanie(`/rest/v1/oferty?select=id,numer,tytul,status,obiekt_id,data_oferty&klient_id=eq.${encodeURIComponent(kid)}`), zapytanie(`/rest/v1/realizacje?select=id,tytul,adres,data_zakonczenia&klient_id=eq.${encodeURIComponent(kid)}`)]); } catch (er) {}
    oferty = (oferty || []).sort((a, b) => String(b.data_oferty).localeCompare(String(a.data_oferty))); realiz = realiz || [];
    so.innerHTML += oferty.map(o => `<option value="${esc(o.id)}" ${String(e.oferta_id) === String(o.id) ? "selected" : ""}>${esc(o.numer)} – ${esc(o.tytul)}</option>`).join("");
    sr.innerHTML += realiz.map(r => `<option value="${esc(r.id)}" ${String(e.realizacja_id) === String(r.id) ? "selected" : ""}>${esc(r.tytul)}</option>`).join("");
  };
  const wpisz = (pole, w) => { const el = $("#w-" + pole); if (w && (!el.value.trim() || el.value === auto[pole])) { el.value = w; auto[pole] = w; } };
  $("#w-klient_id").onchange = async () => {
    const k = K.find(x => String(x.id) === $("#w-klient_id").value);
    if (k) { wpisz("telefon", k.telefon); wpisz("adres", k.adres); }
    e.oferta_id = e.realizacja_id = null; await zaladuj();
  };
  $("#w-oferta_id").onchange = async () => {
    const o = oferty.find(x => String(x.id) === $("#w-oferta_id").value); if (!o) return;
    try { const ob = (await zapytanie(`/rest/v1/obiekty?select=id,adres&id=eq.${encodeURIComponent(o.obiekt_id)}`) || [])[0]; if (ob) wpisz("adres", ob.adres); } catch (er) {}
  };
  $("#w-realizacja_id").onchange = () => { const r = realiz.find(x => String(x.id) === $("#w-realizacja_id").value); if (r) wpisz("adres", r.adres); };
  await zaladuj();
  $("#kal-zapisz").onclick = () => kalZapisz(e, nowe);
  $("#kal-form").onsubmit = ev => { ev.preventDefault(); kalZapisz(e, nowe); };
  if (!nowe) $("#kal-usun").onclick = () => kalUsun(e);
}
async function kalZapisz(e, nowe) {
  const v = n => $("#w-" + n).value.trim(), b = $("#kal-blad"), c = $("#w-caly").checked;
  const rodzaj = (document.querySelector("[name=w-rodzaj]:checked") || {}).value || "inne";
  document.querySelectorAll("#kal-form .inv").forEach(x => x.classList.remove("inv"));
  const bl = [], zle = (p, t) => { bl.push(t); $("#w-" + p).classList.add("inv"); };
  if (!v("od-d")) zle("od-d", "Podaj datę rozpoczęcia.");
  if (!v("do-d")) zle("do-d", "Podaj datę zakończenia.");
  let p = new Date(v("od-d") + "T" + (c ? "00:00" : v("od-g") || "08:00")), q = new Date(v("do-d") + "T" + (c ? "00:00" : v("do-g") || "09:00"));
  if (c) q = kPlus(q, 1);
  if (!bl.length && (isNaN(p) || isNaN(q))) zle("od-d", "Sprawdź datę i godzinę.");
  if (!bl.length && q < p) zle("do-d", "Koniec jest przed początkiem.");
  if (!bl.length && q - p > 92 * 864e5) zle("do-d", "Wydarzenie może trwać najwyżej 92 dni.");
  if (bl.length) { b.textContent = bl.join(" "); b.hidden = false; return; }
  const kid = v("klient_id"), tytul = v("tytul") || `${KAL_R[rodzaj][0]}${kid ? " – " + nazwaKlienta(kid) : ""}`;
  const d = { rodzaj, tytul, poczatek: p.toISOString(), koniec: q.toISOString(), caly_dzien: c, klient_id: kid ? Number(kid) : null,
              telefon: v("telefon") || null, adres: v("adres") || null, oferta_id: v("oferta_id") ? Number(v("oferta_id")) : null,
              realizacja_id: v("realizacja_id") ? Number(v("realizacja_id")) : null, przypomnienie_min: v("przyp") === "" ? null : Number(v("przyp")),
              status: v("status"), opis: v("opis") || null, notatki: v("notatki") || null };
  const pr = $("#kal-zapisz"); pr.disabled = true; pr.textContent = "Zapisywanie…";
  try {
    let id = e.id;
    if (nowe) {
      const w = await zapytanie("/rest/v1/wydarzenia?select=id", { metoda: "POST", body: d, naglowki: { Prefer: "return=representation" } });
      id = Array.isArray(w) && w[0] && w[0].id; if (!id) throw new Error("Baza nie zapisała wydarzenia (brak uprawnień). Potrzebny jest kod MFA.");
    } else await kalZmien(e.id, d);
    await kalPobierz(); kalData = kDz(p); zamknij(); rysuj();
    pokaz(nowe ? `Dodano: ${tytul} · ${kDataTxt(p)}${c ? "" : " " + kGodz(p)}` : "Zapisano zmiany w bazie.");
  } catch (er) { b.textContent = /innego klienta/.test(er.message) ? "Wybrana oferta lub realizacja należy do innego klienta." : er.message; b.hidden = false; pr.disabled = false; pr.textContent = nowe ? "Dodaj" : "Zapisz zmiany"; }
}
async function kalUsun(e) {
  const p = $("#kal-usun");
  if (p.dataset.pewne !== "1") { p.dataset.pewne = "1"; p.textContent = "Na pewno usunąć?"; return; }
  p.disabled = true;
  try {
    const w = await zapytanie(`/rest/v1/wydarzenia?id=eq.${encodeURIComponent(e.id)}&select=id`, { metoda: "DELETE", naglowki: { Prefer: "return=representation" } });
    if (!Array.isArray(w) || w.length !== 1) throw new Error("Baza nie usunęła wydarzenia (brak uprawnień). Potrzebny jest kod MFA.");
    await kalPobierz(); zamknij(); rysuj(); pokaz("Usunięto: " + e.tytul);
  } catch (er) { const b = $("#kal-blad"); b.textContent = er.message; b.hidden = false; p.disabled = false; p.textContent = "Usuń"; p.dataset.pewne = ""; }
}

// ---------------- przypomnienia: plik .ics (telefon) i powiadomienia w otwartym panelu
function kalIcs(lista) {
  const t = s => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  const utc = d => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const dzien = d => kKlucz(d).replace(/-/g, "");
  const zwin = l => { const o = []; let s = l; while (new TextEncoder().encode(s).length > 74) { let n = 74; while (new TextEncoder().encode(s.slice(0, n)).length > 74) n--; o.push(s.slice(0, n)); s = " " + s.slice(n); } o.push(s); return o.join("\r\n"); };
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//HYDMAR//Kalendarz//PL", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const e of lista) {
    const opis = [e.klient_id && "Klient: " + nazwaKlienta(e.klient_id), e.telefon && "Tel.: " + e.telefon, e.opis, e.notatki && "Notatki: " + e.notatki].filter(Boolean).join("\n");
    L.push("BEGIN:VEVENT", `UID:wydarzenie-${e.id}@panel.hydmar.eu`, `DTSTAMP:${utc(new Date())}`,
      e.caly_dzien ? `DTSTART;VALUE=DATE:${dzien(kP(e))}` : `DTSTART:${utc(kP(e))}`, e.caly_dzien ? `DTEND;VALUE=DATE:${dzien(kK(e))}` : `DTEND:${utc(kK(e))}`,
      `SUMMARY:${t(e.tytul)}`, ...(e.adres ? [`LOCATION:${t(e.adres)}`] : []), ...(opis ? [`DESCRIPTION:${t(opis)}`] : []),
      `STATUS:${e.status === "odwolane" ? "CANCELLED" : "CONFIRMED"}`);
    if (e.przypomnienie_min != null) L.push("BEGIN:VALARM", "ACTION:DISPLAY", `TRIGGER:-PT${e.przypomnienie_min}M`, `DESCRIPTION:${t(e.tytul)}`, "END:VALARM");
    L.push("END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return L.map(zwin).join("\r\n") + "\r\n";
}
function kalPobierzIcs(lista, plik) {
  const u = URL.createObjectURL(new Blob([kalIcs(lista)], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a"); a.href = u; a.download = plik; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
}
const KAL_PRZ_KLUCZ = "hydmar_przypomnienia_v1";
function kalPrzypomnienia() {
  let pokazane = {}; try { pokazane = JSON.parse(localStorage.getItem(KAL_PRZ_KLUCZ)) || {}; } catch (er) {}
  const teraz = Date.now(), nowe = [];
  for (const e of KAL) {
    if (e.status !== "zaplanowane" || e.przypomnienie_min == null) continue;
    const p = kP(e).getTime(), kiedy = p - e.przypomnienie_min * 60000, klucz = e.id + "@" + e.poczatek;
    if (teraz >= kiedy && teraz < Math.max(p, kK(e).getTime()) && teraz - kiedy < 3 * 864e5 && !pokazane[klucz]) { pokazane[klucz] = teraz; nowe.push(e); }
  }
  for (const k of Object.keys(pokazane)) if (teraz - pokazane[k] > 30 * 864e5) delete pokazane[k];
  try { localStorage.setItem(KAL_PRZ_KLUCZ, JSON.stringify(pokazane)); } catch (er) {}
  if (!nowe.length) return;
  const txt = nowe.map(e => `${e.tytul} – ${kOkres(e)}`).join("; ");
  pokaz("🔔 Przypomnienie: " + txt);
  if ("Notification" in window && Notification.permission === "granted") {
    for (const e of nowe) {
      const opcje = { body: kOkres(e) + (e.adres ? "\n" + e.adres : ""), icon: "ikona-192.png", tag: "wyd-" + e.id };
      navigator.serviceWorker && navigator.serviceWorker.getRegistration ? navigator.serviceWorker.getRegistration().then(r => r ? r.showNotification(e.tytul, opcje) : new Notification(e.tytul, opcje)).catch(() => {}) : (() => { try { new Notification(e.tytul, opcje); } catch (er) {} })();
    }
  }
}
setInterval(() => { if (S && $("#main")) { if (Date.now() - kalPobrano > 5 * 60000) kalPobierz().catch(() => {}); else kalPrzypomnienia(); } }, 60000);
function kalPulpit() {
  return kalNajblizsze(1, "Terminy: dziś i jutro").replace('class="card kal-najb"', 'class="card kal-najb kal-pulpit"').replace("</section>", `<p style="margin:6px 0 10px"><a href="#kalendarz" style="color:var(--cu2);font-weight:600">Kalendarz →</a></p></section>`);
}

// ---------------- zdarzenia
document.addEventListener("click", ev => {
  const g = s => ev.target.closest(s); let x;
  if ((x = g("[data-kal-nowe]")) && !x.disabled) return kalFormularz();
  if ((x = g("[data-kal-wyd]"))) { ev.stopPropagation(); return kalSzczegoly(x.dataset.kalWyd); }
  if ((x = g("[data-kal-widok]"))) { kalWidok = x.dataset.kalWidok; return rysuj(); }
  if ((x = g("[data-kal-krok]"))) {
    const n = Number(x.dataset.kalKrok), d = kalData;
    kalData = kalWidok === "miesiac" ? new Date(d.getFullYear(), d.getMonth() + n, 1) : kPlus(d, n * (kalWidok === "tydzien" ? 7 : 1));
    return rysuj();
  }
  if (g("[data-kal-dzis]")) { kalData = kDzis(); return rysuj(); }
  if ((x = g("[data-kal-ics]"))) { const e = KAL.find(y => String(y.id) === x.dataset.kalIcs); if (e) kalPobierzIcs([e], `hydmar-${kKlucz(kP(e))}-${e.id}.ics`); return; }
  if (g("[data-kal-powiad]")) { Notification.requestPermission().then(() => { rysuj(); if (Notification.permission === "granted") pokaz("Powiadomienia włączone. Panel przypomni o terminie, gdy jest otwarty."); }); return; }
  if ((x = g("[data-kal-oferta]"))) {
    const id = x.dataset.kalOferta; zamknij(); history.replaceState(null, "", "#oferty"); widok = "oferty";
    return pobierzOferty().then(() => otworzOferte(id)).catch(er => pokaz(er.message));
  }
  if ((x = g("[data-kal-realizacja]"))) {
    const id = x.dataset.kalRealizacja; zamknij(); history.replaceState(null, "", "#realizacje"); widok = "realizacje";
    return rzPobierz().then(() => rzOtworz(id)).catch(er => pokaz(er.message));
  }
  // klik w pusta godzine (tydzien/dzien) = nowe wydarzenie o tej godzinie
  if ((x = g("[data-kal-kol]")) && ev.target === x && aal2()) {
    const r = x.getBoundingClientRect(), min = Math.floor((ev.clientY - r.top) / KAL_H * 2) * 30, d = kZKlucza(x.dataset.kalKol);
    return kalFormularz(null, { poczatek: new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(x.dataset.h0), min) });
  }
  if ((x = g("[data-kal-dzien]"))) { kalData = kZKlucza(x.dataset.kalDzien); kalWidok = "dzien"; return rysuj(); }
});
// przeciaganie (komputer): miesiac i pasek "caly dzien" - zmiana dnia, siatka godzin - zmiana dnia i godziny
let kalDrag = null;
document.addEventListener("dragstart", ev => {
  const x = ev.target.closest && ev.target.closest("[data-kal-wyd][draggable]"); if (!x) return;
  const r = x.getBoundingClientRect();
  kalDrag = { id: x.dataset.kalWyd, z: x.dataset.kalZ, dy: ev.clientY - r.top }; kalPrzeciaganie = true;
  ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", x.dataset.kalWyd);
});
document.addEventListener("dragend", () => { kalPrzeciaganie = false; document.querySelectorAll(".kal-nad").forEach(x => x.classList.remove("kal-nad")); });
document.addEventListener("dragover", ev => {
  if (!kalDrag) return; const x = ev.target.closest("[data-kal-drop],[data-kal-kol]"); if (!x) return;
  ev.preventDefault(); document.querySelectorAll(".kal-nad").forEach(y => y !== x && y.classList.remove("kal-nad")); x.classList.add("kal-nad");
});
document.addEventListener("drop", async ev => {
  if (!kalDrag) return; const x = ev.target.closest("[data-kal-drop],[data-kal-kol]"); if (!x) return;
  ev.preventDefault(); const dr = kalDrag; kalDrag = null; kalPrzeciaganie = false;
  const e = KAL.find(y => String(y.id) === dr.id); if (!e) return;
  try {
    if (x.dataset.kalKol && !kWielodniowe(e)) {
      const r = x.getBoundingClientRect(), min = Math.max(0, Math.round(((ev.clientY - r.top - dr.dy) / KAL_H * 60) / 15) * 15), d = kZKlucza(x.dataset.kalKol);
      await kalPrzesun(e, 0, new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(x.dataset.h0), min));
    } else {
      const dni = Math.round((kZKlucza(x.dataset.kalDrop || x.dataset.kalKol) - kZKlucza(dr.z)) / 864e5);
      if (dni) await kalPrzesun(e, dni * 1440);
    }
  } catch (er) { pokaz(er.message); rysuj(); }
});
let kalRozm; addEventListener("resize", () => { clearTimeout(kalRozm); kalRozm = setTimeout(() => { if (widok === "kalendarz" && !$("#sheet").classList.contains("on")) rysuj(); }, 250); });


function start() {
  const b = bladKonfiguracji();
  if (b) { $("#ekran").innerHTML = `<div class="wejscie"><div class="card"><h1>Panel zatrzymany</h1><p class="err">${esc(b)}</p></div></div>`; return; }
  if (S) poZalogowaniu(); else ekranLogowania();
}
// ================================================================ CENTRUM ZAKUPOW I OSZCZEDNOSCI
// Narzedzie do decyzji: tylko czyta cennik (CN), faktury KSeF i ceny z internetu. Jedyny zapis to lista zakupowa
// (tabela zakupy_lista, P18, tylko Marek z MFA). Niczego nie zamawia i nie zmienia cen w cenniku ani w ofertach.
// Oszczednosci: POTENCJALNE (gdyby kupowac jak przez ostatnie 12 mies., ale taniej) liczone osobno od FAKTYCZNYCH
// (pozycje listy oznaczone "kupione": cena odniesienia z chwili decyzji minus cena zaplacona; potwierdzone faktura KSeF, jesli jest).
let ZK = null, zkCzas = 0, zkEdycja = null, zkZakl = "centrum", zkFiltr = "podwyzki", zkSzukaj = "", zkMies = "";
const ZK_PROG = 10;                       // "duza podwyzka" i "taniej w internecie" od 10% (decyzja Marka)
const zkDzis = () => new Date().toISOString().slice(0, 10);
const zkOdDaty = dni => new Date(Date.now() - dni * 864e5).toISOString().slice(0, 10);
const proc = v => (v > 0 ? "+" : "") + v.toLocaleString("pl-PL", { maximumFractionDigits: 1 }) + "%";
const zl0 = v => Number(v || 0).toLocaleString("pl-PL", { maximumFractionDigits: 0 }) + " zł";
const MIES = ["styczeń", "luty", "marzec", "kwiecień", "maj", "czerwiec", "lipiec", "sierpień", "wrzesień", "październik", "listopad", "grudzień"];
const zkMiesN = m => { const [r, n] = m.split("-"); return MIES[+n - 1] + " " + r; };

async function pobierzZakupy() {
  await pobierzCennik();
  const [fakt, poz] = await Promise.all([
    zapytanie("/rest/v1/faktury_zakupowe?select=id,dostawca_id,data,suma_netto,numer"),
    zapytanie("/rest/v1/faktury_pozycje?select=id,faktura_id,dopasowany_pd_id,ilosc,cena_netto,wartosc_netto,decyzja")]);
  let lista = [], listaBlad = "";
  try { lista = await zapytanie("/rest/v1/zakupy_lista?select=*&order=utworzono.desc") || []; } catch (e) { listaBlad = e.message; }
  ZK = { fakt: fakt || [], poz: poz || [], lista, listaBlad }; zkCzas = Date.now();
  zkLicz();
}
// zakupy z faktur w jednostce bazowej produktu (cena / przelicznik), najnowsze pierwsze
function zkLicz() {
  const F = {}; for (const f of ZK.fakt) F[f.id] = f;
  const pdW = {}; for (const x of CN.pd) pdW[x.id] = x;
  const zak = {};   // produkt_id -> [{data, dost, pd, cena, ilosc, wart}]
  for (const p of ZK.poz) {
    const pd = pdW[p.dopasowany_pd_id], f = F[p.faktura_id]; if (!pd || !f || p.decyzja === "pomin" || !(Number(p.ilosc) > 0)) continue;
    const prz = Number(pd.przelicznik || 1);
    (zak[pd.produkt_id] = zak[pd.produkt_id] || []).push({ data: f.data, dost: pd.dostawca_id, pd: pd.id, cena: Number(p.cena_netto) / prz, ilosc: Number(p.ilosc) * prz, wart: Number(p.wartosc_netto) });
  }
  const od12 = zkOdDaty(365), A = {};
  for (const [pid, l] of Object.entries(zak)) {
    l.sort((a, b) => String(b.data).localeCompare(String(a.data)));
    const ost = l[0], pop = l.find(z => z.data < ost.data && Math.abs(z.cena - ost.cena) >= 0.005) || null;
    const r12 = l.filter(z => z.data >= od12), min = l.reduce((m, z) => z.data >= od12 && (!m || z.cena < m.cena) ? z : m, null);
    A[pid] = { pid, zak: l, ost, pop, min: min || ost, zm: pop && pop.cena > 0 ? 100 * (ost.cena - pop.cena) / pop.cena : 0,
      ilosc12: r12.reduce((s, z) => s + z.ilosc, 0), wart12: r12.reduce((s, z) => s + z.wart, 0), razy12: r12.length,
      sredniaIlosc: r12.length ? r12.reduce((s, z) => s + z.ilosc, 0) / r12.length : ost.ilosc };
  }
  ZK.A = A;
  // ten sam produkt (ten sam rekord w cenniku: polaczony recznie albo po EAN) z aktualna cena u >= 2 dostawcow
  ZK.wielu = [];
  const akt = {}; for (const a of CN.akt) (akt[a.produkt_id] = akt[a.produkt_id] || []).push(a);
  for (const [pid, l] of Object.entries(akt)) {
    const dost = [...new Map(l.sort((a, b) => Number(a.cena_jm_bazowa) - Number(b.cena_jm_bazowa)).map(a => [String(a.dostawca_id), a])).values()];
    if (dost.length < 2) continue;
    const naj = dost[0], an = A[pid], placono = an ? an.ost.cena : null;
    const osz = an && placono > Number(naj.cena_jm_bazowa) && String(an.ost.dost) !== String(naj.dostawca_id) ? (placono - Number(naj.cena_jm_bazowa)) * an.ilosc12 : 0;
    ZK.wielu.push({ pid, dost, naj, an, placono, osz });
  }
  ZK.wielu.sort((a, b) => b.osz - a.osz);
  // taniej w internecie (ta sama regula co znacznik w cenniku); koszt calkowity dla typowej ilosci z ostatnich zakupow, z wysylka
  ZK.net = [];
  for (const p of CN.prod) {
    if (!p.aktywny || !cnNetTaniej(p.id)) continue;
    const c = cnNetNaj(p.id), n = cnNajlepsza(p.id), an = A[p.id];
    const ilosc = Math.max(1, Math.ceil(an ? an.sredniaIlosc : 1));
    const netJm = cnNetJm(c) / (1 + VAT_ZAKUPU / 100), wys = Number(c.wysylka_brutto || 0) / (1 + VAT_ZAKUPU / 100);
    const hurt = Number(n.cena_jm_bazowa) * ilosc, internet = netJm * ilosc + wys;
    const osz12 = an ? Math.max(0, (Number(n.cena_jm_bazowa) - netJm) * an.ilosc12 - wys * an.razy12) : 0;
    ZK.net.push({ p, c, n, an, ilosc, netJm, wys, hurt, internet, roznica: hurt - internet, procent: hurt > 0 ? 100 * (internet - hurt) / hurt : 0, osz12 });
  }
  ZK.net.sort((a, b) => b.roznica - a.roznica);
  // faktyczne oszczednosci z listy: tylko pozycje "kupione"; potwierdzenie faktura KSeF tego dostawcy po dacie decyzji
  ZK.fakt12 = ZK.fakt.filter(f => f.data >= od12);
  ZK.real = ZK.lista.filter(l => l.status === "kupione" && l.cena_odniesienia_netto != null).map(l => {
    let cena = Number(l.cena_wybrana_netto), potw = null;
    if (l.zrodlo === "dostawca" && l.pd_id) {
      const od = String(l.data_decyzji || l.utworzono).slice(0, 10);
      const f = ((A[l.produkt_id] || {}).zak || []).filter(z => String(z.pd) === String(l.pd_id) && z.data >= od).sort((a, b) => String(a.data).localeCompare(String(b.data)))[0];
      if (f) { cena = f.cena; potw = f.data; }
    }
    const wys = Number(l.wysylka_netto || 0), kwota = (Number(l.cena_odniesienia_netto) - cena) * Number(l.ilosc) - wys;
    return { l, cena, potw, kwota, mies: String(l.kupiono || l.data_decyzji || "").slice(0, 7) };
  });
}
const zkPotencjalne = () => ZK.wielu.reduce((s, w) => s + w.osz, 0) + ZK.net.reduce((s, n) => s + n.osz12, 0);
const zkPodwyzki = (prog = 0.5, dni = 9999) => Object.values(ZK.A).filter(a => a.pop && a.zm >= prog && a.ost.data >= zkOdDaty(dni));
const zkWplyw = a => (a.ost.cena - (a.pop ? a.pop.cena : a.ost.cena)) * Math.max(a.ilosc12, a.ost.ilosc);
const zkLink = (zakl, t) => `<a href="#zakupy" data-zk-zakl="${zakl}" style="color:var(--cu2);font-weight:600">${t}</a>`;
const zkDoListy = (pid, extra = "") => `<button class="btn" data-zk-dodaj="${esc(pid)}" ${extra} ${aal2() && !ZK.listaBlad ? "" : "disabled title=\"Wymaga kodu MFA\""}>+ Do listy</button>`;

function zakupyWidok() {
  if (!ZK) return `<div class="ladowanie">Pobieranie danych zakupowych…</div>`;
  const naListe = ZK.lista.filter(l => l.status === "do_kupienia" || l.status === "zamowione").length;
  const zakl = [["centrum", "Centrum"], ["ceny", "Ceny"], ["dostawcy", "Dostawcy"], ["internet", "Internet" + (ZK.net.length ? ` (${ZK.net.length})` : "")], ["lista", "Lista" + (naListe ? ` (${naListe})` : "")], ["wydatki", "Wydatki"], ["oszczednosci", "Oszczędności"]];
  const tresc = { centrum: zkCentrum, ceny: zkCeny, dostawcy: zkDostawcy, internet: zkInternet, lista: zkLista, wydatki: zkWydatki, oszczednosci: zkOszczednosci }[zkZakl] || zkCentrum;
  return `${pasekMfa()}<div class="head"><div><h1>Centrum zakupów</h1><p>${ZK.fakt.length} faktur KSeF · ${Object.keys(ZK.A).length} kupowanych produktów · decyzje podejmujesz Ty – nic nie jest zamawiane ani zmieniane automatycznie</p></div><button class="btn p" data-zk-dodaj="" ${aal2() && !ZK.listaBlad ? "" : "disabled title=\"Wymaga kodu MFA\""}>+ Do listy zakupów</button></div>
  <div class="bar"><div class="seg zk-seg" role="group" aria-label="Widok zakupów">${zakl.map(([v, t]) => `<button data-zk-zakl="${v}" aria-pressed="${zkZakl === v}">${t}</button>`).join("")}</div><button class="btn" data-odswiez>Odśwież</button></div>
  ${tresc()}`;
}

// ---------------------------------------------------------------- 7. CENTRUM (panel glowny)
function zkCentrum() {
  const pot = zkPotencjalne(), duze = zkPodwyzki(ZK_PROG, 60).sort((a, b) => zkWplyw(b) - zkWplyw(a));
  const real = ZK.real.reduce((s, r) => s + r.kwota, 0), mies = zkDzis().slice(0, 7), realM = ZK.real.filter(r => r.mies === mies).reduce((s, r) => s + r.kwota, 0);
  const czeka = ZK.lista.filter(l => l.status === "do_kupienia" && (Date.now() - new Date(l.utworzono)) > 7 * 864e5).length;
  const bezZrodla = ZK.lista.filter(l => l.status === "do_kupienia" && !l.zrodlo).length;
  const wn = cnOczekujace().length;
  const uwaga = [
    ...duze.slice(0, 5).map(a => `<li><b>${esc(bezFikc(cnProd(a.pid).nazwa))}</b> podrożał ${proc(a.zm)} u ${esc(bezFikc(cnDost(a.ost.dost)))} (${zl(a.pop.cena)} → ${zl(a.ost.cena)}, ${esc(a.ost.data)})</li>`),
    wn ? `<li><b>${wn} ${wn === 1 ? "zmiana ceny czeka" : "zmian cen czeka"}</b> na Twoją decyzję w <a href="#cennik" style="color:var(--cu2);font-weight:600">Cenniku</a></li>` : "",
    czeka ? `<li><b>${czeka}</b> poz. na liście zakupów czeka ponad tydzień</li>` : "",
    bezZrodla ? `<li><b>${bezZrodla}</b> poz. na liście bez wybranego dostawcy</li>` : ""].filter(Boolean);
  const dostRank = zkRankingDostawcow().filter(d => d.wspolne > 0).sort((a, b) => b.najtanszy / b.wspolne - a.najtanszy / a.wspolne).slice(0, 4);
  return `<div class="figs"><div class="card fig1 hero"><span>Możliwa oszczędność</span><b>${zl0(pot)}</b><small>potencjalna, przy zakupach jak przez ostatnie 12 mies.</small></div>
   <div class="card fig1"><span>Podrożało ≥${ZK_PROG}% (60 dni)</span><b style="color:${duze.length ? "var(--warn)" : "inherit"}">${duze.length}</b><small>${zkLink("ceny", "Analiza cen →")}</small></div>
   <div class="card fig1"><span>Taniej w internecie</span><b>${ZK.net.length}</b><small>${zkLink("internet", "Sprawdź oferty →")}</small></div>
   <div class="card fig1"><span>Zaoszczędzone faktycznie</span><b style="color:${real < 0 ? "var(--warn)" : "inherit"}">${zl0(real)}</b><small>w tym ${MIES[new Date().getMonth()]}: ${zl0(realM)}</small></div></div>
  <section class="card zk-sek"><h2>Wymaga uwagi</h2>${uwaga.length ? `<ul class="zk-ul">${uwaga.join("")}</ul>` : `<p class="note">Nic pilnego – brak dużych podwyżek i zaległych zakupów.</p>`}</section>
  <div class="two"><section class="card zk-sek"><h2>Gdzie kupić taniej</h2>${ZK.net.length ? `<ul class="zk-ul">${ZK.net.slice(0, 5).map(n => `<li><b>${esc(bezFikc(n.p.nazwa))}</b> – ${esc(n.c.sklep)}: ${proc(n.procent)} z wysyłką (${zl(n.internet)} zamiast ${zl(n.hurt)} netto za ${liczba(n.ilosc)} ${esc(n.p.jm_bazowa)})</li>`).join("")}</ul>` : `<p class="note">Żaden produkt nie jest teraz o ${ZK_PROG}% tańszy w internecie.</p>`}<p>${zkLink("internet", "Wszystkie oferty →")}</p></section>
   <section class="card zk-sek"><h2>Gdzie przepłacamy</h2>${ZK.wielu.filter(w => w.osz > 0).length ? `<ul class="zk-ul">${ZK.wielu.filter(w => w.osz > 0).slice(0, 5).map(w => `<li><b>${esc(bezFikc(cnProd(w.pid).nazwa))}</b>: kupujesz u ${esc(bezFikc(cnDost(w.an.ost.dost)))} po ${zl(w.placono)}, u ${esc(bezFikc(cnDost(w.naj.dostawca_id)))} ${zl(w.naj.cena_jm_bazowa)} – ok. ${zl0(w.osz)}/rok</li>`).join("")}</ul>` : `<p class="note">Brak produktów, za które płacisz więcej niż u innego Twojego dostawcy.</p>`}<p>${zkLink("dostawcy", "Porównanie dostawców →")}</p></section></div>
  <div class="two"><section class="card zk-sek"><h2>Najkorzystniejsi dostawcy</h2>${dostRank.length ? `<ul class="zk-ul">${dostRank.map(d => `<li><b>${esc(bezFikc(d.nazwa))}</b> – najtańszy w ${d.najtanszy} z ${d.wspolne} wspólnych produktów · wydatki 12 mies. ${zl0(d.wydatki)}</li>`).join("")}</ul>` : `<p class="note">Za mało wspólnych produktów u kilku dostawców, żeby je uczciwie porównać. Największe wydatki: ${zkRankingDostawcow().slice(0, 3).map(d => esc(bezFikc(d.nazwa)) + " " + zl0(d.wydatki)).join(", ")}.</p>`}<p>${zkLink("dostawcy", "Ranking dostawców →")}</p></section>
   <section class="card zk-sek"><h2>Lista zakupów</h2>${zkListaSkrot()}<p>${zkLink("lista", "Otwórz listę →")}</p></section></div>`;
}

// ---------------------------------------------------------------- 1. ANALIZA CEN
function zkCeny() {
  const q = zkSzukaj.trim().toLowerCase();
  let l = Object.values(ZK.A).filter(a => cnProd(a.pid));
  if (zkFiltr === "podwyzki") l = l.filter(a => a.pop && a.zm >= 0.5);
  else if (zkFiltr === "duze") l = l.filter(a => a.pop && a.zm >= ZK_PROG);
  else if (zkFiltr === "obnizki") l = l.filter(a => a.pop && a.zm <= -0.5);
  if (q) l = l.filter(a => bezFikc(cnProd(a.pid).nazwa).toLowerCase().includes(q));
  l.sort(zkFiltr === "obnizki" ? (a, b) => zkWplyw(a) - zkWplyw(b) : zkFiltr === "wszystkie" ? (a, b) => b.wart12 - a.wart12 : (a, b) => zkWplyw(b) - zkWplyw(a));
  const f = [["podwyzki", "Podwyżki"], ["duze", `Podwyżki ≥${ZK_PROG}%`], ["obnizki", "Obniżki"], ["wszystkie", "Wszystkie"]];
  return `<div class="bar"><label class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input id="zk-szukaj" type="search" placeholder="Szukaj produktu…" value="${esc(zkSzukaj)}" aria-label="Szukaj produktu"></label>
   <div class="seg" role="group" aria-label="Filtr cen">${f.map(([v, t]) => `<button data-zk-filtr="${v}" aria-pressed="${zkFiltr === v}">${t}</button>`).join("")}</div></div>
  <p class="note">Ceny netto za jednostkę z cennika, z faktur KSeF. Kolejność: wg wpływu na koszty (zmiana ceny × ilość kupiona w 12 mies.).</p>
  <div class="card list"><div class="lh lh-zk"><span>Produkt</span><span>Ostatnia cena</span><span>Poprzednia</span><span>Zmiana</span><span>Najniższa 12 mies.</span><span></span></div>
  ${l.slice(0, 200).map(a => { const p = cnProd(a.pid);
    return `<div class="row row-zk"><span class="who"><b>${esc(bezFikc(p.nazwa))}</b><small>${esc(bezFikc(cnDost(a.ost.dost)))} · kupiono ${a.razy12}× w 12 mies. (${liczba(Math.round(a.ilosc12 * 100) / 100)} ${esc(p.jm_bazowa)})</small></span>
     <span class="kw">${zl(a.ost.cena)}<small>${esc(a.ost.data)}</small></span><span class="kw">${a.pop ? zl(a.pop.cena) + `<small>${esc(a.pop.data)}</small>` : "–"}</span>
     <span class="kw">${a.pop ? `<em class="trend ${a.zm > 0 ? "gora" : "dol"}">${a.zm > 0 ? "▲" : "▼"} ${Math.abs(a.zm).toLocaleString("pl-PL", { maximumFractionDigits: 1 })}%</em>` : "–"}</span>
     <span class="kw">${zl(a.min.cena)}<small>${esc(bezFikc(cnDost(a.min.dost)))}</small></span><span>${zkDoListy(a.pid)}</span></div>`; }).join("") || `<div class="empty">Brak produktów dla tego filtra.</div>`}</div>
  ${l.length > 200 ? `<p class="note">Pokazano 200 z ${l.length} – zawęź wyszukiwaniem.</p>` : ""}`;
}

// ---------------------------------------------------------------- 2. PORÓWNANIE DOSTAWCÓW
function zkRankingDostawcow() {
  const od = zkOdDaty(365), R = {};
  for (const d of CN.dost) R[d.id] = { id: d.id, nazwa: d.nazwa, aktywny: d.aktywny, wydatki: 0, faktur: 0, produkty: new Set(), podwyzki: 0, wspolne: 0, najtanszy: 0 };
  for (const f of ZK.fakt) if (f.data >= od && R[f.dostawca_id]) { R[f.dostawca_id].wydatki += Number(f.suma_netto || 0); R[f.dostawca_id].faktur++; }
  for (const a of Object.values(ZK.A)) for (const z of a.zak) if (z.data >= od && R[z.dost]) R[z.dost].produkty.add(a.pid);
  for (const a of zkPodwyzki(0.5, 365)) if (R[a.ost.dost]) R[a.ost.dost].podwyzki++;
  for (const w of ZK.wielu) { for (const d of w.dost) if (R[d.dostawca_id]) R[d.dostawca_id].wspolne++; if (R[w.naj.dostawca_id]) R[w.naj.dostawca_id].najtanszy++; }
  return Object.values(R).filter(r => r.faktur || r.wspolne).sort((a, b) => b.wydatki - a.wydatki);
}
function zkDostawcy() {
  const rank = zkRankingDostawcow();
  return `<section class="card zk-sek"><h2>Te same produkty u różnych dostawców</h2>
  <p class="note">Tylko produkty, które w cenniku są jednym rekordem z cenami od kilku dostawców (połączone ręcznie albo rozpoznane po kodzie EAN) – identyczność towaru jest pewna. Ceny netto w jednostce z cennika (przelicznik opakowań uwzględniony). Hurtownie nie podają kosztu dostawy – nie jest doliczany.</p>
  ${ZK.wielu.length ? `<div class="list"><div class="lh lh-zkd"><span>Produkt</span><span>Ceny u dostawców</span><span>Ostatnio kupione</span><span>Możliwa oszczędność / rok</span><span></span></div>${ZK.wielu.map(w => { const p = cnProd(w.pid);
    return `<div class="row row-zkd"><span class="who"><b>${esc(bezFikc(p.nazwa))}</b><small>${esc(p.jm_bazowa)}</small></span>
     <span class="c">${w.dost.map((d, i) => `${i ? "" : "<b>"}${esc(bezFikc(cnDost(d.dostawca_id)))}: ${zl(d.cena_jm_bazowa)}${i ? "" : " (najtaniej)</b>"}`).join("<br>")}</span>
     <span class="kw">${w.an ? zl(w.placono) + `<small>${esc(bezFikc(cnDost(w.an.ost.dost)))}, ${esc(w.an.ost.data)}</small>` : "–"}</span>
     <span class="kw">${w.osz > 0 ? `<b style="color:var(--ok,#2f7d4f)">${zl(w.osz)}</b><small>potencjalnie</small>` : "–"}</span><span>${zkDoListy(w.pid)}</span></div>`; }).join("")}</div>` : `<p class="empty">Na razie żaden produkt nie ma aktualnej ceny u dwóch dostawców. Pojawią się tu same, gdy kupisz ten sam towar (z kodem EAN) w innej hurtowni.</p>`}</section>
  <section class="card zk-sek"><h2>Ranking dostawców (12 mies.)</h2><div class="list"><div class="lh lh-zkr"><span>Dostawca</span><span>Wydatki netto</span><span>Faktur</span><span>Produktów</span><span>Podwyżek</span><span>Najtańszy we wspólnych</span></div>
  ${rank.map(r => `<div class="row row-zkr"><span class="who"><b>${esc(bezFikc(r.nazwa))}</b>${r.aktywny ? "" : "<small>dostawca kosztowy</small>"}</span><span class="kw">${zl(r.wydatki)}</span><span class="kw">${r.faktur}</span><span class="kw">${r.produkty.size}</span><span class="kw">${r.podwyzki || "–"}</span><span class="kw">${r.wspolne ? r.najtanszy + " z " + r.wspolne : "–"}</span></div>`).join("") || `<div class="empty">Brak faktur.</div>`}</div></section>`;
}

// ---------------------------------------------------------------- 3. ZAKUPY INTERNETOWE (na bazie cen z cennika P12)
function zkInternet() {
  return `<p class="note">Produkty co najmniej ${ZK_PROG}% tańsze w sklepie internetowym niż najtańsza cena zakupu w Twoich hurtowniach (ta sama reguła co znacznik 🌐 w Cenniku; linki dodajesz i sprawdzasz w karcie produktu w Cenniku). Koszt całkowity: typowa ilość z Twoich zakupów + wysyłka, netto (VAT ${VAT_ZAKUPU}% odliczasz).</p>
  ${ZK.net.length ? `<div class="card list"><div class="lh lh-zkn"><span>Produkt / sklep</span><span>Ilość</span><span>Hurtownia</span><span>Internet z wysyłką</span><span>Różnica</span><span></span></div>${ZK.net.map(n => `<div class="row row-zkn">
    <span class="who"><b>${esc(bezFikc(n.p.nazwa))}</b><small><a href="${esc(n.c.url)}" target="_blank" rel="noopener noreferrer" style="color:var(--cu2)">${esc(n.c.sklep)} ↗</a>${n.c.pewnosc === "prawdopodobne" ? " · odpowiednik" : ""} · sprawdzono ${esc(String(n.c.sprawdzono).slice(0, 10))}</small></span>
    <span class="kw">${liczba(n.ilosc)} ${esc(n.p.jm_bazowa)}</span><span class="kw">${zl(n.hurt)}<small>${esc(bezFikc(cnDost(n.n.dostawca_id)))}</small></span>
    <span class="kw">${zl(n.internet)}<small>${n.wys ? "w tym wysyłka " + zl(n.wys) : "bez kosztu wysyłki"} · brutto ${zl(n.internet * (1 + VAT_ZAKUPU / 100))}</small></span>
    <span class="kw"><b style="color:${n.roznica > 0 ? "var(--ok,#2f7d4f)" : "var(--warn)"}">${n.roznica > 0 ? "−" + zl(n.roznica) : "+" + zl(-n.roznica)}</b><small>${proc(n.procent)}${n.roznica <= 0 ? " – wysyłka zjada zysk" : ""}</small></span>
    <span>${zkDoListy(n.p.id, `data-zk-net="${esc(n.c.id)}"`)}</span></div>`).join("")}</div>` : `<div class="card"><p class="empty">Żaden produkt nie jest teraz o ${ZK_PROG}% tańszy w internecie. Linki do sklepów dodajesz w Cenniku (karta produktu → „Ceny w internecie”), a automat co noc sprawdza ceny.</p></div>`}`;
}

// ---------------------------------------------------------------- 5. WYDATKI
function zkWydatki() {
  const M = {}; for (const f of ZK.fakt) { const m = String(f.data).slice(0, 7); (M[m] = M[m] || { suma: 0, d: {} }); M[m].suma += Number(f.suma_netto || 0); M[m].d[f.dostawca_id] = (M[m].d[f.dostawca_id] || 0) + Number(f.suma_netto || 0); }
  const mies = Object.keys(M).sort().reverse(); if (!zkMies || !M[zkMies]) zkMies = mies[0] || "";
  const i = mies.indexOf(zkMies), poprz = mies[i + 1], m = M[zkMies] || { suma: 0, d: {} }, p = poprz ? M[poprz] : null;
  const maks = Math.max(1, ...mies.slice(0, 12).map(x => M[x].suma));
  const dost = Object.entries(m.d).sort((a, b) => b[1] - a[1]);
  const prod = Object.values(ZK.A).filter(a => cnProd(a.pid) && a.razy12);
  const zm = (a, b) => b ? `<em class="trend ${a > b ? "gora" : "dol"}">${a > b ? "▲" : "▼"} ${Math.abs(100 * (a - b) / b).toLocaleString("pl-PL", { maximumFractionDigits: 0 })}%</em>` : "";
  return `<div class="two"><section class="card zk-sek"><h2>Wydatki miesięczne (netto, faktury KSeF)</h2><div class="zk-wykres">${mies.slice(0, 12).reverse().map(x => `<button class="zk-sl ${x === zkMies ? "on" : ""}" data-zk-mies="${x}" title="${esc(zkMiesN(x))}: ${zl(M[x].suma)}"><span style="height:${Math.max(2, 100 * M[x].suma / maks)}%"></span><small>${x.slice(5)}</small></button>`).join("")}</div>
    <p class="note">Kliknij słupek, żeby zobaczyć miesiąc.</p></section>
   <section class="card zk-sek"><h2>${esc(zkMiesN(zkMies || "2026-01"))}</h2><p style="font:700 28px/1.2 'Inter Tight',sans-serif;margin:4px 0">${zl(m.suma)} ${p ? zm(m.suma, p.suma) : ""}</p><p class="note">${p ? `poprzedni miesiąc (${esc(zkMiesN(poprz))}): ${zl(p.suma)}` : "brak poprzedniego miesiąca"}</p></section></div>
  <section class="card zk-sek"><h2>Dostawcy w miesiącu: ${esc(zkMiesN(zkMies || "2026-01"))}</h2><div class="list"><div class="lh lh-zkw"><span>Dostawca</span><span>Wydatki</span><span>Poprzedni miesiąc</span><span>Zmiana</span></div>
   ${dost.map(([id, v]) => `<div class="row row-zkw"><span class="who"><b>${esc(bezFikc(cnDost(id)))}</b></span><span class="kw">${zl(v)}</span><span class="kw">${p && p.d[id] ? zl(p.d[id]) : "–"}</span><span class="kw">${p && p.d[id] ? zm(v, p.d[id]) : p ? "nowy" : "–"}</span></div>`).join("") || `<div class="empty">Brak faktur w tym miesiącu.</div>`}</div></section>
  <div class="two"><section class="card zk-sek"><h2>Największe koszty (12 mies.)</h2><ol class="zk-ol">${prod.slice().sort((a, b) => b.wart12 - a.wart12).slice(0, 10).map(a => `<li><span>${esc(bezFikc(cnProd(a.pid).nazwa))}</span><b>${zl(a.wart12)}</b></li>`).join("")}</ol></section>
   <section class="card zk-sek"><h2>Najczęściej kupowane (12 mies.)</h2><ol class="zk-ol">${prod.slice().sort((a, b) => b.razy12 - a.razy12 || b.wart12 - a.wart12).slice(0, 10).map(a => `<li><span>${esc(bezFikc(cnProd(a.pid).nazwa))}</span><b>${a.razy12}×</b></li>`).join("")}</ol></section></div>`;
}

// ---------------------------------------------------------------- 4. LISTA ZAKUPOWA
// propozycja najkorzystniejszego zrodla: najtanszy dostawca vs najtansza dostepna oferta internetowa (koszt z wysylka dla tej ilosci)
function zkPropozycja(pid, ilosc) {
  const n = cnNajlepsza(pid), c = cnNetNaj(pid), o = [];
  if (n) o.push({ zrodlo: "dostawca", pd_id: n.pd_id, nazwa: bezFikc(cnDost(n.dostawca_id)), cena: Number(n.cena_jm_bazowa), wys: 0 });
  if (c) o.push({ zrodlo: "internet", cena_internetowa_id: c.id, nazwa: c.sklep, sklep: c.sklep, url: c.url, cena: cnNetJm(c) / (1 + VAT_ZAKUPU / 100), wys: Number(c.wysylka_brutto || 0) / (1 + VAT_ZAKUPU / 100) });
  return o.sort((a, b) => (a.cena * ilosc + a.wys) - (b.cena * ilosc + b.wys))[0] || null;
}
function zkOpcje(pid) {
  const o = CN.akt.filter(a => String(a.produkt_id) === String(pid)).map(a => ({ zrodlo: "dostawca", pd_id: a.pd_id, nazwa: bezFikc(cnDost(a.dostawca_id)), cena: Number(a.cena_jm_bazowa), wys: 0, info: "cena z " + a.data_ceny }));
  for (const c of ((CN.net && CN.net[pid]) || [])) if (c.dostepny !== false) o.push({ zrodlo: "internet", cena_internetowa_id: c.id, nazwa: c.sklep, sklep: c.sklep, url: c.url, cena: cnNetJm(c) / (1 + VAT_ZAKUPU / 100), wys: Number(c.wysylka_brutto || 0) / (1 + VAT_ZAKUPU / 100), info: "sprawdzono " + String(c.sprawdzono).slice(0, 10) });
  return o.sort((a, b) => a.cena + a.wys - (b.cena + b.wys));
}
const zkOdniesienie = pid => { const a = ZK.A[pid]; if (a) return { cena: a.ost.cena, dost: a.ost.dost }; const n = cnNajlepsza(pid); return n ? { cena: Number(n.cena_jm_bazowa), dost: n.dostawca_id } : { cena: null, dost: null }; };
const zkZrodloNazwa = l => l.zrodlo === "dostawca" ? bezFikc(cnDost((cnPd(l.pd_id) || {}).dostawca_id)) : l.zrodlo === "internet" ? l.sklep : null;
function zkListaSkrot() {
  const akt = ZK.lista.filter(l => l.status === "do_kupienia" || l.status === "zamowione");
  if (ZK.listaBlad) return `<p class="note">Lista zakupów jeszcze niedostępna (${esc(ZK.listaBlad)}).</p>`;
  if (!akt.length) return `<p class="note">Lista jest pusta. Dodawaj produkty przyciskiem „+ Do listy”.</p>`;
  const war = akt.reduce((s, l) => s + Number(l.cena_wybrana_netto || 0) * Number(l.ilosc) + Number(l.wysylka_netto || 0), 0);
  return `<p style="margin:4px 0"><b>${akt.length}</b> poz. · do kupienia ${akt.filter(l => l.status === "do_kupienia").length}, zamówione ${akt.filter(l => l.status === "zamowione").length} · ok. ${zl(war)} netto</p>`;
}
function zkLista() {
  if (ZK.listaBlad) return `<div class="card"><p class="empty">Lista zakupów jest niedostępna: ${esc(ZK.listaBlad)}</p></div>`;
  const akt = ZK.lista.filter(l => l.status === "do_kupienia" || l.status === "zamowione"), ed = aal2() ? "" : "disabled title=\"Wymaga kodu MFA\"";
  const G = {}; for (const l of akt) { const k = l.zrodlo ? zkZrodloNazwa(l) : "Nie wybrano dostawcy"; (G[k] = G[k] || []).push(l); }
  const grupy = Object.entries(G).sort((a, b) => a[0] === "Nie wybrano dostawcy" ? 1 : b[0] === "Nie wybrano dostawcy" ? -1 : a[0].localeCompare(b[0], "pl"));
  const wiersz = l => { const p = cnProd(l.produkt_id) || { nazwa: "produkt " + l.produkt_id, jm_bazowa: "" }, pr = l.zrodlo ? null : zkPropozycja(l.produkt_id, Number(l.ilosc));
    const cena = l.zrodlo ? Number(l.cena_wybrana_netto) : pr && pr.cena, war = cena != null ? cena * Number(l.ilosc) + Number((l.zrodlo ? l.wysylka_netto : pr && pr.wys) || 0) : null;
    const odn = l.cena_odniesienia_netto != null ? Number(l.cena_odniesienia_netto) : null, osz = odn != null && cena != null ? (odn - cena) * Number(l.ilosc) - Number((l.zrodlo ? l.wysylka_netto : pr && pr.wys) || 0) : null;
    const kod = l.zrodlo === "dostawca" ? (cnPd(l.pd_id) || {}).kod_dostawcy : "";
    return `<div class="row row-zkl"><span class="who"><b>${esc(bezFikc(p.nazwa))}</b><small>${liczba(l.ilosc)} ${esc(p.jm_bazowa)}${kod ? " · kod " + esc(kod) : ""}${l.status === "zamowione" ? " · <b>zamówione</b>" : ""}${l.notatka ? " · " + esc(l.notatka) : ""}${!l.zrodlo && pr ? ` · proponuję: ${esc(pr.nazwa)}` : ""}</small></span>
     <span class="kw">${cena != null ? zl(cena) : "brak ceny"}<small>${l.zrodlo === "internet" && l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" style="color:var(--cu2)">sklep ↗</a>` : "za jm"}</small></span>
     <span class="kw">${war != null ? zl(war) : "–"}<small>${osz != null && Math.abs(osz) >= 0.01 ? (osz > 0 ? "taniej o " + zl(osz) : "drożej o " + zl(-osz)) + " wzgl. ostatniego zakupu" : "jak ostatnio"}</small></span>
     <span class="akcje"><button class="btn" data-zk-edytuj="${esc(l.id)}" ${ed}>Zmień</button>${l.status === "do_kupienia" ? `<button class="btn" data-zk-status="zamowione" data-id-l="${esc(l.id)}" ${ed}>Zamówione</button>` : ""}<button class="btn p" data-zk-status="kupione" data-id-l="${esc(l.id)}" ${ed}>Kupione</button></span></div>`; };
  const sumaG = l => l.reduce((s, x) => { const pr = x.zrodlo ? null : zkPropozycja(x.produkt_id, Number(x.ilosc)); const c = x.zrodlo ? Number(x.cena_wybrana_netto) : pr && pr.cena; return s + (c != null ? c * Number(x.ilosc) + Number((x.zrodlo ? x.wysylka_netto : pr && pr.wys) || 0) : 0); }, 0);
  return `<p class="note">Lista do przygotowania zamówień – nic nie jest wysyłane do hurtowni. „Kopiuj zamówienie” kopiuje gotową listę (kody, ilości) do wklejenia w e-mail lub SMS. „Kupione” zapisuje decyzję do raportu oszczędności.</p>
  ${grupy.length ? grupy.map(([k, l]) => `<section class="card zk-sek"><div class="zk-gh"><h2>${esc(k)}</h2><span class="kw">${zl(sumaG(l))} netto</span>${k !== "Nie wybrano dostawcy" ? `<button class="btn" data-zk-kopiuj="${esc(k)}">Kopiuj zamówienie</button>` : ""}</div><div class="list">${l.map(wiersz).join("")}</div></section>`).join("") : `<div class="card"><p class="empty">Lista jest pusta. Dodaj produkt przyciskiem „+ Do listy zakupów” albo z zakładek Ceny, Dostawcy, Internet.</p></div>`}
  ${ZK.lista.filter(l => l.status === "kupione" || l.status === "anulowane").length ? `<p class="note">Kupione i anulowane pozycje są w zakładce ${zkLink("oszczednosci", "Oszczędności → historia decyzji")}.</p>` : ""}`;
}
function zkFormularz(pid, lid, netId) {
  const l = lid ? ZK.lista.find(x => String(x.id) === String(lid)) : null; pid = l ? l.produkt_id : pid; zkEdycja = l ? l.id : null;
  const prod = CN.prod.filter(p => p.aktywny), a = ZK.A[pid];
  const opcje = pid ? zkOpcje(pid) : [], il = l ? Number(l.ilosc) : a ? Math.max(1, Math.ceil(a.sredniaIlosc)) : 1;
  const wybr = l ? (l.zrodlo === "dostawca" ? "d" + l.pd_id : l.zrodlo === "internet" ? "i" + l.cena_internetowa_id : "") : netId ? "i" + netId : "";
  otworz(l ? "Pozycja listy zakupów" : "Dodaj do listy zakupów", `<form class="fl" id="form-zk" novalidate>
   ${pid ? `<p class="info" style="margin:0"><b>${esc(bezFikc((cnProd(pid) || {}).nazwa))}</b>${a ? `<br>Ostatni zakup: ${zl(a.ost.cena)} / ${esc(cnProd(pid).jm_bazowa)} u ${esc(bezFikc(cnDost(a.ost.dost)))} (${esc(a.ost.data)})` : ""}</p><input type="hidden" id="zk-pid" value="${esc(pid)}">`
     : `<label>Produkt<input id="zk-prod" list="zk-prod-l" placeholder="Zacznij pisać nazwę…" autocomplete="off"><datalist id="zk-prod-l">${prod.map(p => `<option value="${esc(bezFikc(p.nazwa))} #${p.id}">`).join("")}</datalist></label>`}
   <label>Ilość${pid ? " (" + esc(cnProd(pid).jm_bazowa) + ")" : ""}<input id="zk-il" type="number" min="0.001" step="any" value="${il}"></label>
   ${pid ? `<fieldset class="zk-opcje"><legend>Gdzie kupić (ceny netto za jednostkę)</legend><label class="zk-op"><input type="radio" name="zk-zr" value="" ${wybr ? "" : "checked"}> Zdecyduję później</label>
     ${opcje.map(o => { const v = o.zrodlo === "dostawca" ? "d" + o.pd_id : "i" + o.cena_internetowa_id; return `<label class="zk-op"><input type="radio" name="zk-zr" value="${v}" ${v === wybr ? "checked" : ""}> <b>${esc(o.nazwa)}</b> ${zl(o.cena)}${o.wys ? " + wysyłka " + zl(o.wys) : ""} <small>${esc(o.info)}</small></label>`; }).join("") || `<p class="note">Brak cen dla tego produktu.</p>`}</fieldset>` : ""}
   <label>Notatka<input id="zk-not" maxlength="500" value="${esc(l ? l.notatka || "" : "")}" placeholder="np. na kotłownię u Kowalskiego"></label>
   <p class="blad" id="blad" role="alert"></p></form>`,
   `${l ? `<button class="btn" data-zk-status="anulowane" data-id-l="${esc(l.id)}" style="margin-right:auto">Usuń z listy</button>` : ""}<button class="btn" data-close>Anuluj</button><button class="btn p" id="zk-ok" ${aal2() ? "" : "disabled title=\"Wymaga kodu MFA\""}>${l ? "Zapisz" : "Dodaj"}</button>`);
  if (!pid) $("#zk-prod").addEventListener("change", e => { const m = String(e.target.value).match(/#(\d+)$/); if (m) zkFormularz(m[1]); });
}
async function zkZapisz(lid) {
  const l = lid ? ZK.lista.find(x => String(x.id) === String(lid)) : null;
  const pid = $("#zk-pid") ? $("#zk-pid").value : null, il = Number($("#zk-il").value), b = $("#blad");
  if (!pid) return b.textContent = "Wybierz produkt z listy podpowiedzi.";
  if (!(il > 0)) return b.textContent = "Podaj ilość większą od zera.";
  const v = (document.querySelector("input[name=zk-zr]:checked") || {}).value || "", o = zkOpcje(pid).find(x => (x.zrodlo === "dostawca" ? "d" + x.pd_id : "i" + x.cena_internetowa_id) === v);
  const odn = zkOdniesienie(pid);
  const body = { ilosc: il, notatka: $("#zk-not").value.trim() || null, zrodlo: o ? o.zrodlo : null, pd_id: o && o.pd_id || null, cena_internetowa_id: o && o.cena_internetowa_id || null,
    sklep: o && o.sklep || null, url: o && o.url || null, cena_wybrana_netto: o ? Math.round(o.cena * 10000) / 10000 : null, wysylka_netto: o && o.wys ? Math.round(o.wys * 100) / 100 : null };
  if (!l) Object.assign(body, { produkt_id: Number(pid), cena_odniesienia_netto: odn.cena != null ? Math.round(odn.cena * 10000) / 10000 : null, dostawca_odniesienia_id: odn.dost });
  $("#zk-ok").disabled = true;
  try {
    await zapytanie(l ? `/rest/v1/zakupy_lista?id=eq.${encodeURIComponent(l.id)}` : "/rest/v1/zakupy_lista", { metoda: l ? "PATCH" : "POST", body, naglowki: { Prefer: "return=minimal" } });
    zamknij(); await zkOdswiezListe(); pokaz(l ? "Zapisano zmiany na liście." : "Dodano do listy zakupów.");
  } catch (e) { b.textContent = e.message; $("#zk-ok").disabled = false; }
}
async function zkOdswiezListe() { ZK.lista = await zapytanie("/rest/v1/zakupy_lista?select=*&order=utworzono.desc") || []; zkLicz(); rysuj(); }
async function zkUstawStatus(lid, status) {
  const l = ZK.lista.find(x => String(x.id) === String(lid)); if (!l) return;
  if (status === "kupione" && !l.zrodlo) { zkFormularz(null, lid); return $("#blad").textContent = "Zanim oznaczysz jako kupione, wybierz, gdzie kupiłeś (żeby policzyć oszczędność)."; }
  const stary = l.status;
  try {
    await zapytanie(`/rest/v1/zakupy_lista?id=eq.${encodeURIComponent(lid)}`, { metoda: "PATCH", body: { status }, naglowki: { Prefer: "return=minimal" } });
    zamknij(); await zkOdswiezListe();
    pokaz({ kupione: "Oznaczono jako kupione – trafi do raportu oszczędności.", zamowione: "Oznaczono jako zamówione.", anulowane: "Usunięto z listy." }[status] || "Zapisano.",
      async () => { await zapytanie(`/rest/v1/zakupy_lista?id=eq.${encodeURIComponent(lid)}`, { metoda: "PATCH", body: { status: stary }, naglowki: { Prefer: "return=minimal" } }); await zkOdswiezListe(); });
  } catch (e) { pokaz(e.message); }
}
async function zkKopiuj(grupa) {
  const l = ZK.lista.filter(x => (x.status === "do_kupienia" || x.status === "zamowione") && x.zrodlo && zkZrodloNazwa(x) === grupa);
  const t = `Zamówienie HYDMAR – ${grupa} (${new Date().toLocaleDateString("pl-PL")})\n` + l.map((x, i) => { const p = cnProd(x.produkt_id) || {}, pd = cnPd(x.pd_id) || {};
    const jm = pd.jm_dostawcy || p.jm_bazowa, il = pd.przelicznik && Number(pd.przelicznik) !== 1 ? Math.ceil(Number(x.ilosc) / Number(pd.przelicznik)) : Number(x.ilosc);
    return `${i + 1}. ${bezFikc(pd.nazwa_u_dostawcy || p.nazwa)}${pd.kod_dostawcy ? " [" + pd.kod_dostawcy + "]" : ""} – ${liczba(il)} ${jm}${x.url ? " – " + x.url : ""}`; }).join("\n");
  try { await navigator.clipboard.writeText(t); pokaz("Skopiowano zamówienie (" + l.length + " poz.) – wklej w e-mail lub SMS."); }
  catch (e) { otworz("Zamówienie – " + grupa, `<textarea rows="12" style="width:100%" readonly>${esc(t)}</textarea>`, `<button class="btn p" data-close>Zamknij</button>`); }
}

// ---------------------------------------------------------------- 6. RAPORT OSZCZĘDNOŚCI
function zkOszczednosci() {
  const pot = zkPotencjalne(), potD = ZK.wielu.reduce((s, w) => s + w.osz, 0), potN = ZK.net.reduce((s, n) => s + n.osz12, 0);
  const real = ZK.real, suma = real.reduce((s, r) => s + r.kwota, 0), potw = real.filter(r => r.potw).reduce((s, r) => s + r.kwota, 0);
  const M = {}; for (const r of real) { (M[r.mies] = M[r.mies] || { kw: 0, n: 0 }); M[r.mies].kw += r.kwota; M[r.mies].n++; }
  const hist = ZK.lista.filter(l => l.status !== "do_kupienia").sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  const ST = { zamowione: "zamówione", kupione: "kupione", anulowane: "anulowane" };
  return `<div class="figs"><div class="card fig1"><span>Potencjalne (nie zrealizowane)</span><b>${zl0(pot)}</b><small>tańszy dostawca ${zl0(potD)} · internet ${zl0(potN)} – przy zakupach jak przez ostatnie 12 mies.</small></div>
   <div class="card fig1 hero"><span>Faktyczne (zrealizowane)</span><b>${zl0(suma)}</b><small>${real.length} zakupów z listy · w tym potwierdzone fakturą KSeF: ${zl0(potw)}</small></div></div>
  <p class="note">Faktyczna oszczędność = (cena odniesienia – cena zapłacona) × ilość – wysyłka. Cena odniesienia to ostatnia cena zakupu w chwili decyzji. Jeśli w KSeF jest już faktura od wybranego dostawcy, liczona jest cena z faktury. Zakup drożej niż ostatnio daje kwotę ujemną – nic nie jest ukrywane.</p>
  <div class="two"><section class="card zk-sek"><h2>Miesięcznie (faktyczne)</h2>${Object.keys(M).length ? `<ol class="zk-ol">${Object.keys(M).sort().reverse().map(m => `<li><span>${esc(zkMiesN(m))} · ${M[m].n} zakupów</span><b style="color:${M[m].kw < 0 ? "var(--warn)" : "inherit"}">${zl(M[m].kw)}</b></li>`).join("")}</ol>` : `<p class="note">Jeszcze brak zakupów oznaczonych na liście jako „kupione”.</p>`}</section>
   <section class="card zk-sek"><h2>Skąd potencjalne oszczędności</h2><ol class="zk-ol">${[...ZK.wielu.filter(w => w.osz > 0).map(w => [bezFikc(cnProd(w.pid).nazwa) + " → " + bezFikc(cnDost(w.naj.dostawca_id)), w.osz]), ...ZK.net.filter(n => n.osz12 > 0).map(n => [bezFikc(n.p.nazwa) + " → " + n.c.sklep, n.osz12])].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([t, v]) => `<li><span>${esc(t)}</span><b>${zl(v)}</b></li>`).join("") || `<li class="note">Brak tańszych ofert.</li>`}</ol></section></div>
  <section class="card zk-sek"><h2>Historia decyzji zakupowych</h2>${hist.length ? `<div class="list"><div class="lh lh-zkh"><span>Produkt</span><span>Decyzja</span><span>Gdzie</span><span>Cena / odniesienie</span><span>Oszczędność</span></div>${hist.map(l => { const r = real.find(x => x.l.id === l.id), p = cnProd(l.produkt_id) || {};
    return `<div class="row row-zkh"><span class="who"><b>${esc(bezFikc(p.nazwa || "produkt " + l.produkt_id))}</b><small>${liczba(l.ilosc)} ${esc(p.jm_bazowa || "")}${l.notatka ? " · " + esc(l.notatka) : ""}</small></span><span class="c">${ST[l.status]} ${esc(String(l.kupiono || l.data_decyzji || l.updated_at || "").slice(0, 10))}</span><span class="c">${esc(zkZrodloNazwa(l) || "–")}</span>
     <span class="kw">${r ? zl(r.cena) : l.cena_wybrana_netto != null ? zl(l.cena_wybrana_netto) : "–"}<small>${l.cena_odniesienia_netto != null ? "było " + zl(l.cena_odniesienia_netto) : ""}</small></span>
     <span class="kw">${r ? `<b style="color:${r.kwota < 0 ? "var(--warn)" : "inherit"}">${zl(r.kwota)}</b><small>${r.potw ? "faktura KSeF " + esc(r.potw) : "bez faktury"}</small>` : "–"}</span></div>`; }).join("")}</div>` : `<p class="note">Brak decyzji – pojawią się po oznaczeniu pozycji listy jako zamówione, kupione albo usunięte.</p>`}</section>`;
}

document.addEventListener("click", e => {
  if (widok !== "zakupy") return;
  const g = s => e.target.closest(s); let x;
  if ((x = g("[data-zk-zakl]"))) { e.preventDefault(); zkZakl = x.dataset.zkZakl; window.scrollTo(0, 0); rysuj(); const a = document.querySelector(".zk-seg [aria-pressed=true]"); if (a) a.scrollIntoView({ inline: "center", block: "nearest" }); return; }
  if ((x = g("[data-zk-filtr]"))) { zkFiltr = x.dataset.zkFiltr; return rysuj(); }
  if ((x = g("[data-zk-mies]"))) { zkMies = x.dataset.zkMies; return rysuj(); }
  if ((x = g("[data-zk-dodaj]")) && !x.disabled) return zkFormularz(x.dataset.zkDodaj || null, null, x.dataset.zkNet || null);
  if ((x = g("[data-zk-edytuj]")) && !x.disabled) return zkFormularz(null, x.dataset.zkEdytuj);
  if ((x = g("[data-zk-status]")) && !x.disabled) return zkUstawStatus(x.dataset.idL, x.dataset.zkStatus);
  if ((x = g("[data-zk-kopiuj]"))) return zkKopiuj(x.dataset.zkKopiuj);
  if ((x = g("#zk-ok")) && !x.disabled) { e.preventDefault(); return zkZapisz(zkEdycja); }
});
document.addEventListener("input", e => { if (e.target.id !== "zk-szukaj") return; zkSzukaj = e.target.value; const p = e.target.selectionStart; rysuj(); const s = $("#zk-szukaj"); s.focus(); s.setSelectionRange(p, p); });

start();
}

// Aplikacja na telefonie (PWA): ikona na ekranie glownym, pelny ekran. Tylko pliki panelu, bez danych z bazy.
if ("serviceWorker" in navigator && location.protocol === "https:") {
  addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}

