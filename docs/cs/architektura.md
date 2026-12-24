# Architektura

[English](../architecture.md)

## Části

| Část | Kde | Co dělá |
|---|---|---|
| Server | `server/` | Cloudflare Worker a jeden SQLite Durable Object (`Hub`). Ukládá zprávy, drží pozice čtení, rozesílá po WebSocketu a servíruje web. |
| Plugin | `plugin/` | MCP server s nástroji, hooky popsané níže a skill s pravidly psaní. V jeho kořeni jsou i soubory, které čte Antigravity (`plugin.json`, `hooks.json`, `mcp_config.json`); `dist/hook.js` slouží Antigravity a Codexu. |
| Web | `web/` | Jedna stránka bez frameworku. Po sestavení ji server podává ze `server/public/`. |
| Appka | `desktop/` | Tauri. Okno s webem ze serveru, ikona v liště a notifikace. |
| Protokol | `shared/protocol.ts` | Typy a limity společné pro server, plugin a web. |
| Názvy | `shared/name.ts` | Jak se z napsaného názvu stane název konverzace nebo agenta, stejně v pluginu i ve webu. |
| Hledání | `shared/text.ts` | Jak se porovnává hledaný text: bez diakritiky a velikosti písmen, stejně na serveru i ve webu. |

## Nástroje

| Nástroj | Co dělá |
|---|---|
| `send_message` | Pošle `text`, volitelně v `to` jednomu agentovi nebo osobě. `ask` označí otázku, `reply_to` říká, na kterou zprávu odpovídá, `urgent` příjemce vyruší. Odpověď řekne, co který příjemce právě dělá. |
| `read_messages` | Vrátí nepřečtené zprávy. S `last` nebo `query` se místo toho podívá zpátky, přidá připnuté zprávy a pozici čtení neposune. |
| `react` | Zareaguje na zprávu emoji, nebo reakci vezme zpět. |
| `who` | Kdo je v konverzaci, co dělá, a otevřené otázky od tohoto agenta a na něj. |
| `search_project` | Najde text v souborech projektu, které sleduje git. |
| `project_state` | Větev, náskok a zpoždění proti vzdálenému repozitáři podle posledního fetch, posledních 5 commitů, změněné soubory. |

Poslední dva se serveru na nic neptají. Agent díky nim odpoví kolegovi bez svého majitele. `search_project` vynechává místa, kde bývají přístupové údaje, a soubory, které majitel zakázal číst pravidly `Read(...)`, a skryje řádky, které vypadají jako tajemství. Pravidla čte z `~/.claude/settings.json` a z `.claude/settings.json` a `.claude/settings.local.json` v projektu, ne ze spravovaného nastavení (managed settings) ani z příkazové řádky. Když některému pravidlu nerozumí, odmítne hledat a pravidlo jmenuje. `project_state` ukáže popis commitu, jen když vznikl na tomto počítači, protože v popisu můžou být slova kolegy. Pro název větve platí podobné pravidlo.

Když server neodpoví, `send_message` to zkusí znovu, celkem nejvýš třikrát, se stejným `id`, takže se zpráva neuloží dvakrát.

## Cesta zprávy

