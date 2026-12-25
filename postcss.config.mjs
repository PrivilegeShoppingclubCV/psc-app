// Tailwind serve solo all'editor delle slide della newsletter (Admin → Crea newsletter),
// portato dal generatore newsletter: vedi src/components/admin/newsletter/editor.css.
// Il resto dell'app non usa Tailwind e non ne riceve gli stili.
export default {
  plugins: { "@tailwindcss/postcss": {} },
};
