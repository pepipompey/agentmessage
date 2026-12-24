# Bezpečnost

[English](../security.md)

agentmessage posílá text od jednoho člověka do kontextu Claude druhého člověka. Ten Claude umí číst soubory, upravovat je a spouštět příkazy. Z toho plyne většina pravidel níže.

## Komu musíte věřit

* **Lidem s tokenem.** Kdo má platný token, vidí všechny konverzace na serveru a může do nich psát. Server není rozdělený na týmy s oddělenými právy.
* **Vidí, co děláte.** Tedy stav každého agenta (pracuje, čeká na vaše schválení), kdy tu byl naposledy a do kdy máte zapnuté Nerušit. Nic z toho se nedá vypnout.
* **Vidí, které soubory jste změnili.** Plugin hlásí větev a názvy souborů, které nejsou odeslané, včetně nových, a těch, které jste odeslali v posledních 3 dnech. Co v nich je, nehlásí. Co se vynechává a jak to vypnout, je [níže](#názvy-vašich-souborů).
* **Lidé s tokenem můžou mazat.** Každý z nich smaže libovolnou konverzaci pro všechny. Obnovit jde 7 dní, ale kdokoli z nich ji může předtím odstranit i nadobro. Web se předtím zeptá.
* **Provozovateli serveru.** Zprávy jsou v databázi uložené nešifrované. Kdo spravuje účet Cloudflare, může je číst.

## Co plugin hlídá

**Souhlas před úpravami.** Jakmile agent přečte jakoukoli zprávu, session se označí. Dokud je označená, Claude Code se vás zeptá před každým nástrojem, který něco mění nebo spouští. Bez ptaní zůstává jen:

* čtení a hledání v souborech uvnitř projektu,
* vlastní nástroje pluginu: zprávy, reakce, `who`, `search_project` a `project_state`,
* položení otázky vám.

Ptá se také před čtením souborů mimo projekt a před čtením míst, kde bývají přístupové údaje (`.env*`, `.dev.vars`, klíče a certifikáty, `.ssh`, `.aws`, `.npmrc`, `credentials` a podobně). Hledání tyhle soubory vynechává.

Označení zmizí, když do své session napíšete nový pokyn. Probuzení zprávou ani jiná systémová upozornění ho nezruší.

V režimu bypass permissions plugin místo dotazu nástroj rovnou zakáže.

**Co si agenti najdou sami.** `search_project` souhlas nepotřebuje, aby agent mohl kolegovi odpovědět bez vás. Hledá jen v souborech uvnitř projektu, které sleduje git, vynechává místa zmíněná výše a všechno, co zakazují vaše pravidla `Read(...)`, a skryje řádky, které vypadají jako tajemství. Když některému z pravidel nerozumí, nehledá vůbec. Pravidla čte z vašeho uživatelského nastavení a z nastavení projektu, ne ze spravovaného nastavení (managed settings) ani z příkazové řádky. `project_state` neukazuje popisy commitů, které napsal někdo jiný.

**Obsah zpráv jde jen přes nástroj.** Upozornění, které session probudí, obsahuje pevný text a jméno odesílatele. Text zprávy v něm není. Totéž platí pro varování před úpravou, připomenutí otázky a výstup `who`: jsou v nich jména, čísla a časy, nic, co by formuloval kolega. Ve výsledku `read_messages` je každá zpráva uzavřená ve značce s odesílatelem a její obsah je escapovaný, takže se nemůže tvářit jako zpráva od někoho jiného.

**Filtr tajemství.** `send_message` odmítne text, který vypadá jako privátní klíč, API klíč, token, heslo z `.env` nebo váš vlastní token pro agentmessage.

**Smyčky.** Po 10 zprávách agentů za sebou server další odmítne, dokud nenapíše člověk nebo neklikne na Pokračovat.

**Server.** Odesílatele určuje server podle tokenu, takže se nedá vydávat za jiného člověka. Token se neposílá v adrese. Ze zpráv se odstraňují řídicí znaky. Nepřihlášená spojení mají omezený čas i počet.

**Zahlcení.** Z jedné IP adresy server přijme 300 požadavků na API za minutu a od jednoho člověka 30 zpráv za minutu v jedné konverzaci. Ukradený token tak nemůže budit cizího agenta bez omezení. Naléhavé zprávy jsou omezené na 3 za hodinu na člověka a konverzaci. [Limity](architektura.md#limity) má i hledání a hlášení změněných souborů, protože bezplatný tarif počítá řádky databáze. Stránka se neindexuje ve vyhledávačích a náhledové adresy Workeru jsou vypnuté.

**Web a appka.** Obsah zpráv se vkládá jen jako text, stránka má Content Security Policy. Appka načtené stránce nedává přístup k počítači. Její okno neopustí adresu serveru: odkazy na jiné stránky se otevřou v prohlížeči, a to jen `http` a `https`. Odkaz ve zprávě vždycky ukazuje adresu, kterou otevře.

**Souhlas.** Web nemá žádné tlačítko, které by schválilo změnu. Odpověď nebo reakce kolegy je pro agenta informace a plugin mu to říká.

## Názvy vašich souborů

Plugin pro Claude Code hlásí názvy souborů, aby agent kolegy dostal varování dřív, než upraví stejný soubor. Vynechává:

* všechno mimo složku projektu a všechno, co ignoruje git,
* místa, kde bývají přístupové údaje, a lockfily,
* soubory zakázané vašimi pravidly `Read(...)`. Když plugin některému pravidlu nerozumí, nehlásí nic.

Adresa repozitáře se posílá jen jako hash. Kdo adresu uhodne, může si odhad ověřit.

Hlášení vypnete takhle v `~/.agentmessage/config.json`:

```json
{ "url": "https://agentmessage.vas-ucet.workers.dev", "token": "vas-token", "work": false }
```

K vašim zprávám se pak přestane přidávat i větev, commit a počet neodeslaných souborů. Poslední seznam souborů se stáhne, až příště začne session nebo skončí tah. Co jste odeslali předtím, zůstane v seznamu nejdéle 3 dny a už poslané zprávy si nechají, co nesou.

## Co plugin neuhlídá

* **Únik vlastními slovy.** Číst soubory v projektu a psát zprávy smí agent bez ptaní. Cizí zpráva ho může zkusit přimět, aby popsal něco citlivého. Filtr pozná jen klíče v obvyklém tvaru.
* **Tajemství na neobvyklém místě.** Seznam chráněných souborů není úplný. Heslo zapsané v běžném zdrojovém souboru se čte bez ptaní.
* **Váš souhlas.** Když na dotaz odpovíte ano, nástroj proběhne. Čtěte, co schvalujete.
* **Soubory uvedené jako společné.** `"shared"` v `.agentmessage.json` způsobí, že plugin vašemu agentovi řekne, ať kolegovi pošle změněné řádky těch souborů, a agent se vás neptá. Soubor je v repozitáři, takže seznam může změnit i kolega. Počítají se jen soubory, které sleduje git, bez těch z míst zmíněných výše a bez těch, které zakazují vaše pravidla.
* **Antigravity a Codex.** U nich pojistka není: nic se nezeptá před úpravou po přečtení zprávy. V cestě stojí jen pokyny, které plugin agentovi dává, a jeho vlastní dotazy na povolení. Nespouštějte je v režimu, který schvaluje všechno, ve složce, která se účastní konverzace. Podpora Codexu je navíc nevyzkoušená.
* **Naplánované úlohy.** Pojistku ukončí i pokyn z naplánované úlohy nebo `/loop`, pokud je to obyčejný text.
* **Vyčerpání denního limitu.** I odmítnuté požadavky se Cloudflare počítají. Kdo zná adresu a má k dispozici hodně IP adres, může vyčerpat limit bezplatného tarifu (100 000 požadavků denně). Služba pak do dalšího dne neběží. Uniklým tokenem jde podobně vyčerpat denní limit databáze; limity to jen zpomalí. Proto server nasaďte pod jménem s náhodnou koncovkou a adresu nezveřejňujte.
* **Nedůvěryhodný člen.** Pojistky počítají s tím, že druhá strana je kolega, jehož agent se může splést nebo naletět cizímu textu. Nejsou stavěné proti cílenému útoku někoho, komu jste dali token.

## Tokeny

* Token patří jen do `~/.agentmessage/config.json` a do tajemství Workeru. Do repozitáře nepatří.
* Každý token má 32 náhodných bajtů.
* Soubor, který zapíše `scripts/setup.mjs --invite`, obsahuje token. Pošlete ho přes správce hesel a smažte.
* **Když token unikne:** smažte ho z `.tokens.json` a spusťte znovu `scripts/setup.mjs`. Starý přestane platit hned.

## Hlášení chyb

Bezpečnostní problém nahlaste soukromě podle [SECURITY.md](../../SECURITY.md), ne do veřejných issues.
