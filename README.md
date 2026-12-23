# PoE Hub

Hub personale per Path of Exile 1 e 2. Gira solo su questo computer e non tocca mai il gioco.

**Avvio:** doppio clic su `start.cmd`: scarica gli aggiornamenti da GitHub, ricostruisce quello che è cambiato e apre <http://localhost:4790>. Servono Node.js 24 o superiore e Git. Senza rete, o se un file cambiato su questo computer impedisce l'aggiornamento, parte la versione che hai già. Al primo avvio scarica lo storico prezzi (qualche minuto); l'hub si può già usare.

## Sezioni

- **Home:** la tua build, il prossimo upgrade, i punti deboli e cosa si muove sul mercato.
- **Mercato:** prezzi del currency exchange, andamento e confronto con le leghe passate.
- **Farming:** strategie, sessioni, divine all'ora reali.
- **Build:** importa una build da Path of Building (file, codice o link pobb.in). Calcola l'equipaggiamento BiS partendo dalla build, a tre livelli di spesa, e il percorso per arrivarci un pezzo alla volta. Poi albero, gemme, anoint e il diario dei cambi.
- **Item:** incolla un item copiato con Ctrl+Alt+C per vedere tier, roll, link di ricerca e cosa cambia nella tua build.
- **Crafting:** in PoE 1 il costo medio di ogni metodo per arrivare ai mod scelti, da confrontare con il prezzo di acquisto. In PoE 2 il confronto tra le orb da usare adesso.
- **Lega:** cosa è aggiornato e cosa è cambiato dalla lega precedente.

I pannelli si trascinano dal titolo, si ridimensionano dall'angolo e si nascondono dal menu "Pannelli". La disposizione resta salvata nel browser.

## Build e Crafting: cosa sapere

- **BiS:** parte da abilità, albero e gemme, non da quello che indossi. Tiene al massimo le resistenze e copre attributi e Spirit. "Economico" usa rari con 4 mod di tier 3, "Buono" 5 mod di tier 2, "Massimo" 6 mod di tier 1 e gli unici rari. Il calcolo dura circa un minuto.
- Se cambi albero o gemme, l'hub ti avvisa di ricalcolare il BiS. Il cursore tra sopravvivenza e danno decide cosa conta di più.
- Ogni suggerimento mostra cosa migliora e cosa peggiora in tutta la build, sia se lo fai oggi sia con tutto il BiS addosso.
- **Diario:** ogni cambio fatto dall'hub viene scritto con il suo effetto, e puoi tornare a una versione precedente. Per le build collegate a un file di Path of Building il diario registra i cambi quando apri la pagina Build, ma le modifiche si fanno in Path of Building.

- Servono i calcoli di Path of Building: installali dalla sezione Lega o con `npm run engine` (circa 600 MB, richiede Git). Su Linux servono anche `make` e un compilatore C (su Ubuntu `build-essential`): lo script compila la versione di LuaJIT usata da Path of Building.
- Le build prese dai file di Path of Building restano collegate: l'hub le rilegge ma non le modifica mai.
- I prezzi di unici e rari vanno scritti a mano: GGG non pubblica un'API per leggerli.
- **Le percentuali di PoE 2 sono stime.** I pesi dei mod non sono pubblici, quindi ogni tier conta uguale.
- In PoE 1 si assume che un raro abbia 4, 5 o 6 mod in rapporto 8:3:1 e che metà delle Alteration dia due mod. La seconda non ha una fonte.
- Il crafting copre armi, armature e accessori, non jewel e flask. Non considera blocchi dei mod al banco, Recombinator o Eldritch currency.

## A ogni nuova lega

1. Apri l'hub qualche ora dopo il lancio: se la lega compare nei dati GGG, premi "Rendila la lega attuale" nella sezione Lega.
2. Aggiorna il lettore di item: `npm run vendor`, `npm test`, `npm run build`.
3. Aspetta che Path of Building pubblichi la versione della lega, poi in Lega premi "Cerca aggiornamenti" e lancia `npm test`. In Build crea una copia sull'albero nuovo.
4. Ricontrolla le regole di crafting scritte a mano in `server/craft.ts`: costi Harvest (`HARVEST`), livelli minimi delle orb di PoE 2 (`POE2_ORBS`), distribuzione dei mod (`SPLIT`).
5. Rivedi `chase.json`: è la lista degli unici troppo cari per i livelli "Economico" e "Buono".
6. Nella sezione Lega guarda gli item spariti e nuovi, poi conferma o archivia le strategie.
7. Rileggi le [regole GGG](https://www.pathofexile.com/developer/docs) e aggiorna `policyCheckedOn` in `leagues.json`.

## Regole che il progetto rispetta

- Nessun contatto con client, memoria, file o log del gioco. Nessun tasto simulato, nessun overlay.
- Nessuna chiamata all'API del trade, che GGG non documenta, e nessun cookie di sessione. I link al trade si aprono nel browser.
- Nessun uso commerciale.

## Dati e licenze

- Prezzi: [currency exchange API](https://www.pathofexile.com/developer/docs/reference) ufficiale GGG.
- Nomi e immagini degli item: [RePoE](https://repoe-fork.github.io). Dati e immagini appartengono a Grinding Gear Games. Le immagini si scaricano quando servono e restano in `data/art`.
- Lettore di item: [Awakened PoE Trade](https://github.com/SnosMe/awakened-poe-trade) e [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2), licenza MIT. In `vendor/` ci sono copie non modificate: non vanno cambiate a mano.
- Calcoli, mod e pesi: [Path of Building Community](https://github.com/PathOfBuildingCommunity/PathOfBuilding) e la versione [PoE 2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2), licenza MIT. In `engine/` ci sono copie non modificate; `engine-src/` contiene il programma che le fa girare senza finestra. Su Linux `engine/luajit` è [LuaJIT](https://luajit.org), licenza MIT, compilato dai sorgenti ufficiali.
- Le tue strategie, sessioni, build e upgrade sono in `data/hub.db`: è il file da salvare in un backup.

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

## Per chi sviluppa

`npm run check` controlla i tipi, `npm test` esegue i test, `npm run dev` avvia l'interfaccia con ricarica automatica (tieni acceso anche `npm start`).

Calcoli e test girano su Windows e Linux. Per le sessioni cloud di Claude Code le istruzioni sono in `CLAUDE.md`.
