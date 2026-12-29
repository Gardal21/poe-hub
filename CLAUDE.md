# PoE Hub

Leggi `README.md`: cosa fa l'hub, regole che il progetto rispetta, cosa aggiornare a ogni lega. L'interfaccia e le risposte all'utente sono in italiano, codice e commenti in inglese. Ogni testo nuovo o cambiato vuole anche l'inglese in `lang/en.json`: `test/english.test.ts` elenca quelli che mancano.

## Sessioni cloud

- Usa Node 24, che non è quello predefinito: `export PATH=/opt/node24/bin:$PATH` in ogni comando.
- Se mancano `node_modules/` o `engine/`: `npm ci && npm run engine` (circa 15 secondi).
- Prima di dire che una modifica funziona: `npm run check` e `npm test`. Se ci sono test saltati manca il motore.
- Per provare l'hub: `npm run build && npm start`, poi <http://localhost:4790> con Playwright. L'utente non può aprire quell'indirizzo dal suo browser: mandagli gli screenshot delle pagine.
- `data/` non è in Git, quindi build, strategie e sessioni dell'utente non ci sono. Per provare con una sua build chiedigli il codice di Path of Building o il link pobb.in e importalo; `test/fixtures/` ha una build di esempio per gioco.
- Per non toccare `data/hub.db` durante una prova: `POE_HUB_DB=<altro file>`. La porta si cambia con `PORT`.
