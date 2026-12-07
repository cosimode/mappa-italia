# Tracce

**La mappa dei comuni italiani che hai visitato.** Ti registri, colori i posti dove sei stato e vedi crescere la tua Italia, comune dopo comune.

**[Apri Tracce → cosimode.github.io/mappa-italia](https://cosimode.github.io/mappa-italia/)**

![Tracce: la mappa con i comuni colorati, il diario a sinistra e la classifica a destra](docs/screenshot.png)

## Cosa si può fare

- **Colorare i comuni visitati** cliccando sulla mappa, con otto colori a evidenziatore e, se vuoi, la data della visita.
- **Colorare il comune in cui ti trovi** con un tocco, usando la posizione del telefono.
- **Cercare** uno qualsiasi dei 7.896 comuni italiani.
- **Statistiche:** regioni e province toccate, la regione che conosci meglio, i tuoi punti estremi e la distanza tra il comune più a nord e quello più a sud.
- **Passaporto:** nove obiettivi da sbloccare, come timbri (Roma, le isole, tutte le 20 regioni…).
- **Classifica** degli esploratori, con le mappe degli altri da guardare.
- **Cartolina:** un'immagine della tua mappa pronta da condividere sui social.
- **Link condivisibile** alla propria mappa, in sola lettura.
- **Installabile come app** sul telefono (PWA).

## Come funziona

| Parte | Tecnologia |
| --- | --- |
| Interfaccia | React 19 + Vite |
| Mappa | Leaflet con rendering su canvas |
| Confini | TopoJSON dei comuni ISTAT (elaborazione Openpolis), salvato nel progetto |
| Account e dati | Supabase: autenticazione e PostgreSQL |
| Sicurezza dei dati | Row Level Security: ogni utente può leggere e scrivere solo le proprie visite |
| Pubblicazione | GitHub Pages |

Alcune scelte tecniche:

- **7.896 poligoni senza scatti.** La mappa è disegnata su canvas invece che con un elemento SVG per comune. Quando colori un comune viene ridisegnato solo quello, non l'intera mappa.
- **Confini leggeri e sempre disponibili.** Il file TopoJSON è salvato nel progetto con le sole proprietà necessarie (2,8 MB, circa 650 KB compresso). I confini regionali e la costa vengono ricavati al volo dalla topologia condivisa, senza file aggiuntivi.
- **Statistiche che non dipendono dalle date.** Chi si iscrive di solito inserisce in un colpo tutti i comuni visti negli anni, quindi le statistiche si basano sulla geografia (copertura, estremi, distanze) e non sul momento dell'inserimento.
- **Compatibilità con i dati esistenti.** I comuni sono identificati dal codice ISTAT. I colori della prima versione restano nel database e vengono mostrati con la tinta più vicina della nuova palette.

## Avviarlo in locale

```bash
npm install
npm run dev
```

Poi apri `http://localhost:5173/mappa-italia/`.

Per pubblicare su GitHub Pages:

```bash
npm run deploy
```

## Crediti

- Confini comunali © [ISTAT](https://www.istat.it/), elaborazione [Openpolis](https://github.com/openpolis/geojson-italy), licenza [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Regole su cosa vale come visita ispirate a [NomadMania](https://nomadmania.com/minimal-visit/).

Progetto di [Cosimo De Pasquale](https://github.com/cosimode).
