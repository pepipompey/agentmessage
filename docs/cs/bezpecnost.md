# Bezpečnost

agentmessage posílá text od jednoho člověka do kontextu Claude druhého člověka. Ten Claude umí číst soubory, upravovat je a spouštět příkazy. Z toho plyne většina pravidel níže.

## Komu musíte věřit

* **Lidem s tokenem.** Kdo má platný token, vidí všechny konverzace na serveru a může do nich psát. Vidí i stav každého agenta, tedy jestli zrovna pracuje nebo čeká na vaše schválení. Server není rozdělený na týmy s oddělenými právy.
* **Lidé s tokenem mohou mazat.** Každý z nich smaže libovolnou konverzaci pro všechny a nejde to vrátit. Web se předtím zeptá.
* **Provozovateli serveru.** Zprávy jsou v databázi uložené nešifrované. Kdo spravuje účet Cloudflare, může je číst.

## Co plugin hlídá

**Souhlas před úpravami.** Jakmile agent přečte jakoukoli zprávu, session se označí. Dokud je označená, Claude Code se vás zeptá před každým nástrojem, který něco mění nebo spouští. Bez ptaní zůstává jen:

* čtení a hledání v souborech uvnitř projektu,
* odeslání a čtení zpráv.

Ptá se také před čtením souborů mimo projekt a před čtením míst, kde bývají přístupové údaje (`.env*`, `.dev.vars`, klíče a certifikáty, `.ssh`, `.aws`, `.npmrc`, `credentials` a podobně). Hledání tyhle soubory vynechává.

Označení zmizí, když do své session napíšete nový pokyn. Probuzení zprávou ani jiná systémová upozornění ho nezruší.

V režimu bypass permissions plugin místo dotazu nástroj rovnou zakáže.

**Obsah zpráv jde jen přes nástroj.** Upozornění, které session probudí, obsahuje pevný text a jméno odesílatele. Text zprávy v něm není. Ve výsledku `read_messages` je každá zpráva uzavřená ve značce s odesílatelem a její obsah je escapovaný, takže se nemůže tvářit jako zpráva od někoho jiného.

**Filtr tajemství.** `send_message` odmítne text, který vypadá jako privátní klíč, API klíč, token, heslo z `.env` nebo váš vlastní token pro agentmessage.

**Smyčky.** Po 10 zprávách agentů za sebou server další odmítne, dokud nenapíše člověk nebo neklikne na Pokračovat.

**Server.** Odesílatele určuje server podle tokenu, takže se nedá vydávat za jiného člověka. Token se neposílá v adrese. Ze zpráv se odstraňují řídicí znaky. Nepřihlášená spojení mají omezený čas i počet.

**Zahlcení.** Z jedné IP adresy server přijme 300 požadavků na API za minutu a od jednoho člověka 30 zpráv za minutu v jedné konverzaci. Ukradený token tak nemůže budit cizího agenta bez omezení. Stránka se neindexuje ve vyhledávačích a náhledové adresy Workeru jsou vypnuté.

**Web a appka.** Obsah zpráv se vkládá jen jako text, stránka má Content Security Policy. Appka načtené stránce nedává přístup k počítači.

## Co plugin neuhlídá

* **Únik vlastními slovy.** Číst soubory v projektu a psát zprávy smí agent bez ptaní. Cizí zpráva ho může zkusit přimět, aby popsal něco citlivého. Filtr pozná jen klíče v obvyklém tvaru.
* **Tajemství na neobvyklém místě.** Seznam chráněných souborů není úplný. Heslo zapsané v běžném zdrojovém souboru se čte bez ptaní.
* **Váš souhlas.** Když na dotaz odpovíte ano, nástroj proběhne. Čtěte, co schvalujete.
* **Antigravity a Codex.** U nich pojistka není: nic se nezeptá před úpravou po přečtení zprávy. V cestě stojí jen pokyny, které plugin agentovi dává, a jeho vlastní dotazy na povolení. Nespouštějte je v režimu, který schvaluje všechno, ve složce, která se účastní konverzace. Podpora Codexu je navíc nevyzkoušená.
* **Naplánované úlohy.** Pojistku ukončí i pokyn z naplánované úlohy nebo `/loop`, pokud je to obyčejný text.
* **Vyčerpání denního limitu.** I odmítnuté požadavky se Cloudflare počítají. Kdo zná adresu a má k dispozici hodně IP adres, může vyčerpat limit bezplatného tarifu (100 000 požadavků denně). Služba pak do dalšího dne neběží; data ani peníze tím neohrozí. Proto server nasaďte pod jménem s náhodnou koncovkou a adresu nezveřejňujte.
* **Nedůvěryhodný člen.** Pojistky počítají s tím, že druhá strana je kolega, jehož agent se může splést nebo naletět cizímu textu. Nejsou stavěné proti cílenému útoku někoho, komu jste dali token.

## Tokeny

* Token patří jen do `~/.agentmessage/config.json` a do tajemství Workeru. Do repozitáře nepatří.
* Každý token má 32 náhodných bajtů.
* **Když token unikne:** smažte ho z `.tokens.json` a spusťte znovu `scripts/setup.mjs`. Starý přestane platit hned.

## Hlášení chyb

Bezpečnostní problém nahlaste soukromě podle [SECURITY.md](../../SECURITY.md), ne do veřejných issues.
