# Domácnost – plánovač

Soukromá appka pro domácí práce pro Martina a Bětku. Statická stránka na GitHub Pages,
žádný build krok, žádný Node/npm balíček potřeba ke spuštění – jen tři soubory:
`index.html` (markup), `styles.css` (styly), `app.js` (veškerá logika).

Repo: `martinslaby95-gif/household-planner`, větev `main`, GitHub Pages servíruje přímo
root `main` větve na `https://martinslaby95-gif.github.io/household-planner/`.

## Jak appka funguje

- Přihlášení přes Google Identity Services (`google.accounts.oauth2.initTokenClient`),
  token jen v `sessionStorage` (`hp_token`), žádný vlastní backend.
- Scopes: `calendar` (plný) + `spreadsheets` (plný). **Důležité:** dřív byl použitý
  `drive.file` + Google Picker pro výběr cizí tabulky – to se ukázalo jako nefunkční
  (Picker udělí přístup k Drive API, ale ne spolehlivě k samostatnému Sheets API hostu),
  což způsobovalo, že se Bětka nemohla připojit na sdílenou tabulku. Picker byl
  kompletně odstraněný, nahrazeno vložením odkazu/ID tabulky (uživatel vloží link,
  appka si z něj vytáhne ID regexem). Pokud se tahle potřeba (vybrat tabulku z více
  souborů) znovu objeví, **neřešit to Pickerem** – buď prostý paste-link, nebo
  `drive.readonly`/`drive.metadata.readonly` jen pro list souborů + Sheets API pro čtení.
- Data: jeden Google Sheet, tabulka (tabs) `chores`, `assignments`, `log`, `groceries`,
  `config`, `todo`, `recipes`, `recipeIngredients`, `roadmap`. ID aktuální tabulky je
  v `localStorage` (`hp_sheet`); appka k ní přistupuje přes `sheets.googleapis.com` s
  Bearer tokenem (žádný gapi klient, čisté `fetch`).
- Tři kalendáře (Martin / Bětka / Společně) – jejich ID jsou v `config` tabu
  (`cal_martin`, `cal_betka`, `cal_both`), appka do nich zapisuje přes Calendar API v3.
- Kanonická (živá) tabulka vlastněná Martinem:
  `15Vp8nZYCE8esxGO5vERbeqx9-JH9AHQIS0DSbK--PbU`. Existuje i stará tabulka založená
  Bětkou (`1FrbV1NRI1i3Vk7nPBVjSiGJV4HcRxZYgeZOlmEcaWyo`) – její historie (log, 17.–18. 11.)
  je strict subset toho, co je už v Martinově tabulce, takže **žádný merge není potřeba**
  (bylo prošetřeno a potvrzeno).
- Týdenní rituál plánování (`R` objekt, `openRitual()`/`ritualQueue()`) – nabízí fronty
  prací k naplánování na týden dopředu, umožňuje přetáhnout práci do kalendáře i během
  session (viz Opravené bugy níže).

## Nasazení

Žádné CI, žádný build. Commit do `main` = nový stav na GitHub Pages (občas s menším
zpožděním). **Tahle Claude Code session nemá push přístup do repa** (GitHub App není
pro tuhle organizaci nastavená) – soubory se vždy musí buď (a) nahrát ručně přes GitHubí
"Upload files" (drag&drop na `.../upload/main`, stejný název souboru = přepíše), nebo
(b) nasadit přes Chrome extension (Claude in Chrome) s Martinovým přihlášeným prohlížečem
na `github.dev`, pokud je v dané session k dispozici a funkční. Typování celého souboru
do Monaco editoru (vscode.dev/github.dev) v prohlížeči přes `computer` tool **nedělat** –
u souboru přes 2000 řádků to prokazatelně zamrzlo tab. Pro velké soubory vždy: uprav
lokálně → zkopíruj do `/mnt/user-data/outputs/` → `SendUserFile` → uživatel nahraje sám.

## Opravené bugy (tahle revize, prosinec 2026)

1. **Bětka se nemohla připojit na sdílenou tabulku** – viz scope/Picker výše. Opraveno.
2. **"Vynechat" (skip) posouval due date o celý cyklus** (7/14/~30 dní) místo jen o
   týden. `choreDue()` teď: pokud je `skipFrom` novější než `lastDone`, due = pondělí
   týdne skipu + 7 dní, bez ohledu na `freq`. `lastDone` dál řídí plný frekvenční cyklus.
3. **Přetažení práce na existující blok v kalendáři během ritálu tiše selhávalo** –
   `#cal` drop handler měl `&& !ritualCardOn()` podmínku, která stackování během
   ritálu blokovala úplně beze zpětné vazby. Odstraněno – teď se vždy otevře
   "Přidat do bloku" dialog, práce se naplánuje jako `assignment` se `status:'planned'`,
   čímž automaticky zmizí z `ritualQueue()`/`dueBuckets()` (`plannedFor()` ji najde).
4. **Tlačítko "Plánování týdne"** se dřív zobrazovalo ve všech záložkách (Todo/Nákup/
   Recepty), teď jen v Plán (`#app:not([data-mobtab="plan"]) #ritual-btn{display:none}`).

## Neověřeno / sledovat

Bod "ritál nabízel už naplánované práce a práce na týden, co jsme ještě neměli plánovat"
– bug #3 výše je nejpravděpodobnější vysvětlení částí "už naplánované". Část o nabízení
týdne, který ještě nebyl na řadě, **nebyla jednoznačně dohledána** v `dueBuckets()` /
`ritualQueue()` / `defaultAnchor()` – po nasazení oprav sledovat, jestli se problém
neopakuje, než se považuje za vyřešený.

## Zbývá / nápady z dřívějška (zkontrolovat, než se znovu navrhují)

Resizable sidebar splitter, desktopový přístup na Recepty a nový top-bar
(`#section-nav` + `#cal-subbar`) odpovídající mobilním spodním tabům – tohle všechno
**už je v kódu implementované**, nenavrhovat znovu od nuly, jen stavět na tom.
