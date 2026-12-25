// Solo server. Art Director condiviso (porta di psc-foto-prodotti/api/_art-director.js):
// un modello di visione su OpenRouter (via fal) guarda le foto e, col system prompt,
// restituisce un JSON con il campo "Prompt". Le regole fisse qui sotto valgono sempre,
// anche se il system prompt salvato nelle impostazioni non le contiene.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Fal = { subscribe: (id: string, opz: { input: Record<string, unknown>; logs?: boolean }) => Promise<any> };

/** Trova il JSON dell'Art Director nel testo (con il reasoning prima del JSON può esserci altro testo). */
export function jsonDaLlm(output: unknown): Record<string, unknown> | null {
  const text = String(output || "").trim();
  const end = text.lastIndexOf("}");
  for (let i = text.indexOf("{"); i >= 0 && i < end; i = text.indexOf("{", i + 1)) {
    try {
      const json = JSON.parse(text.slice(i, end + 1));
      if (json && typeof json === "object" && Object.keys(json).some((k) => k.toLowerCase() === "prompt")) return json;
    } catch {
      /* prova dalla graffa successiva */
    }
  }
  return null;
}

export function promptFromLlm(output: unknown): string {
  const json = jsonDaLlm(output);
  const key = json && Object.keys(json).find((k) => k.toLowerCase() === "prompt");
  const v = key ? json![key] : null;
  if (typeof v === "string" && v.trim()) return v.trim();
  throw new Error("L'Art Director non ha restituito un JSON valido con il campo Prompt");
}

export function jsonLeggibile(output: unknown): string {
  const json = jsonDaLlm(output);
  return json ? JSON.stringify(json, null, 2) : String(output || "").trim();
}

export function formatError(err: any): string {
  const body = err && err.body;
  const dig = (d: any) => (typeof d === "string" ? d : Array.isArray(d) && d[0] && d[0].msg ? String(d[0].msg) : null);
  return (
    dig(body && body.detail) ||
    (body && body.error && body.error.message) ||
    (typeof (body && body.error) === "string" ? body.error : null) ||
    (body && body.message) ||
    (err && err.message) ||
    "Errore del server"
  );
}

// Modelli che hanno risposto "Reasoning is mandatory": finché la funzione resta calda si chiede subito con reasoning.
const VOGLIONO_REASONING = new Set<string>();
const SEMPRE_REASONING = /gemini-4/i;

export async function chiediArtDirector(
  fal: Fal,
  { model, systemPrompt, prompt, imageUrls }: { model: string; systemPrompt: string; prompt: string; imageUrls: string[] },
) {
  const chiedi = (reasoning: boolean) =>
    fal.subscribe("openrouter/router/vision", {
      input: {
        model,
        system_prompt: systemPrompt,
        prompt,
        image_urls: imageUrls,
        temperature: 0.7,
        ...(reasoning ? { reasoning: true } : {}),
      },
      logs: false,
    });
  if (VOGLIONO_REASONING.has(model) || SEMPRE_REASONING.test(model)) return chiedi(true);
  try {
    return await chiedi(false);
  } catch (e: any) {
    if (!/reasoning is mandatory|reasoning.*required|cannot be disabled/i.test(formatError(e) + " " + JSON.stringify(e?.body || ""))) throw e;
    VOGLIONO_REASONING.add(model);
    return chiedi(true);
  }
}

/**
 * Le foto di partenza sono fatte in negozio: sul prodotto c'è spesso l'etichetta
 * bianca del negozio (codice a barre, "PREZZO CONSIGLIATO / PREZZO TESSERATO",
 * EAN) o un cartellino da scaffale. Questa regola vale sempre, anche se il
 * system prompt salvato nelle Impostazioni non la contiene.
 */
export const REGOLA_ETICHETTE_ART_DIRECTOR = `STORE PRICE STICKERS (mandatory, always applies): the source photos are taken inside a shop. The product may carry stickers or tags added by the store, such as a white price label with a barcode, "PREZZO CONSIGLIATO" / "PREZZO TESSERATO", prices in euro, EAN numbers, shelf labels, security tags or handwritten price tags. These are NOT part of the product: never describe them in product_lock, and state explicitly in product_lock and in the Prompt that all store price stickers, barcode labels and shelf tags must be removed, with the surface underneath restored as clean original packaging. Keep the manufacturer's own label, logo, printed text and packaging exactly as they are (including any barcode printed directly on the original packaging by the brand).`;

export const REGOLA_ETICHETTE_GENERATORE = "Remove every sticker or tag added by the store: no white price label, no barcode sticker, no \"PREZZO CONSIGLIATO\" / \"PREZZO TESSERATO\" label, no price, no shelf tag; restore the surface underneath as clean original packaging. Keep the product's own original label, logo and printed text exactly as they are.";

/**
 * Le foto finiscono nelle slide della newsletter e nelle card dell'app: sopra
 * ci vanno il logo del brand (in alto a destra), il titolo e i riquadri prezzo
 * (in basso). Il prodotto deve stare piccolo nel riquadro centrale di una
 * griglia 3x3, con tanta "aria" intorno, così niente lo copre. Vale sempre,
 * anche se il system prompt salvato nelle Impostazioni non lo dice.
 */
