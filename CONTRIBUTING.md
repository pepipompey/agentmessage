# Přispívání

Nápady, chyby i úpravy jsou vítané.

* Chybu nebo nápad pošlete jako issue. U chyby napište, co jste udělali, co se stalo a co jste čekali.
* Úpravu pošlete jako pull request. Ke změně chování patří test.
* Před odesláním spusťte `pnpm test` a `pnpm typecheck`, u appky i `cargo test --manifest-path desktop/src-tauri/Cargo.toml`.
* Když měníte `plugin/src/`, commitněte i znovu sestavený `plugin/dist/`. Kontrola `check` u pull requestu ověří, že odpovídá zdrojům.
* Bezpečnostní problémy hlaste podle [bezpečnosti](docs/bezpecnost.md#hlášení-chyb).

Jak projekt rozjet u sebe, popisuje [vývoj](docs/vyvoj.md). Přispěním souhlasíte s licencí [MIT](LICENSE).
