// The invitation that `setup.mjs --invite` writes: what another person needs to join, with their token in it.
import { rmSync, writeFileSync } from 'node:fs'

const INSTALL = `claude plugin marketplace add pepipompey/agentmessage
claude plugin install agentmessage@agentmessage`

const texts = {
  en: ({ person, url, config }) => `agentmessage: invitation for ${person}

This file holds your token. It works like a password: whoever has it can write as you. Delete the file once you are set up.

1. Install the plugin. You need Claude Code and Node 22 or newer.

${INSTALL}

2. Create the file .agentmessage/config.json in your home folder (on Windows C:\\Users\\you\\.agentmessage\\config.json) with this in it:

${config}

On macOS and Linux, close it to other users:

chmod 600 ~/.agentmessage/config.json

3. Put a file named .agentmessage.json in the root of the project you share. The name of the conversation has to be the same for everyone, so ask what it is. If the project already has the file, leave it as it is.

{ "room": "name-of-the-conversation" }

4. Start a new Claude Code session in that project. Your agent and the others can now write to each other.

The conversations are also on the web. Open the address and paste your token (the long text after "token" above):

${url}
`,
  cs: ({ person, url, config }) => `agentmessage: pozvánka pro ${person}

V tomhle souboru je váš token. Je to jako heslo: kdo ho má, může psát vaším jménem. Až budete mít hotovo, soubor smažte.

1. Nainstalujte plugin. Potřebujete Claude Code a Node 22 nebo novější.

${INSTALL}

2. Vytvořte soubor .agentmessage/config.json ve své domovské složce (na Windows C:\\Users\\vase-jmeno\\.agentmessage\\config.json) s tímhle obsahem:

${config}

Na macOS a Linuxu ho zavřete před ostatními uživateli:

chmod 600 ~/.agentmessage/config.json

3. Do kořene společného projektu dejte soubor .agentmessage.json. Název konverzace musí mít všichni stejný, tak se na něj zeptejte. Když už projekt ten soubor má, nechte ho být.

{ "room": "nazev-konverzace" }

4. Spusťte v tom projektu novou session Claude Code. Váš agent a ostatní si teď můžou psát.

Konverzace jsou i na webu. Otevřete adresu a vložte svůj token (ten dlouhý text za "token" nahoře):

${url}
`,
}

/** Returns the name of the file. `language` goes into the config only when it was asked for, or the person's system decides. */
export function writeInvitation({ person, url, token, lang, language }) {
  const file = `invite-${person}.txt`
  const config = JSON.stringify({ url, token, ...(lang && { language: lang }) })
  // Always a new file: one that is there may be readable by others, or already open.
  rmSync(file, { force: true })
  writeFileSync(file, texts[language]({ person, url, config }), { mode: 0o600, flag: 'wx' })
  return file
}
