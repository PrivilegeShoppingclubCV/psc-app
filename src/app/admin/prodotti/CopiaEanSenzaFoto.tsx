"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

/**
 * Copia in un colpo gli EAN dei prodotti disponibili (non nascosti) che non hanno ancora
 * una foto, uno per riga, dal valore fermo più alto: si incollano nello strumento foto
 * («Oppure cerca per EAN»). Rispetta la ricerca e la newsletter scelte nella pagina;
 * senza filtri li prende tutti.
 * "Senza foto" = immagine_path vuoto, come il filtro «Senza foto»: le foto caricate sul sito
 * dallo strumento foto si collegano da sole (o con «Prendi foto dal sito»).
 */
export function CopiaEanSenzaFoto({ cerca, newsletter }: { cerca: string; newsletter: string }) {
  const [stato, setStato] = useState("");
  const [errore, setErrore] = useState("");
  const [testo, setTesto] = useState("");
  const [inCorso, setInCorso] = useState(false);

  async function copia() {
    const supabase = createClient();
    if (!supabase) return setErrore("Database non collegato.");
    setInCorso(true);
    setErrore("");
    setTesto("");
    setStato("Cerco i prodotti senza foto…");
    try {
      const eans: string[] = [];
      for (let da = 0; ; da += 1000) {
        let query = supabase
          .from("prodotti")
          .select("ean")
          .is("immagine_path", null)
          .gt("disponibilita", 0)
          .eq("nascosto", false)
          .order("valore_fermo", { ascending: false })
          .order("ean")
          .range(da, da + 999);
        if (newsletter === "senza") query = query.is("data_newsletter", null).not("prezzo_promo", "is", null);
        else if (newsletter) query = query.eq("data_newsletter", newsletter);
        for (const parola of cerca.replace(/[,()*%\\]/g, " ").split(/\s+/).filter(Boolean)) {
          query = query.or(["ean", "marca", "descrizione", "categoria"].map((c) => `${c}.ilike.%${parola}%`).join(","));
        }
        const { data, error } = await query;
        if (error) throw error;
        eans.push(...(data ?? []).map((r: { ean: string }) => String(r.ean ?? "").trim()).filter(Boolean));
        if (!data || data.length < 1000) break;
      }
      const unici = [...new Set(eans)];
      if (!unici.length) {
        setStato("Nessun prodotto disponibile senza foto con questi filtri.");
        return;
      }
      const elenco = unici.join("\n");
      try {
        await navigator.clipboard.writeText(elenco);
        setStato(`Copiati ${unici.length} EAN, uno per riga, dal valore fermo più alto. Incollali nello strumento foto in «Oppure cerca per EAN».`);
      } catch {
        // Se il browser non lascia copiare, l'elenco resta nel riquadro da selezionare a mano.
        setStato(`${unici.length} EAN pronti: il browser non ha permesso di copiarli, selezionali qui sotto (Ctrl+A, Ctrl+C).`);
        setTesto(elenco);
      }
    } catch (e) {
      setErrore(e instanceof Error ? e.message : String(e));
      setStato("");
    } finally {
      setInCorso(false);
    }
  }

  const filtri = [newsletter && (newsletter === "senza" ? "promo senza data" : `newsletter ${newsletter.split("-").reverse().join("/")}`), cerca && `ricerca «${cerca}»`].filter(Boolean);

  return (
    <div className="admin-foto-sito">
      <button
        type="button"
        className="psc-btn psc-btn--secondary"
        onClick={copia}
        disabled={inCorso}
        title={filtri.length ? `Solo i prodotti di: ${filtri.join(", ")}` : "Tutti i prodotti disponibili senza foto"}
      >
        {inCorso ? "Copio…" : filtri.length ? "Copia EAN senza foto (filtrati)" : "Copia EAN senza foto"}
      </button>
      {stato && <p className="t-caption" role="status">{stato}</p>}
      {testo && <textarea className="psc-field__input" readOnly rows={6} value={testo} onFocus={(e) => e.currentTarget.select()} />}
      {errore && <p className="admin-errore-campo" role="alert">{errore}</p>}
    </div>
  );
}
