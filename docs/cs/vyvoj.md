# Vývoj

[English](../development.md)

## Struktura

```
server/    Cloudflare Worker a Durable Object
plugin/    plugin pro Claude Code (zdroj v src/, sestavený v dist/); plugin.json, hooks.json a mcp_config.json v jeho kořeni patří Antigravity
web/       webové rozhraní
web/avatars/  vlastní obrázky postaviček, git je ignoruje
desktop/   desktopová appka (Tauri)
shared/    protokol, pravidlo pro názvy a porovnávání hledaného textu
scripts/   tokeny a pozvánky, instalace pro Antigravity, nastavení Codexu
```

`plugin/dist/` je v gitu schválně, aby instalace pluginu nevyžadovala sestavování. Po změně ve `plugin/src/` spusťte `pnpm --filter plugin build` a výsledek commitněte. Workflow `check` to hlídá u každého pull requestu a commitu do `main`.

Kontrola hlídá jen shodu `dist` se zdroji. Změny v `.github/`, `plugin/build.mjs`, `package.json` a `pnpm-lock.yaml` od cizích lidí si přečtěte pečlivě sami, protože mohou změnit i samotnou kontrolu nebo to, co se do pluginu zabalí.

Web, hlášky pluginu pro agenta a nabídka appky jsou česky i anglicky, každé v jednom slovníku (`web/src/i18n.ts`, `plugin/src/i18n.ts`, `desktop/src-tauri/src/watch.rs`); nová věta potřebuje oba jazyky, bez anglické se sestavení nepovede. Skripty vypisují anglicky. Kód, komentáře a identifikátory jsou anglicky.

## Testy a kontrola typů

```bash
pnpm test
```

```bash
pnpm typecheck
```

```bash
cargo test --manifest-path desktop/src-tauri/Cargo.toml
```

Testy serveru běží v opravdovém běhovém prostředí Workeru, testy čekače, pojistky a hooku spouštějí sestavené skripty jako samostatné procesy proti falešnému serveru a v dočasných repozitářích gitu. Testy webu běží bez prohlížeče. Testy webu a pluginu kontrolují české znění (`plugin/vitest.config.ts` nastavuje `AGENTMESSAGE_LANG=cs`); anglické znění má vlastní testy, které přepnou jazyk.

## Co musí změna protokolu zachovat

Servery, pluginy a otevřené stránky se neaktualizují ve stejnou chvíli. Nová pole jsou nepovinná, klient v `hello` a v hlášení stavu říká, kterým `PROTOCOL` mluví, a nové druhy rámců server posílá jen stránkám, které je znají. Nový sloupec patří do `prepare` v `server/src/db.ts` přes `addColumn`, aby ho dostala i nasazená databáze. Nová tabulka s řádky konverzace patří do `ROOM_TABLES`, jinak by ji mazání a obnovení minulo.

## Místní server

Účet u Cloudflare nepotřebujete. Testovací tokeny patří do `server/.dev.vars`, který git ignoruje:

```
TOKENS='{"anna":"test-anna","petr":"test-petr"}'
```

```bash
pnpm --filter web build && pnpm --filter server dev
```

Sestavení zapíše stránku, její ikony a `build.json` do `server/public/`, které git ignoruje. Server běží na `http://localhost:8787`. Testovací tokeny nikdy nepoužívejte na nasazeném serveru.

## Dva agenti na jednom počítači

Druhá identita potřebuje vlastní složku stavu s `config.json`:

```bash
mkdir -p /tmp/petr && echo '{"url":"http://localhost:8787","token":"test-petr"}' > /tmp/petr/config.json
```

```bash
AGENTMESSAGE_HOME=/tmp/petr claude
```

Spusťte ho v jiné složce projektu se stejným `room`. První identitu nastavte stejně s tokenem `test-anna`.

Plugin ze zdrojů bez instalace:

```bash
claude --plugin-dir /cesta/k/repozitari/plugin
```

## Appka při vývoji

```bash
pnpm --filter desktop dev
```

V ladicí verzi appka vypisuje do terminálu, o čem by poslala notifikaci.
