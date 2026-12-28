// Tipi condivisi di «Crea newsletter» (browser e server).

export type ProdottoNL = {
  id: string;
  ean: string;
  sku: string | null;
  marca: string | null;
  descrizione: string;
  colore: string | null;
  taglia: string | null;
  categoria: string | null;
  disponibilita: number;
  prezzo_listino: number | null;
  prezzo_soci: number | null;
  prezzo_promo: number | null;
  data_newsletter: string | null;
  valore_fermo: number | null;
  immagine_path: string | null;
  scadenza: string | null;
  arrivato_il: string | null;
};

/** La foto del prodotto in questo lavoro. */
export type StatoFoto =
  | "da_controllare" // non so ancora se è sul sito
  | "sul_sito" // c'è già sul sito: si salta (si può rifare)
  | "manca" // serve generarla
  | "in_coda"
  | "cerco" // cerca la foto di partenza sul web
  | "genero"
  | "da_approvare" // generata, aspetta il tuo ok
  | "carico" // va sul sito
  | "caricata" // approvata e sul sito
  | "errore";

export type FotoLavoro = {
  stato: StatoFoto;
  /** Foto di partenza (data URL) trovata sul web, incollata o caricata. */
  partenza?: string;
  fontePartenza?: string;
  /** Indicazione per questa foto, vale più delle regole di scena. */
  nota?: string;
  /** PNG 2K su fal, finché non è approvato. */
  falUrl?: string;
  generationId?: number | null;
  prompt?: string;
  messaggio?: string;
  /** Zoom e spostamento del taglio verticale per l'app (l'originale resta intero). */
  taglio?: import("./taglio").Taglio;
  /** Rifare anche se è già sul sito. */
  rifai?: boolean;
  /**
   * Quando è stata caricata sul sito (ms). Il file ha sempre lo stesso nome (<EAN>.png):
   * serve come ?v= perché il browser non mostri la foto vecchia dalla cache.
   */
  caricataIl?: number;
};

export type Lavoro = {
  versione: 1;
  creatoIl: string;
  aggiornatoIl: string;
  passo: number;
  prodotti: ProdottoNL[];
  foto: Record<string, FotoLavoro>;
  /** slug del logo scelto a mano per un EAN ("" = nessun logo). */
  logoScelto: Record<string, string>;
  dataNewsletter: string;
  /** Quanti prodotti hanno il logo a posto (o «nessun logo» scelto), l'ultima volta che si è guardato. */
  loghiOk?: number;
  /** Le slide sono state create almeno una volta nell'editor. */
  slideCreate?: boolean;
};

/** Completamento della newsletter, 0-100: prodotti 10, foto 40, loghi 20, slide 20, segnata pronta 10. */
export function completamento(l: Lavoro, pronta: boolean): number {
  const n = l.prodotti.length;
  if (!n) return 0;
  const foto = l.prodotti.filter((p) => ["sul_sito", "caricata"].includes(l.foto[p.ean]?.stato ?? "")).length;
  return Math.round(10 + (40 * foto) / n + (20 * Math.min(n, l.loghiOk ?? 0)) / n + (l.slideCreate ? 20 : 0) + (pronta ? 10 : 0));
}
