import React, { useEffect, useState } from "react";

/** Položka v `public/reklama.json`. Prázdný seznam = žádná reklama. */
interface Ad {
  text: string;
  odkaz: string;
  /** Soubor ve složce `public`, ne cizí adresa: ta by mohla lidi sledovat. */
  obrazek?: string;
}

const valid = (ad: Ad) =>
  Boolean(ad?.text) &&
  /^https:\/\//.test(ad.odkaz ?? "") &&
  (!ad.obrazek || /^[\w-][\w./-]*$/.test(ad.obrazek));

let ads: Promise<Ad[]> | null = null;
const loadAds = () =>
  (ads ??= fetch(`${import.meta.env.BASE_URL}reklama.json`)
    .then((r) => (r.ok ? (r.json() as Promise<Ad[]>) : []))
    .then((list) => list.filter(valid))
    .catch(() => {
      ads = null;
      return [];
    }));

/** Označená reklama bez cookies a měření, ukazuje se jen při čekání na AI. */
export const AdSlot: React.FC = () => {
  const [ad, setAd] = useState<Ad | null>(null);
  useEffect(() => {
    let gone = false;
    void loadAds().then((list) => {
      if (!gone && list.length) setAd(list[Math.floor(Math.random() * list.length)]);
    });
    return () => {
      gone = true;
    };
  }, []);

  if (!ad) return null;
  return (
    <a className="ad" href={ad.odkaz} target="_blank" rel="noreferrer sponsored">
      <small>Reklama</small>
      {ad.obrazek && <img src={import.meta.env.BASE_URL + ad.obrazek} alt="" />}
      <span>{ad.text}</span>
    </a>
  );
};
