// Catálogo de canciones de estudio: cada carpeta de public/estudio/canciones
// con un study.json válido es una canción que el anfitrión puede elegir.

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { hitTimes, normalize, songLength } from '../shared/study.js';

export function loadSongs(dir) {
  const songs = new Map();
  if (!existsSync(dir)) return songs;
  for (const id of readdirSync(dir)) {
    if (!/^[a-z0-9-]+$/.test(id)) continue;
    const file = join(dir, id, 'study.json');
    if (!existsSync(file)) continue;
    try {
      const study = normalize(JSON.parse(readFileSync(file, 'utf8')));
      songs.set(id, {
        id,
        title: study.song,
        artist: study.artist,
        length: songLength(study),
        hits: hitTimes(study),
        bpm: study.grid?.bpm ?? 120,
        sections: study.sections.map((x) => ({ t0: x.t0, t1: x.t1, kind: x.kind, label: x.label })),
      });
    } catch (err) {
      console.warn(`Canción ${id}: study.json inválido (${err.message})`);
    }
  }
  return songs;
}

export function songList(songs) {
  return [...songs.values()].map(({ id, title, artist }) => ({ id, title, artist }));
}
