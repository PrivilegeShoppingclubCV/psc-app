"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { registraApertura, registraUtilizzo, sezioneDa } from "@/lib/utilizzo";

/** Nelle pagine del club: segna l'apertura dell'app e ogni sezione guardata. */
export function RegistraUtilizzo() {
  const pathname = usePathname();

  useEffect(() => {
    registraApertura();
  }, []);

  useEffect(() => {
    const sezione = sezioneDa(pathname);
    if (sezione) registraUtilizzo(sezione);
  }, [pathname]);

  return null;
}
