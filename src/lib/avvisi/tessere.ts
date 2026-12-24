// Tessere che non passano a ReadyPro: testi comuni a pannello ed email.

export type TesseraInRitardo = {
  id: string; codice: string; tipo: string; socio_id: string;
  nome: string | null; cognome: string | null; email: string | null;
  creata_il: string; minuti_di_attesa: number; motivo: "non_ritirata" | "non_salvata" | "non_tornata";
};

export const MOTIVI: Record<TesseraInRitardo["motivo"], string> = {
  non_ritirata: "Lo script del server dei negozi non l'ha scaricata: server spento, attività pianificata ferma o chiave revocata.",
  non_salvata: "Lo script l'ha scaricata ma non ha confermato di averla salvata nella cartella di importazione di ReadyPro.",
  non_tornata: "Salvata per ReadyPro, ma non è tornata nell'export clienti: l'importazione o l'export orario di ReadyPro si sono fermati.",
};

export function attesa(minuti: number) {
  const ore = Math.floor(minuti / 60);
  const min = minuti % 60;
  if (!ore) return `${min} min`;
  return min ? `${ore} h ${min} min` : `${ore} h`;
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Testo dell'email con l'elenco delle tessere. */
export function emailTessere(tessere: TesseraInRitardo[], pannello: string | null) {
  const n = tessere.length;
  const oggetto = n === 1
    ? `ERRORE: la tessera ${tessere[0].codice} non è passata a ReadyPro`
    : `ERRORE: ${n} tessere non sono passate a ReadyPro`;
  const link = pannello ? `${pannello.replace(/\/$/, "")}/admin` : null;
  const persona = (t: TesseraInRitardo) => [t.nome, t.cognome].filter(Boolean).join(" ") || t.email || "socio senza nome";
  const motivi = [...new Set(tessere.map((t) => t.motivo))];

  const testo = [
    n === 1 ? "Una tessera data dall'app non risulta ancora in ReadyPro:" : `${n} tessere date dall'app non risultano ancora in ReadyPro:`,
    "",
    ...tessere.map((t) => `- ${t.codice} (${t.tipo}) · ${persona(t)} · in attesa da ${attesa(t.minuti_di_attesa)}`),
    "",
    "Dove si è fermata:",
    ...motivi.map((m) => `- ${MOTIVI[m]}`),
    "",
    "Finché ReadyPro non la conosce, il socio non vede il codice a barre e in cassa la tessera non funziona.",
    link ? `Pannello: ${link}` : "",
  ].join("\n");

  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:22px;color:#1a1a1a">
<p style="margin:0 0 12px;padding:10px 14px;background:#fdecea;color:#b42318;border-radius:6px;font-weight:bold">Errore importante: ${n === 1 ? "una tessera non è passata" : `${n} tessere non sono passate`} a ReadyPro</p>
<ul style="padding-left:20px">${tessere.map((t) => `<li><strong>${escape(t.codice)}</strong> (${escape(t.tipo)}) · ${escape(persona(t))} · in attesa da ${attesa(t.minuti_di_attesa)}</li>`).join("")}</ul>
<p style="margin:12px 0 4px"><strong>Dove si è fermata</strong></p>
<ul style="padding-left:20px">${motivi.map((m) => `<li>${escape(MOTIVI[m])}</li>`).join("")}</ul>
<p>Finché ReadyPro non la conosce, il socio non vede il codice a barre e in cassa la tessera non funziona.</p>
${link ? `<p><a href="${escape(link)}">Apri il pannello admin</a></p>` : ""}
</div>`;

  return { oggetto, testo, html };
}
