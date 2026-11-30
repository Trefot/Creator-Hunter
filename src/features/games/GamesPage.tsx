import { InstalledGames } from "./InstalledGames";
import { bindPcGame, pcRunningApps, pcBindings } from "../../db/pcGames";
import { FormEvent, useEffect, useRef, useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { GAME_MODE_CHANGED, selectManualGame, setGameModeEnabled } from "./gameMode";
import type { GameModeState } from "./useGameMode";
import { EmptyState } from "../../components/EmptyState";
import { PageTitle } from "../../components/PageTitle";
import { Game, GAME_PLATFORMS, GamePlatform, createGame, listGames } from "../../db/games";
import { isPlatinum, registerPlatinum } from "../../db/gameBroadcast";
import { updateGameAppearance } from "../../db/gameStudio";
import { psnStatus, steamCover } from "../../db/psn";
import { es } from "../../i18n/es";
import { ResumeSpotlight } from "./ResumeSpotlight";
import { GameArtwork } from "./GameArtwork";
import { GameDetail, GameView } from "./GameDetail";
import { PsnConnect } from "./PsnConnect";
import { PsnImport } from "./PsnImport";
import { syncPsnLibrary } from "./importGame";

const t = es.games;
type Sort = "closest" | "recent" | "name";
const left = (g: Game) => g.trophy_count - g.earned_count;
const pct = (g: Game) => (g.trophy_count ? Math.floor((100 * g.earned_count) / g.trophy_count) : 0);
/** En curso: lo marcaste como «Jugando» o ya tiene trofeos y no lo diste por abandonado o terminado. */
const inProgress = (g: Game) => !isPlatinum(g) && (g.status === "playing" || (g.earned_count > 0 && g.status === "backlog"));
const COVER_TRIED = "nexus-steam-cover-tried";

/** Juegos = tu cazador de platinos: dónde vas, qué te falta y tu biblioteca ordenada. */
export function GamesPage({ initialOpenId = null, initialView, gameMode, onOpenProject, onOpenIdeas }: {
  initialOpenId?: string | null;
  initialView?: GameView;
  gameMode: GameModeState;
  onOpenProject: (id: string) => void;
  onOpenIdeas: () => void;
}) {
  const [games, setGames] = useState<Game[] | null>(null);
  const [connected, setConnected] = useState(false);
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState(""), [platform, setPlatform] = useState(""), [sort, setSort] = useState<Sort>("closest");
  const [openId, setOpenId] = useState<string | null>(initialOpenId);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [syncing, setSyncing] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState(""), [newPlatform, setNewPlatform] = useState<GamePlatform>("pc");
  const [saving, setSaving] = useState(false);
  const [apps, setApps] = useState<string[]>([]), [newProcess, setNewProcess] = useState(""), [scanning, setScanning] = useState(false);
  const [manualGame, setManualGame] = useState(""), [manualDate, setManualDate] = useState("");
  const coversRunning = useRef(false);

  async function refresh() {
    try {
      const [g, c] = await Promise.all([listGames(), psnStatus().catch(() => false)]);
      setGames(g); setConnected(c);
      void fillCovers(g);
    } catch (err) { setError(String(err)); }
  }
  useEffect(() => {
    void refresh();
    window.addEventListener("nexus-game-library-changed", refresh);
    return () => window.removeEventListener("nexus-game-library-changed", refresh);
  }, []);

  /** Portadas automáticas de PC: una búsqueda por juego en la tienda de Steam; si no hay coincidencia exacta no se vuelve a intentar. */
  async function fillCovers(list: Game[]) {
    if (coversRunning.current) return;
    let tried: string[] = [];
    try { tried = JSON.parse(localStorage.getItem(COVER_TRIED) ?? "[]"); } catch { tried = []; }
    const todo = list.filter((g) => g.platform === "pc" && !g.cover && !tried.includes(g.id));
    if (!todo.length) return;
    coversRunning.current = true;
    let changed = false;
    for (const g of todo) {
      try {
        const cover = await steamCover(g.title);
        if (cover) { await updateGameAppearance(g.id, cover, g.notes ?? ""); changed = true; }
        tried.push(g.id);
      } catch { /* sin conexión: se reintenta la próxima vez */ }
    }
    try { localStorage.setItem(COVER_TRIED, JSON.stringify(tried)); } catch { /* solo evita búsquedas repetidas */ }
    coversRunning.current = false;
    if (changed) setGames(await listGames());
  }

  async function syncPsn() {
    if (!games || syncing) return;
    setError(""); setNotice(""); setSyncing("Consultando tu biblioteca de PSN…");
    try {
      const r = await syncPsnLibrary(games, (done, total, name) => setSyncing(total ? `Trayendo ${name || "tus juegos"} (${Math.min(done + 1, total)} de ${total})…` : "Todo estaba al día."));
      await refresh();
      setNotice(`PSN sincronizado: ${r.total} juegos en tu cuenta · ${r.added} nuevos · ${r.updated} con trofeos nuevos.${r.failed.length ? ` No se pudieron leer: ${r.failed.join(", ")}.` : ""}`);
    } catch (e) { setError(String(e)); } finally { setSyncing(null); }
  }

  async function scanApps() { setScanning(true); setError(""); try { setApps(await pcRunningApps()); } catch (e) { setError(String(e)); } finally { setScanning(false); } }
  async function addGame(title: string, platform: GamePlatform, process = newProcess) {
    if (!title.trim() || saving) return;
    setSaving(true); setError("");
    try {
      if (platform === "pc" && process) {
        if (process.length > 255 || !process.toLowerCase().endsWith(".exe") || /[\\/:\x00-\x1f]/.test(process)) throw Error("Introduce solo el nombre del ejecutable, sin su ruta.");
        const previous = (await listGames()).find((g) => g.platform === "pc" && g.title.trim().toLowerCase() === title.trim().toLowerCase());
        if (pcBindings().some((b) => b.process.toLowerCase() === process.trim().toLowerCase() && b.game_id !== previous?.id)) throw Error("Ese ejecutable está asociado a otro juego. Retira esa asociación en Ajustes → Conexiones → Juegos detectados.");
      }
      const id = await createGame(title, platform);
      if (platform === "pc" && process) { bindPcGame({ id, title: title.trim() }, process); selectManualGame(null); setGameModeEnabled(true); }
      setNewProcess(""); setNewTitle(""); setAdding(false);
      await refresh();
      setOpenId(id);
      window.dispatchEvent(new Event(GAME_MODE_CHANGED));
    } catch (err) { setError(String(err)); } finally { setSaving(false); }
  }
  async function saveManual(e: FormEvent) {
    e.preventDefault(); setError("");
    try { await registerPlatinum(manualGame, manualDate || null); setManualGame(""); setManualDate(""); await refresh(); } catch (err) { setError(String(err)); }
  }

  const open = games?.find((g) => g.id === openId);
  const importDialog = importing ? <PsnImport library={games ?? []} onImported={async (id) => { await refresh(); setImporting(false); setOpenId(id); }} onClose={() => setImporting(false)} /> : null;
  if (open) {
    return <>
      {importDialog}
      {connected && (open.platform === "ps4" || open.platform === "ps5") && !open.np_communication_id && <div className="card"><p>Para cargar los trofeos y la portada oficial, importa este juego desde tu cuenta de PSN.</p><button onClick={() => setImporting(true)}>Importar trofeos de PSN</button></div>}
      <GameDetail key={open.id} game={open} psnConnected={connected} initialView={open.id === initialOpenId ? initialView : undefined} onBack={() => setOpenId(null)} onChanged={refresh} onOpenProject={onOpenProject} onOpenIdeas={onOpenIdeas} />
    </>;
  }

  const all = games ?? [];
  const query = search.trim().toLocaleLowerCase();
  const shown = all.filter((g) => (!platform || g.platform === platform) && g.title.toLocaleLowerCase().includes(query));
  const order = (list: Game[]) => [...list].sort((a, b) => sort === "name" ? a.title.localeCompare(b.title) : sort === "recent" ? 0 : (left(a) || 1e6) - (left(b) || 1e6) || pct(b) - pct(a));
  const platinated = shown.filter(isPlatinum).sort((a, b) => (b.psn_platinum_at ?? b.platinum_at ?? "").localeCompare(a.psn_platinum_at ?? a.platinum_at ?? ""));
  const current = order(shown.filter(inProgress));
  const pending = order(shown.filter((g) => !isPlatinum(g) && !inProgress(g)));
  const resumeGame = gameMode.playing ?? null;
  const detectedNew = gameMode.detectedPc && !all.some((g) => g.platform === "pc" && g.title.toLowerCase() === gameMode.detectedPc!.name.toLowerCase());

  const card = (g: Game, kind: "current" | "platinum" | "pending") => {
    const ratio = g.trophy_count ? g.earned_count / g.trophy_count : 0;
    const date = (g.psn_platinum_at ?? g.platinum_at)?.slice(0, 10);
    return <li key={g.id}><button className="card gallery-card gallery-button" onClick={() => setOpenId(g.id)}>
      <div className="gallery-cover game-gallery-cover"><GameArtwork game={g} /><span className={`gallery-status game-status-${kind === "platinum" ? "platinum" : g.status}`}>{kind === "platinum" ? "🏆 Platinado" : g.trophy_count ? `${pct(g)} %` : t.platforms[g.platform]}</span></div>
      <div className="gallery-body">
        <strong className="gallery-title">{g.title}</strong>
        <span className="muted small">{kind === "platinum" ? (date ? `Platino el ${date}` : "Platino registrado a mano") : g.trophy_count ? `Faltan ${left(g)} de ${g.trophy_count} trofeos · ${t.platforms[g.platform]}` : `${t.platforms[g.platform]} · sin trofeos`}</span>
        {g.trophy_count > 0 && kind !== "platinum" && <span className="progress"><span className="progress-bar" style={{ width: `${ratio * 100}%` }} /></span>}
      </div>
    </button></li>;
  };
  const group = (title: string, hint: string, list: Game[], kind: "current" | "platinum" | "pending", extra?: React.ReactNode) =>
    <section className="game-group" key={title}>
      <div className="game-studio-heading"><div><h2>{title} <span className="tab-count">{list.length}</span></h2><p className="muted small">{hint}</p></div></div>
      {extra}
      {list.length ? <ul className="gallery">{list.map((g) => card(g, kind))}</ul> : <p className="muted small">Nada por aquí todavía.</p>}
    </section>;

  return (
    <section className="page">
      <header className="page-header">
        <PageTitle section="games" subtitle="Dónde vas en cada platino, qué te falta y toda tu biblioteca." />
        <div className="profile-actions wrap">
          {connected && <button className="ghost" disabled={!!syncing || !games} onClick={() => void syncPsn()}><RefreshCw size={16} className={syncing ? "spin" : ""} /> Sincronizar con PSN</button>}
          <button onClick={() => setAdding((v) => !v)} aria-expanded={adding}><Plus size={16} /> Añadir juego</button>
        </div>
      </header>

      {games && games.length > 0 && <div className="game-stats" style={{ display: "flex", gap: 12, flexWrap: "wrap", margin: "0 0 14px" }}>
        <span className="card" style={{ padding: "10px 16px" }}><strong>🏆 {all.filter(isPlatinum).length}</strong> platinados</span>
        <span className="card" style={{ padding: "10px 16px" }}><strong>▶ {all.filter(inProgress).length}</strong> en curso</span>
        <span className="card" style={{ padding: "10px 16px" }}><strong>📚 {all.length}</strong> juegos</span>
      </div>}
      {syncing && <p role="status" className="card" style={{ padding: "12px 16px" }}><RefreshCw size={14} className="spin" /> {syncing}</p>}
      {notice && <p role="status" className="small">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {!connected && games !== null && <div className="card"><p>Conecta PlayStation para traer todos tus juegos, trofeos y platinos de una vez.</p><button className="ghost" onClick={() => setAdding(true)}>Conectar PlayStation</button></div>}

      {detectedNew && <div className="card"><p>Nexus ve abierto <strong>{gameMode.detectedPc!.name}</strong> y no está en tu biblioteca.</p><button disabled={saving} onClick={() => addGame(gameMode.detectedPc!.name, "pc", gameMode.detectedPc!.process ?? "")}>{t.addDetectedPc(gameMode.detectedPc!.name)}</button></div>}

      {adding && <section className="card game-add-panel">
        <h2>Añadir juego</h2>
        <details open={!connected}><summary>{connected ? "PlayStation conectado" : "Conectar PlayStation"}</summary><PsnConnect connected={connected} onChange={refresh} onImport={() => { setAdding(false); void syncPsn(); }} /></details>
        <form className="game-add-form" onSubmit={(e) => { e.preventDefault(); void addGame(newTitle, newPlatform); }}>
          <label>{t.gameTitle}<input required maxLength={150} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Nombre del juego" /></label>
          <label>{t.gamePlatform}<select aria-label="Plataforma del juego" value={newPlatform} onChange={(e) => setNewPlatform(e.target.value as GamePlatform)}>{GAME_PLATFORMS.map((p) => <option key={p} value={p}>{t.platforms[p]}</option>)}</select></label>
          {newPlatform === "pc" && <><button type="button" className="ghost" onClick={scanApps} disabled={scanning}>{scanning ? "Consultando…" : "Ver juegos abiertos"}</button><label>Ejecutable (opcional)<input aria-label="Asociar ejecutable" list="new-game-processes" value={newProcess} onChange={(e) => setNewProcess(e.target.value)} placeholder="juego.exe" /><datalist id="new-game-processes">{apps.map((a) => <option key={a} value={a} />)}</datalist></label></>}
          <button disabled={saving || !newTitle.trim()}>{saving ? t.addingGame : "Añadir y abrir"}</button>
        </form>
        <p className="muted small">Los juegos de PlayStation llegan solos con «Sincronizar con PSN». La portada de los de PC se busca sola en Steam.</p>
        <InstalledGames onChanged={refresh} />
      </section>}
      {importDialog}

      {resumeGame && <><span className="nexus-eyebrow">JUGANDO AHORA</span><ResumeSpotlight game={resumeGame} onOpen={() => setOpenId(resumeGame.id)} /></>}

      {games === null ? <p className="muted">{t.loading}</p> : games.length === 0 ? <EmptyState section="games" text="Sincroniza PSN o añade un juego para empezar." /> : <>
        <div className="game-library-filters">
          <input aria-label={es.gameStudio.search} placeholder={es.gameStudio.search} value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label={es.gameStudio.filterPlatform} value={platform} onChange={(e) => setPlatform(e.target.value)}><option value="">{es.gameStudio.allPlatforms}</option>{GAME_PLATFORMS.map((p) => <option key={p} value={p}>{t.platforms[p]}</option>)}</select>
          <select aria-label="Ordenar" value={sort} onChange={(e) => setSort(e.target.value as Sort)}><option value="closest">Más cerca del platino</option><option value="recent">Jugados hace menos</option><option value="name">Por nombre</option></select>
        </div>
        {group("En curso", "Los que estás jugando, del más cercano al platino al más lejano.", current, "current")}
        {group("Platinados", "Tu colección: los de PSN se marcan solos al sincronizar.", platinated, "platinum",
          <details className="card platinum-manual"><summary>Registrar un platino a mano</summary><form className="game-studio-inline" onSubmit={saveManual}><select aria-label="Juego platinado" required value={manualGame} onChange={(e) => setManualGame(e.target.value)}><option value="">Elegir juego</option>{all.filter((g) => !isPlatinum(g)).map((g) => <option value={g.id} key={g.id}>{g.title}</option>)}</select><label>Fecha (opcional)<input aria-label="Fecha del platino" type="date" value={manualDate} onChange={(e) => setManualDate(e.target.value)} /></label><button disabled={!manualGame}>Guardar</button></form></details>)}
        {group("Por empezar o en pausa", "Ideas para tu próximo platino.", pending, "pending")}
      </>}
    </section>
  );
}
