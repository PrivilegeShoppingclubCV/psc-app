// Solo server: invio delle email di avviso agli admin, con l'SMTP del club
// (lo stesso che usa Supabase per i codici di accesso, es. Aruba smtps.aruba.it:465).
// Variabili su Vercel: SMTP_HOST, SMTP_PORT (465 = SSL), SMTP_USER, SMTP_PASS,
// SMTP_FROM (facoltativa, se no SMTP_USER).

import nodemailer from "nodemailer";

const host = process.env.SMTP_HOST ?? "";
const user = process.env.SMTP_USER ?? "";
const pass = process.env.SMTP_PASS ?? "";
const porta = Number(process.env.SMTP_PORT || 465);
const mittente = process.env.SMTP_FROM || (user ? `Privilege Shopping Club <${user}>` : "");

export const smtpConfigurato = Boolean(host && user && pass);

export async function inviaEmail(a: string[], oggetto: string, testo: string, html: string) {
  if (!smtpConfigurato) throw new Error("SMTP non configurato: mancano SMTP_HOST, SMTP_USER o SMTP_PASS su Vercel.");
  if (!a.length) throw new Error("Nessun admin a cui mandare l'email.");
  const trasporto = nodemailer.createTransport({ host, port: porta, secure: porta === 465, auth: { user, pass } });
  await trasporto.sendMail({ from: mittente, to: a.join(", "), subject: oggetto, text: testo, html });
}
