import { platformFromPsn, upsertPsnGame, upsertPsnTrophies } from "../../db/games";
import { psnDownloadImage, PsnTitle, psnTitles, psnTitleTrophies } from "../../db/psn";

/** Importa (o actualiza) un juego de PSN con su portada y todos sus trofeos; devuelve el id del juego. */
export async function importFromPsn(title: PsnTitle): Promise<string> {
  // La portada se guarda como imagen local; si falla la descarga, el juego se importa igual.
  const cover = title.icon_url ? await psnDownloadImage(title.icon_url).catch(() => null) : null;
  const gameId = await upsertPsnGame({
    title: title.name,
    platform: platformFromPsn(title.platform),
    np_communication_id: title.np_communication_id,
    np_service_name: title.np_service_name,
    cover,
  });
  const trophies = await psnTitleTrophies(title.np_communication_id, title.np_service_name);
  await upsertPsnTrophies(gameId, trophies);
  return gameId;
}

/** Vuelve a leer de PSN los trofeos de un juego ya importado. */
export async function refreshFromPsn(gameId: string, npCommunicationId: string, npServiceName: string): Promise<void> {
  const trophies = await psnTitleTrophies(npCommunicationId, npServiceName);
  await upsertPsnTrophies(gameId, trophies);
}

/**
 * Trae toda la biblioteca de trofeos de PSN de una vez: añade los juegos que faltan y vuelve a leer los que
 * tienen trofeos nuevos. Solo lectura en PSN; los juegos sin cambios no se vuelven a pedir.
 */
export async function syncPsnLibrary(library: { np_communication_id: string | null; earned_count: number; cover: string | null }[], onProgress: (done: number, total: number, name: string) => void) {
  const titles = await psnTitles();
  const known = new Map(library.filter((g) => g.np_communication_id).map((g) => [g.np_communication_id!, g]));
  const todo = titles.filter((t) => { const g = known.get(t.np_communication_id); return !g || g.earned_count !== t.earned || !g.cover; });
  let added = 0, updated = 0;
  const failed: string[] = [];
  for (const [i, title] of todo.entries()) {
    onProgress(i, todo.length, title.name);
    if (i) await new Promise((r) => setTimeout(r, 250)); // sin ráfagas contra PSN
    try { await importFromPsn(title); if (known.has(title.np_communication_id)) updated++; else added++; }
    catch { failed.push(title.name); }
  }
  onProgress(todo.length, todo.length, "");
  return { total: titles.length, added, updated, failed };
}
