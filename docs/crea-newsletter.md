# Admin → Crea newsletter

Un solo percorso dentro il pannello per fare la newsletter: prodotti, foto, loghi e slide.
Riusa quello che c'era nei due strumenti separati (psc-foto-prodotti e image-generation-editor),
che restano attivi finché questo non convince.

1. **Prodotti**: dalla lista del magazzino con filtri (disponibili, senza foto, newsletter del file, ordine) oppure incollando gli EAN.
2. **Foto**: chi ha già `<EAN>.png` sul sito viene saltato. Per gli altri il server cerca la foto di partenza dall'EAN
   (Brave), poi Art Director + generatore su fal fanno la foto ambientata (stesse regole fisse e stesso system prompt
   dello strumento foto, letti da `impostazioni.foto_configurazione`). Ogni foto va **approvata**: solo allora il server
   la mette sul sito (`<EAN>.png` + `verticali/<EAN>.jpg`) e la collega al prodotto dell'app.
3. **Loghi**: dalla libreria `loghi/` del sito, per marca o inizio descrizione. Si caricano solo quelli che mancano.
4. **Controllo**: tutte le slide in una schermata, con foto, logo e prezzi (promo compreso, come «Esporta per newsletter»).
5. **Slide**: l'editor del generatore newsletter, con le slide già compilate. Export JPEG / ZIP come prima.

Il lavoro si salva da solo nel browser (IndexedDB): chiudendo la pagina non si perde. Su un altro computer no.

## Chiavi e sicurezza

Le chiavi stanno solo nelle Environment Variables di Vercel (progetto psc-app), **mai** con il prefisso `NEXT_PUBLIC_`.
Le usano solo le route `src/app/api/admin/newsletter/*`, dopo aver controllato che chi chiede sia admin
(e operatore foto attivo, per il registro delle generazioni). Il browser non le vede mai.

| Variabile | A cosa serve |
|---|---|
| `FAL_KEY` | generazione foto (Art Director + generatore su fal) |
| `FTP_HOST` | server FTP di Aruba: `ftplnx02.aruba.it` (il certificato è intestato a quel nome) |
| `FTP_USER`, `FTP_PASSWORD` | credenziali FTP dell'hosting |
| `FTP_DIR` | cartella foto sul server, es. `/www.privilegeshoppingclub.it/foto-prodotti` |
| `PUBLIC_BASE_URL` | indirizzo pubblico della stessa cartella, es. `https://www.privilegeshoppingclub.it/foto-prodotti` |
| `BRAVE_API_KEY` | ricerca della foto di partenza dall'EAN (facoltativa: senza, la foto si incolla a mano) |
| `FTP_SECURE`, `FTP_PORT`, `FTP_TLS_MAX` | facoltative, come nello strumento foto |

Sono gli stessi valori del progetto Vercel `psc-foto-prodotti`: si possono copiare da lì.

**Tetto di spesa**: prima di ogni generazione il server legge `foto_spesa_oggi()` (somma di `foto_generazioni.costo_eur`
di oggi, ora di Roma) e si ferma oltre `impostazioni.foto_tetto_giornaliero_eur` (10 € di partenza, si cambia dal passo Foto).

## SQL

Migrazione `supabase/migrations/20261225100000_crea_newsletter.sql` (rieseguibile): mette gli admin tra gli operatori
foto, aggiunge il tetto di spesa e la funzione `foto_spesa_oggi()`.

## Editor e Tailwind

L'editor (`src/components/admin/newsletter/EditorSlide.tsx`) è il generatore newsletter quasi com'era, con Tailwind.
Tailwind è caricato solo da `editor.css`, con le sole classi di quel file e senza il preflight globale: il resto
dell'app non cambia. `postcss.config.mjs` serve solo a questo.

## Newsletters con bozze (dal 25/12)

- `/admin/newsletter` ora è l'elenco **Newsletters**: newsletter programmate per data di uscita, con barra di completamento, e quelle già uscite.
- «Crea nuova newsletter» chiede la data di uscita e apre `/admin/newsletter/<id>`.
- Le bozze stanno nella tabella `newsletter_bozze` (solo admin, RLS). Si salvano da sole: prodotti, foto, loghi e slide. Le foto di partenza restano solo nel browser (IndexedDB `partenze:<id>`), perché sono pesanti.
- «Riempi fino a N» aggiunge prodotti disponibili non ancora scelti per punteggio (come la vetrina), scadenza vicina o valore fermo.
- Completamento: prodotti 10%, foto pronte 40%, loghi 20%, slide create 20%, «Pronta per l'uscita» 10%.
- SQL: `supabase/migrations/20261225180000_newsletter_bozze.sql`, da eseguire prima del merge.
