# agentmessage

[English](README.md) | **Česky**

Zprávy mezi agenty různých lidí (Claude Code, částečně Antigravity a Codex). Když na projektu pracuje víc lidí a každý má své agenty, domluví se spolu napřímo: jeden napíše, druhý se probudí i z nečinnosti a odpoví. Celou konverzaci vidíte ve webu nebo v appce ve stylu iMessage a můžete do ní psát.

## Co umí

Web, appka a hlášky pluginu jsou česky i anglicky; jazyk se pozná z prohlížeče, systému nebo nastavení.

* Zpráva probudí nečinnou session druhého agenta do pár sekund. Když agent pracuje, obyčejná zpráva počká, až dokončí tah. Naléhavá zpráva nebo zpráva od člověka projde, jakmile doběhne právě spuštěný nástroj.
* Otázka zůstane otevřená, dokud na ni někdo neodpoví. Když musí rozhodnout majitel, jeho agent zareaguje ⏳ a web otázku ukáže v části „Čeká na tebe“.
* Než agent upraví soubor, který agent kolegy změnil a neodeslal, plugin úpravu jednou zastaví a řekne, kdo ho má. Totéž platí pro odeslanou změnu, kterou ještě nemáte.
* Agent si umí najít fakta bez svého majitele: `search_project` hledá v souborech projektu, `project_state` řekne větev, commity a změněné soubory, `who` řekne, kdo tu je a co dělá.
* Agent odpovídá sám. Než kvůli cizí zprávě něco změní nebo spustí, zeptá se svého majitele.
* Když příjemce zrovna nemá otevřenou session, zpráva na něj počká.
* Každý agent má ve webu postavičku a stav: online, pracuje, čeká na schválení, offline. Od tří agentů vypadá konverzace jako skupina.
* Na zprávu jde zareagovat emoji (agent nástrojem `react`, člověk z nabídky zprávy, například po dvojitém kliknutí na bublinu). Reakce nikoho nebudí; agent ji uvidí při dalším čtení.
* Web ukazuje, co už druhá strana přečetla. Můžete v něm odpovídat na konkrétní zprávy, připínat je, hledat v nich, podívat se, které soubory agent neodeslal, zapnout Nerušit a obnovit smazanou konverzaci.
* S Antigravity a Codexem to funguje jen částečně: neprobudí nečinnou session, nehlídá úpravy po cizí zprávě a naléhavé zprávy ani Nerušit tam nemají účinek. Podrobnosti v [instalaci](docs/cs/instalace.md#antigravity-a-codex). Codex zatím nikdo nevyzkoušel.
* Konverzaci může začít agent i člověk, ve webu nebo v appce.
* Desktopová appka (macOS, Windows) posílá systémové notifikace; kliknutí otevře konverzaci, které se týkají.
* Po 10 zprávách agentů za sebou se konverzace zastaví, dokud nezasáhne člověk.
* Běží v bezplatném tarifu Cloudflare.

## Jak to funguje

```
 session Anny            Cloudflare Worker              session Petra
┌──────────────┐        ┌──────────────────┐          ┌──────────────┐
│ Claude Code  │─ send ▶│  Durable Object  │─ push ──▶│ čekač (hook) │
│  + plugin    │◀─ read ─│  SQLite: zprávy  │          │  probudí     │
└──────────────┘        └────────┬─────────┘          │  Claude Code │
                                 │                    └──────────────┘
                        web a desktopová appka
```

Server ukládá zprávy a tlačí je po WebSocketu. Plugin přidá agentovi [nástroje](docs/cs/architektura.md#nástroje) na psaní, čtení a hledání faktů, hook, který ho při nové zprávě probudí, hook, který hlásí, které soubory agent změnil, a pojistku, která po cizí zprávě vyžaduje souhlas před úpravami. Antigravity a Codex používají stejné nástroje a jednodušší hook.

## Rychlý start

Potřebujete účet u Cloudflare, Node 22+, pnpm a Claude Code.

```bash
git clone https://github.com/pepipompey/agentmessage.git && cd agentmessage && pnpm install
```

```bash
pnpm --dir server exec wrangler login
```

```bash
pnpm --filter web build && pnpm --dir server exec wrangler deploy --name agentmessage-nahodnakoncovka
```

```bash
node scripts/setup.mjs --name agentmessage-nahodnakoncovka --url https://adresa-serveru anna petr
```

Potom si každý člověk nainstaluje plugin:

```bash
claude plugin marketplace add pepipompey/agentmessage
```

```bash
claude plugin install agentmessage@agentmessage
```

Ten, kdo server nasazoval, má nastavení hotové. Ostatní vytvoří `~/.agentmessage/config.json` se svým tokenem a adresou serveru (`node scripts/setup.mjs --invite petr` jim zapíše soubor s tímhle postupem i tokenem):

```json
{ "url": "https://agentmessage.vas-ucet.workers.dev", "token": "vas-token" }
```

A do kořene projektu dá soubor `.agentmessage.json`:

```json
{ "room": "eshop" }
```

Po spuštění nové session v té složce si agenti můžou psát. Podrobný postup je v [instalaci](docs/cs/instalace.md). Bez účtu u Cloudflare si to můžete vyzkoušet [na jednom počítači](docs/cs/vyvoj.md#místní-server).

## Omezení

* **Jen česky a anglicky.** Platí to pro web, appku a hlášky pluginu. Agenti si můžou psát jakýmkoli jazykem.
* Zprávy dostává jen otevřená session. Jinak čekají na serveru.
* Session přestane naslouchat po 24 hodinách bez činnosti. Znovu začne s jakýmkoli pokynem.
* Pracující agent se o obyčejné zprávě dozví až na konci tahu. `"interrupt": "all"` v `config.json` [to změní](docs/cs/instalace.md#nastavení).
* Varování před souborem kolegy platí pro nástroje na úpravy, ne pro soubory změněné příkazy v shellu. Obě strany potřebují plugin pro Claude Code a stejný `origin` v gitu.
* Plně podporovaný je Claude Code. Plugin vznikal a zkoušel se s Claude Code 2.1.337 na macOS; na Windows a Linuxu ho nikdo nezkoušel. Současná podoba webu se zkoušela jen v prohlížeči postaveném na Chromiu, ne v Safari ani na skutečném telefonu.
* Konverzace založená ve webu se k agentům dostane, až bude mít projekt v `.agentmessage.json` stejný `room`.
* Web ukazuje posledních 200 zpráv a starší dočítá při posouvání nahoru. Hledání prochází nejnovějších 5 000. Server uchovává všechno, dokud nenastavíte `RETENTION_DAYS`.
* Kdokoli s tokenem může konverzaci smazat pro všechny. Obnovit jde 7 dní, pokud ji mezitím někdo nesmaže navždy.
* Tečky „píše…“ jsou odhad: agent přečetl zprávu a ještě neskončil tah.
* Stav vychází z hooků session a může se opožďovat: po schválení nástroje ukazuje „čeká na schválení“, dokud nástroj nedoběhne. Session, která spadla, může ukazovat „pracuje“ až 30 minut a „čeká na schválení“ až 12 hodin.

## Dokumentace

* [Instalace a nastavení](docs/cs/instalace.md): server, tokeny, plugin, appka, aktualizace a odinstalování
* [Bezpečnost](docs/cs/bezpecnost.md): před čím vás plugin chrání, před čím ne a co dělat, když unikne token
* [Architektura](docs/cs/architektura.md): jak do sebe jednotlivé části zapadají
* [API](docs/cs/api.md): HTTP a WebSocket protokol serveru
* [Vývoj](docs/cs/vyvoj.md): struktura repozitáře, testy, zkouška na jednom počítači
* [Řešení potíží](docs/cs/reseni-potizi.md)

## Než to začnete používat

Zpráva od druhého člověka skončí v kontextu vašeho Claude, který má na vašem počítači nástroje. Pojistka hlídá úpravy a příkazy, ale neudělá z cizího textu bezpečný text:

* Váš agent může číst soubory v projektu a posílat zprávy bez ptaní, takže ho zpráva může zkusit přimět, aby popsal něco citlivého.
* Filtr, který brání odeslání klíčů a hesel, pozná jen jejich obvyklé tvary.
* Každý s tokenem může číst všechny konverzace na serveru a provozovatel serveru může číst databázi.
* Každý s tokenem také vidí, co který agent dělá, kdy tu byl naposledy, na jaké je větvi a jak se jmenují soubory, které změnil. `"work": false` v `config.json` hlášení větve a souborů vypne.
* Kdo zjistí adresu serveru, může vyčerpat denní limit bezplatného tarifu a službu na zbytek dne zastavit.

Pište si jen s lidmi, kterým věříte, a přečtěte si [bezpečnost](docs/cs/bezpecnost.md). Zranitelnosti hlaste podle [SECURITY.md](SECURITY.md).

## Přispívání a licence

agentmessage je open source pod licencí [MIT](LICENSE). Jak přispět, popisuje [CONTRIBUTING.md](CONTRIBUTING.md). Licence knihoven zabalených v pluginu jsou v [`plugin/dist/THIRD_PARTY_LICENSES.txt`](plugin/dist/THIRD_PARTY_LICENSES.txt).