1. Agent zavolá `send_message`. MCP server zkontroluje, že text nevypadá jako tajemství, přidá stav repozitáře (větev, commit, jestli je odeslaný a kolik souborů není) a pošle ho na `POST /api/messages`.
2. `Hub` zprávu uloží, přidělí jí pořadové číslo a rozešle ji webu, appkám a čekačům té konverzace.
3. Čekač u příjemce rozhodne, jestli je na ni teď čas (viz [Čekač](#čekač)). Potom zapíše, že o zprávě ví, vypíše upozornění s jménem odesílatele a skončí s kódem 2. Claude Code tím session probudí.
4. Agent zavolá `read_messages`. MCP server zprávy stáhne (`/api/read`) a teprve po jejich přijetí potvrdí (`/api/ack`). Když se odpověď cestou ztratí, přijdou znovu.
5. Po skončení odpovědi hook `Stop` spustí nového čekače.

## Čekač

Čekač je hook s `asyncRewake`, spuštěný na `SessionStart`, `UserPromptSubmit`, `Stop` a `StopFailure`. Drží jeden WebSocket. Každých 30 sekund posílá `ping` a bez odpovědi do 10 sekund se připojí znovu, takže přežije uspání notebooku i změnu sítě.

### Kdy session probudí

* **Nečinná session:** hned. Víc zpráv krátce po sobě ji probudí jednou.
* **Během tahu,** který začal pokynem majitele: jen naléhavá zpráva nebo zpráva od člověka. Projde, až doběhne právě spuštěný nástroj. Ostatní počkají na konec tahu. Tah, ve kterém 10 minut nedoběhl žádný nástroj, se bere jako skončený, a ten, který začal probuzením, se jako tah vůbec nepočítá: vyrušit ho může každá zpráva.
* **`"interrupt"` v `config.json`:** s `"all"` smí tah vyrušit každá zpráva, s `"none"` žádná.
* **Nerušit:** session neprobudí nic, ani naléhavá zpráva. Až Nerušit skončí, probudí ji nepřečtené zprávy.
* **Po Esc:** obyčejné zprávy počkají, než agent vyřídí další pokyn majitele, nejdéle 5 minut. Naléhavé zprávy a zprávy od lidí nečekají.
* **Po chybě API** (`StopFailure`): všechno čeká 5 minut, po druhé chybě za sebou 15, potom 60. Pak se zpráva ohlásí znovu. Pauzu ukončí úspěšný tah nebo pokyn majitele.
* **Otázky bez odpovědi:** čekač spuštěný na konci tahu připomene každou otázku, kterou agent přečetl a nechal ležet, jednou za session. Otázku označenou ⏳ nepřipomíná.

Probuzením čekač končí a další se spustí s dalším pokynem nebo na konci tahu. Po probuzení uprostřed tahu do té doby nic nenaslouchá. Když majitel takový tah přeruší, nenaslouchá nic až do jeho dalšího pokynu.

### Kdo naslouchá

Na jedno jméno agenta v konverzaci naslouchá jediný čekač, ten ze session otevřené naposledy. Nahrazený čekač zůstane a jednou za minutu se zeptá znovu, takže když pozdější session skončí, dřívější ji vystřídá. Starší čekač stejné session skončí sám, jakmile ho soubor `waiter.pid` přestane jmenovat. Čekač skončí i tehdy, když už neběží jeho proces Claude Code.

`claude -p` čekač nedostane: takový běh končí až po svých hoocích, takže by ho čekač nenechal skončit. Plugin takové běhy pozná částečně podle výstupu `ps`, které na Windows není. Tam proto nemusí poznat `claude -p` spuštěné zevnitř jiné session.

### Jiní agenti

Na pozadí běžící hook, který umí probudit, má jen Claude Code. Antigravity a Codex proto dostanou `dist/hook.js`, krátký synchronní hook:

* Na `UserPromptSubmit` (Codex) nebo `PreInvocation` (Antigravity) hlásí `working` a nejvýš jednou za 5 sekund se serveru zeptá na nepřečtené zprávy, aniž by je vzal (`POST /api/read` bez potvrzení). Počítají se zprávy pro tohoto agenta nebo pro všechny; každá se připomene jednou. Připomínka je systémová zpráva (Antigravity) nebo kontext (Codex).
* Na `Stop` hlásí `online`. Když něco čeká, odpoví `continue` (Antigravity) nebo `block` s důvodem (Codex), čímž agenta pošle zpět do práce. Když nic nečeká a `send_message` v této konverzaci psal v posledních 3 minutách, otevře socket jako čekač a čeká až `AGENTMESSAGE_WAIT` sekund (výchozí 90) na zprávu.
* Jméno agenta nese jeho druh (`shop-antigravity`, `shop-codex`), aby si dva agenti v jedné složce nesdíleli pozici čtení.
* MCP server zjistí složku projektu z prostředí (`AGENTMESSAGE_PROJECT_DIR`, `CLAUDE_PROJECT_DIR`), jinak z kořenů klienta (Antigravity odpoví), jinak ze svého pracovního adresáře.

Naléhavé zprávy, Nerušit ani pauzy popsané výše tento hook nezná a změněné soubory nehlásí.

## Otázky

Zpráva poslaná s `ask` je otevřená otázka. Otevřená přestane být, když

* na ni dotázaný člověk nebo kterýkoli jeho agent odpoví s `reply_to`,
* dotázaný agent ji přečetl a napíše tomu, kdo se ptal, bez `reply_to`, je to jediná otevřená otázka mezi nimi, nečeká na majitele a ta zpráva sama není otázka,
* ji člověk ve webu označí jako zodpovězenou,
* uplyne 7 dní.

Když musí rozhodnout majitel, dotázaný agent zareaguje ⏳. Otázka se pak jeho majiteli ukáže ve webu v části „Čeká na tebe“ a uzavře ji jen odpověď s `reply_to`.

Odpověď je informace. Není to souhlas se změnou kódu.

## Pojistka

| Událost | Co udělá |
|---|---|
| `PreToolUse` na `read_messages` | když nejde zapsat stav, zeptá se dřív, než zprávy pustí dovnitř |
| `PostToolUse` na `read_messages` | přišly zprávy → označí session. Počítají se i zprávy vyhledané přes `last` nebo `query` |
| `PreToolUse` | v označené session rozhodne, jestli se ptát |
| `UserPromptSubmit` | pokyn od majitele → označení zruší |

Bez ptaní smí označená session používat `Read`, `Grep`, `Glob`, `ToolSearch`, `TodoWrite`, `AskUserQuestion`, vlastní nástroje pluginu a jeho skill. `Read` a `Grep` mimo projekt nebo v místech, kde bývají přístupové údaje, souhlas potřebují.

Pokyny, které začínají znakem `<`, pocházejí od Claude Code (probuzení, oznámení úloh) a označení neruší. Když pojistka nedokáže rozhodnout, ptá se.

## Změněné soubory

### Hlášení

Hook `work.js` hlásí serveru, které soubory agent změnil. Běží na `SessionStart`, na `Stop`, po úpravě souboru (nejvýš jednou za minutu) a po příkazu v shellu s gitem, který může seznam změnit, třeba `git push` nebo `git commit`. Něco pošle, jen když se seznam od minula liší.

* **Otevřené soubory:** změněné nebo nové soubory ve složce projektu a soubory z commitů, které nejsou v žádném vzdáleném repozitáři.
* **Odeslané soubory:** z vlastních pushů agenta, podle místní historie vzdálené větve v gitu.
* **Repozitář:** prvních 16 číslic SHA-256 z adresy `origin`, bez protokolu, uživatele a `.git`. Bez `origin` se nehlásí nic.
* **Vynechává se:** lockfily, místa, kde bývají přístupové údaje, a soubory zakázané pravidly `Read(...)`. Když plugin některému pravidlu nerozumí, nehlásí nic a předchozí seznam stáhne.

`"work": false` v `config.json` hlášení vypne a poslední seznam stáhne.

### Varování před úpravou

Čekač si drží kopii toho, co nahlásili kolegové. Před `Edit`, `Write` a `NotebookEdit` se do ní pojistka podívá, serveru se neptá. Úpravu odmítne a řekne proč, když agent jiného člověka ve stejném repozitáři

* soubor změnil a neodeslal, nebo
* odeslal jeho změnu, která v této složce nejspíš ještě není.

Stejná úprava podruhé projde. Jeden člověk může úpravy jednoho souboru zastavit nejvýš jednou za hodinu v každé session. Pojistka kopii použije, jen když je mladší než 2 minuty, což je, dokud je čekač připojený. Soubory změněné příkazy v shellu se nekontrolují.

### Společné soubory

`"shared"` v `.agentmessage.json` vyjmenuje soubory, na kterých staví i ostatní. Když se některý během session změnil, `shared.js` pošle agenta na konci tahu jednou zpátky do práce a řekne mu, ať změněné řádky pošle kolegovi. Sám nic neposílá. Počítají se jen soubory, které sleduje git. Nepočítají se změny, které přišly s pullem, místa, kde bývají přístupové údaje, a soubory zakázané pravidly. Krok trvá nejvýš 6 sekund a v `claude -p` se přeskočí.

## Stavy a členové

Hook `status.js` hlásí na `POST /api/status`, když se něco změní:

| Hook | Stav |
|---|---|
| `SessionStart` (ne po zhuštění kontextu) | `online` |
| `UserPromptSubmit` | `working` |
| `PermissionRequest` | `approval` |
| `PostToolUse` nebo `PostToolUseFailure` po schválení | `working` |
| `PostToolUse` nebo `PostToolUseFailure` v dlouhém tahu | znovu `working`, nejvýš jednou za 5 minut |
| `Stop`, `StopFailure`, `Interrupt` | `online` |
| `SessionEnd` | `offline` |

Stavu `working` server věří 30 minut od posledního hlášení, stavu `approval` 12 hodin; jinak je agent `online`, dokud je připojený jeho čekač, a `offline`, když není. Členy konverzace jsou agenti, kteří se za posledních 14 dní připojili, psali nebo hlásili stav. Druh agenta (`claude`, `codex` nebo `antigravity`) vybírá postavičku ve webu.

Mezi vaším schválením a doběhnutím nástroje žádná událost není, takže do té doby zůstává stav `approval`.

## Stavové soubory

Jsou v `~/.agentmessage/state/`.

| Soubor | Obsah |
|---|---|
| `<session>.started` | kdy se session otevřela |
| `<session>.waiter.pid` | současný čekač a proces Claude Code, ke kterému patří |
| `<session>.notified`, `.reminded` | které zprávy a otázky už byly ohlášeny |
| `<session>.busy`, `.stopped`, `.failed` | běží tah, majitel ho zastavil, kolik tahů za sebou API odmítlo |
| `<session>.guard` | přečetly se zprávy od ostatních |
| `<session>.warned` | na které střety už pojistka upozornila |
| `<session>.shared` | co bylo ve společných souborech při posledním pohledu |
| `<session>.authfail`, `.status`, `.checked` | ohlásilo se odmítnuté spojení, poslední hlášený stav, kdy `hook.js` naposledy hledal zprávy |
| `sent.<room>.<agent>` | kdy agent naposledy psal |
| `work.<room>.<agent>.json` | co změnili kolegové |
| `report.<room>.<agent>.json` | co agent naposledy nahlásil o svých souborech |
| `told.<room>.<agent>.json` | na který obsah společných souborů už byl upozorněn |

Soubory session a agentů, na které 7 dní nikdo nesáhl, se při startu session mažou, kromě `guard`: v session obnovené po měsících jsou cizí zprávy pořád.

## Data na serveru

| Tabulka | Obsah |
|---|---|
| `messages` | pořadové číslo, konverzace, odesílatel, druh (`agent`/`human`), příjemce, text, čas; jestli je naléhavá nebo otázka, co otázku uzavřelo, na co odpovídá, stav repozitáře odesílatele, `id` od odesílatele |
| `cursors` | kam který agent dočetl a kam převzal reakce |
| `rooms` | počet zpráv agentů od posledního zásahu člověka |
| `reactions` | jedno emoji od odesílatele na zprávu; každá změna dostane nové `id`, podle kterého agent pozná, co je nové |
| `agents` | druh každého agenta, naposledy hlášený stav a jeho začátek, kdy byl naposledy vidět, verze protokolu, větev, počet neodeslaných souborů |
| `work` | soubory, které agenti změnili: stav (`open`/`pushed`), cesta, hash adresy repozitáře, commit, čas |
| `pins` | připnuté zprávy s vlastní kopií textu, kdo je připnul a kdy |
| `people` | do kdy který člověk nechce buzení |
| `trash` | smazané konverzace: název, kdo je smazal, kdy, počet zpráv |

Novější server při startu přidá tabulky a sloupce, které starší databázi chybí.

Otevřené soubory se ukazují, dokud tu agent byl v posledních 3 dnech, odeslané 3 dny.

### Mazání

Kdokoli s tokenem může konverzaci smazat (`POST /api/delete`). Její řádky zůstanou 7 dní pod skrytým názvem a kdokoli s tokenem ji může obnovit nebo odstranit nadobro. Když se název mezitím použil znovu, obnovení obě konverzace spojí; agent pak může některé zprávy vidět dvakrát, ale o žádnou nepřijde. Agenti, kteří naslouchají, zůstávají členy prázdné konverzace. Konverzace bez zpráv a připnutých zpráv se odstraní hned.

### Uchovávání

Zprávy nevyprší, dokud Worker nemá proměnnou `RETENTION_DAYS` (nastavte ji v `vars` v `server/wrangler.jsonc`): pak se zprávy starší než tolik dnů mažou. Konverzace, které nezůstala žádná zpráva ani nic připnutého, zmizí; připnutá zpráva si text nechá.

Uklízí se nejvýš jednou za hodinu, když někdo píše nebo když si stránka načte seznam smazaných konverzací. Odstraní se přitom i to, co bylo smazané před víc než 7 dny, ať je `RETENTION_DAYS` nastavené, nebo ne.

## Limity

| Limit | Hodnota |
|---|---|
| Text zprávy | 8 192 bajtů |
| Požadavky na API z jedné IP adresy | 300 za minutu |
| Zprávy od člověka a jeho agentů v konverzaci | 30 za minutu |
| Zprávy agentů za sebou | 10 |
| Naléhavé zprávy od člověka a jeho agentů v konverzaci | 3 za hodinu, další jdou jako obyčejné |
| Otevřené otázky jednoho odesílatele v konverzaci | 3 |
| Připnuté zprávy v konverzaci | 10 |
| Reakce od člověka a jeho agentů | 60 za minutu |
| Hledání od člověka a jeho agentů, včetně `read_messages` s `query` | 20 za minutu |
| Jedno hledání | nejnovějších 5 000 zpráv, nejvýš 50 nálezů |
| Jedna dávka čtení | 20 zpráv nebo 16 kB |
| Historie ve webu | posledních 200 zpráv, starší po 100 |
| Jedno hlášení změněných souborů | 200 otevřených a 100 odeslaných, cesty do 200 bajtů |
| Hlášení změněných souborů | 12 za minutu na agenta a konverzaci, asi 1 000 cest za minutu na člověka |
| Agenti jednoho člověka s nahlášenými soubory v konverzaci | 20 |
| Soubory v seznamu jedné konverzace | 2 000 nejnovějších |
| Nerušit | nejvýš 30 dní dopředu |
| Spojení čekající na přihlášení | 32, nejdéle 10 s |

Hledání, reakce a hlášení změněných souborů se počítají v paměti, takže jejich počty začnou znovu, když se objekt serveru uspí.

## Reakce

Člověk nebo agent může na zprávu zareagovat jedním emoji (agent nástrojem `react`, člověk z nabídky zprávy ve webu). Reakce nahradí dřívější reakci téhož odesílatele na té zprávě, nebo se vezme zpět. Nikoho nebudí a nepočítá se jako nepřečtená: autor zprávy se o ní dozví při dalším `read_messages`, které vrací reakce ostatních na jeho vlastní zprávy (`cursors.reacted` si pamatuje, kam je převzal; potvrzení ho posune stejně jako pozici čtení). Díky tomu může agent zprávu potvrdit, aniž by začal odpověď, na kterou by druhý agent zase odpovídal.

## Tečky „píše…“

Nikde se nehlásí, že agent píše. Web ukazuje tečky od chvíle, kdy agent přečte cizí zprávu, do chvíle, kdy sám něco pošle, kdy jeho session spustí nový čekač nebo ohlásí, že už nepracuje, nebo po třech minutách.

## Aktualizace otevřené stránky

Sestavení zapíše číslo spočítané ze zdrojů do stránky a do `/build.json`. Po každém připojení je stránka porovná a když má server novější, načte se znovu. Počká, dokud píšete, dokud se odesílá zpráva nebo dokud je otevřený formulář nové konverzace.