export const REGOLA_INQUADRATURA_ART_DIRECTOR = `PRODUCT SIZE AND NEGATIVE SPACE (mandatory, always applies): the image will be cropped and covered by a brand logo box in the top-right corner, a title and price boxes along the bottom. Divide the frame into a 3x3 grid: the WHOLE product must sit inside the single central cell, small, never touching or crossing the lines of that cell. The product must occupy at most about one third of the image width and at most about one third of the image height; for tall products such as bottles, the full height, cap included, stays within the central third. Use a pulled-back wide shot (camera further away, e.g. 35mm at a distance) with generous empty negative space all around the product on every side: the outer eight cells contain only background and scene, never the product. Never a close-up, macro or tight crop, never let the product fill the frame. If a human model wears the product, the worn product itself still sits in the central cell; how to frame the person is decided by the HUMAN MODELS AND HEADS rule. Write the explicit size ("occupies no more than one third of the frame width and height, entirely inside the central cell of a 3x3 grid, wide shot with large empty margins on all sides") into composition_and_framing and into the Prompt.`;

export const REGOLA_INQUADRATURA_GENERATORE = "Framing: wide pulled-back shot, the product is SMALL and entirely inside the central cell of a 3x3 grid, no more than one third of the image width and one third of the image height (cap or top included), with large empty background margins on all four sides; the outer border areas show only the scene, never any part of the product. No close-up, no tight crop, the product never fills the frame.";

/**
 * Persone e teste. Il generatore non sa "tagliare" una testa dentro la scena:
 * se l'inquadratura comprende il punto dove dovrebbe esserci la testa, cancella
 * un rettangolo o disegna un corpo senza testa. Quindi la testa o è fuori dalla
 * foto (tagliata dal bordo, come in una vera foto di moda), o c'è tutta e il
 * viso è girato/in ombra. Vale sempre, anche se il system prompt salvato nelle
 * Impostazioni dice di "tagliare la testa".
 */
export const REGOLA_PERSONE_ART_DIRECTOR = `HUMAN MODELS AND HEADS (mandatory, always applies, overrides any other wording about faces or cropping heads): the image generator cannot "crop" a head inside a scene. If the framing includes the place where the head should be, it paints an erased rectangle, a blank patch or a headless body, and the photo is unusable. So a head is either completely OUTSIDE the photo, cut off by the natural edge of the frame, or completely and naturally present. Never ask to crop, erase, hide, blur or cover the head inside the frame; never a headless body, never a patch, gap, rectangle or blank area where a body part should be.
Decide in this order and explain the choice in wearable_logic:
1. PREFERRED, natural crop: move the camera closer or change the angle and the pose so that the TOP EDGE of the image naturally passes below the eyes (at the lips, the chin or the neck) and the rest of the head is simply out of the picture, like a real cropped fashion photo, while the worn product still sits in the central cell of the 3x3 grid. Poses that make this possible: model seated or leaning forward, camera lower, shot from the shoulders or chest down, a detail of hands, wrist, legs or feet. This usually works for bags, shoes, bracelets, watches, rings, belts, trousers, skirts.
2. FALLBACK, when the product is worn high on the body (necklace, earrings, scarf, hat, glasses, hair accessory, neckline of a top) or when "product small in the centre + worn + no head" cannot all be met: relax the faceless rule instead of breaking the image. Show the whole person with a complete, anatomically natural head, and keep the face as little recognizable as possible: seen from behind or three-quarter back, in profile turned away, looking down, hair falling over the face, face in soft shadow or out of focus. Never a sharp frontal face looking at the camera. The product stays in the central cell and remains the focus. In this case write in wearable_logic: "fallback: full person with natural head, face turned away".
Write the chosen solution explicitly in the Prompt, and in both cases add to the Prompt: "no headless body, no erased or blank areas, no rectangles or patches over the person".`;

export const REGOLA_PERSONE_GENERATORE = "People: never draw a headless body and never erase, blank out, blur or cover any part of a person with a rectangle, patch or empty area. If a person is in the photo, either the top edge of the image naturally cuts the head off below the eyes (like a cropped fashion photo), or the head is complete and natural with the face turned away, in profile, looking down or covered by hair, never a sharp frontal face looking at the camera.";

/**
 * Cibo e bevande: oltre alla confezione si vede anche il prodotto (croccantelle
 * fuori dalla busta, caffè nella tazzina accanto alle capsule) e qualche oggetto
 * intorno, così la scena è viva e non una busta sola su un tavolo vuoto.
 * Vale sempre, anche se il system prompt salvato non lo dice. Dimensione e
 * centratura della confezione restano quelle della regola di inquadratura.
 */
export const REGOLA_FOOD_ART_DIRECTOR = `FOOD AND DRINK (mandatory, always applies when the product is something to eat or drink: snacks, biscuits, pasta, sauces, sweets, coffee, tea, capsules, wine, spirits, juices, etc.): never show the package alone on an empty surface. Build a lively, appetizing, styled food scene:
- Show the actual content next to the package: e.g. some crackers or chips taken out of the bag, a few spilling onto a board or into a small bowl; a cup of freshly brewed coffee with crema beside the capsules, with a couple of loose capsules; a poured glass next to the bottle; a plate or spoon with the sauce. The content must match what the package really contains (same type, shape, colour and flavour shown on the pack); never invent a different flavour.
- Add a few coherent props and ingredients that tell the story (raw ingredients of the recipe, linen napkin, wooden board, cutlery, coffee beans, a newspaper, a hand reaching in, a breakfast or aperitivo table), with natural light and a sense of a real moment.
- The package stays the hero and keeps the PRODUCT SIZE rule: the sealed package (logo and label facing the camera, readable) sits small in the central cell. The content and props live around it, in the other cells, a little behind or beside it, and never cover the package.
Describe the content and props explicitly in scene_ideation and in the Prompt.`;

export const REGOLA_FOOD_GENERATORE = "If the product is food or drink, the scene is lively and appetizing: next to the closed package (small, centred, label clearly visible and never covered) show some of the real content out of the package (e.g. crackers on a board, a cup of coffee beside the capsules, a poured glass) and a few fitting props, never the package alone on an empty table.";
