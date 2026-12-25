// Solo server (non importare da componenti "use client"). Collegamento FTP al sito (hosting Aruba): foto prodotto e loghi dei brand.
// Stessa logica dello strumento foto (psc-foto-prodotti, api/_ftp.js).
// Variabili su Vercel: FTP_HOST, FTP_USER, FTP_PASSWORD, FTP_DIR, PUBLIC_BASE_URL (+ FTP_SECURE, FTP_PORT, FTP_TLS_MAX).
import { Readable } from "node:stream";
import type { Client } from "basic-ftp";

export type ErroreStato = Error & { status?: number };

export function errore(messaggio: string, status: number): ErroreStato {
  return Object.assign(new Error(messaggio), { status });
}

export function env(name: string) {
  return String(process.env[name] || "").trim();
}

/** Indirizzo pubblico della cartella foto sul sito (senza / finale). */
export function publicBaseUrl() {
  return (env("PUBLIC_BASE_URL") || env("NEXT_PUBLIC_FOTO_SITO_URL") || "https://www.privilegeshoppingclub.it/foto-prodotti").replace(/\/+$/, "");
}

export function variabiliFtpMancanti() {
  return ["FTP_HOST", "FTP_USER", "FTP_PASSWORD", "FTP_DIR", "PUBLIC_BASE_URL"].filter((n) => !env(n));
}

export function ftpMessage(err: unknown) {
  const msg = String((err as Error)?.message || err || "");
  if (/530|login|authentication/i.test(msg)) return "Utente o password FTP sbagliati (controlla FTP_USER e FTP_PASSWORD su Vercel).";
  if (/ENOTFOUND|EAI_AGAIN/i.test(msg)) return "Server FTP non trovato: controlla FTP_HOST su Vercel.";
  if (/ETIMEDOUT|timeout/i.test(msg)) return "Il server FTP non risponde (timeout). Riprova tra poco.";
  const certHost = /DNS:([\w.-]+)/.exec(msg);
  if (/altnames/i.test(msg) && certHost)
    return `Il certificato FTP è intestato a ${certHost[1]}: su Vercel metti FTP_HOST=${certHost[1]} e rifai il deploy.`;
  if (/certificate|TLS|SSL|self.signed/i.test(msg)) return `Problema con la connessione cifrata (${msg}).`;
  if (/550|permission|denied/i.test(msg)) return `Il server non permette di scrivere in FTP_DIR (${msg}).`;
  return msg || "Errore FTP";
}

/** TLS 1.2: con TLS 1.3 il server di Aruba blocca il canale dati senza errore. */
function tlsOptions() {
  return { servername: env("FTP_HOST"), maxVersion: (env("FTP_TLS_MAX") || "TLSv1.2") as "TLSv1.2" | "TLSv1.3" };
}

/**
 * Aruba ogni tanto lascia fermo il canale dati a metà invio. Un PNG da 5 MB va su
 * in 1-2 secondi: dopo PASSO_MS si chiude, si riapre e si rimanda solo quel file,
 * tutto entro SCADENZA_MS (sotto i 60 secondi della funzione).
 */
const PASSO_MS = 12000;
const SCADENZA_MS = 52000;

export function conLimite<T>(promessa: Promise<T>, ms: number, passo: string, client: Client): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  promessa.catch(() => {});
  return Promise.race([
    promessa,
    new Promise<never>((_, rej) => {
      t = setTimeout(() => {
        client.close();
        rej(errore(`Il server FTP non risponde (bloccato su: ${passo}). Riprova tra poco.`, 504));
      }, ms);
    }),
  ]).finally(() => clearTimeout(t));
}

export async function nuovoClient() {
  const { Client } = await import("basic-ftp");
  return new Client(20000);
}

export function accedi(client: Client) {
  return client.access({
    host: env("FTP_HOST"),
    port: Number(env("FTP_PORT")) || 21,
    user: env("FTP_USER"),
    password: env("FTP_PASSWORD"),
    secure: env("FTP_SECURE").toLowerCase() !== "false",
    secureOptions: tlsOptions(),
  });
}

export function cartellaBase() {
  return env("FTP_DIR").replace(/\/+$/, "") || "/";
}

export type FileFtp = { dir: string; name: string; buf: Buffer };

/** Carica i file uno dopo l'altro; un invio bloccato si riprova da capo con una connessione nuova. */
export async function putFiles(files: FileFtp[], inizio = Date.now()) {
  const base = cartellaBase();
  const restano = () => inizio + SCADENZA_MS - Date.now();
  let client: Client | null = null;
  try {
    for (const f of files) {
      const passo = `invio ${f.name} (${Math.round(f.buf.length / 1024)} KB)`;
      for (;;) {
        const ms = Math.min(PASSO_MS, restano());
        try {
          if (ms < 3000) throw errore(`Il server FTP non risponde (bloccato su: ${passo}). Riprova tra poco.`, 504);
          if (!client) {
            client = await nuovoClient();
            await conLimite(accedi(client), ms, "collegamento", client);
          }
          const c: Client = client;
          await conLimite(
            (async () => {
              await c.ensureDir(f.dir ? `${base}/${f.dir}` : base);
              // Prima un file temporaneo, poi lo rinomina: chi apre la foto vede la vecchia, mai una a metà.
              const tmp = `.${f.name}.part`;
              await c.uploadFrom(Readable.from(f.buf), tmp);
              try {
                await c.remove(f.name);
              } catch {
                /* non esisteva */
              }
              await c.rename(tmp, f.name);
            })(),
            ms,
            passo,
            c,
          );
          break;
        } catch (e) {
          client?.close();
          client = null;
          if ((e as ErroreStato).status !== 504 || restano() < 5000) throw e;
        }
      }
    }
  } finally {
    client?.close();
  }
}

/** Cancella dei file (percorsi relativi a FTP_DIR). Restituisce quanti ne ha tolti. */
export async function rimuoviFile(percorsi: string[]) {
  const client = await nuovoClient();
  let tolti = 0;
  try {
    await conLimite(accedi(client), 15000, "collegamento", client);
    await conLimite(
      (async () => {
        for (const p of percorsi) {
          try {
            await client.remove(`${cartellaBase()}/${p}`);
            tolti++;
          } catch {
            /* non c'era */
          }
        }
      })(),
      20000,
      "cancellazione",
      client,
    );
  } finally {
    client.close();
  }
  return tolti;
}

/** Elenco dei file di una sottocartella (vuoto se non esiste). */
export async function elencaCartella(dir: string) {
  const client = await nuovoClient();
  try {
    await conLimite(accedi(client), 15000, "collegamento", client);
    return await conLimite(
      (async () => {
        try {
          return await client.list(`${cartellaBase()}/${dir}`);
        } catch {
          return [];
        }
      })(),
      20000,
      "elenco cartella",
      client,
    );
  } finally {
    client.close();
  }
}

/** .htaccess che permette a newsletter e app di leggere le foto dal browser (CORS). */
export const HTACCESS = `# Creato da psc-app (Crea newsletter): le foto si possono leggere anche da newsletter e app.
<IfModule mod_headers.c>
  <FilesMatch "\\.(png|jpe?g|webp|svg|json)$">
    Header set Access-Control-Allow-Origin "*"
  </FilesMatch>
</IfModule>
`;
