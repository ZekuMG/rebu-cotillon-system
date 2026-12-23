import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from './api.js';
import * as store from './store.js';
import { projectBoard } from './model.js';

export default function usePurchases(identity) {
  const uid = identity?.uid;
  const [server, setServer] = useState(null);
  const [outbox, setOutbox] = useState([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const current = useRef({ uid, server, outbox });
  current.current = { uid, server, outbox };
  const working = useRef(false);
  const retryRequested = useRef(false);
  const lastProbe = useRef(0);

  const reloadOutbox = useCallback(async () => {
    const operations = await store.listOperations(uid);
    if (current.current.uid === uid) setOutbox(operations);
    return operations;
  }, [uid]);
  const accept = useCallback(async (data, token) => {
    if (generation.current !== token || current.current.uid !== uid) return;
    // A delayed read must not replace the result of a newer mutation.
    const old = current.current.server;
    if (old?.board?.id === data.board?.id && old.board.revision > data.board.revision) return;
    await store.writeCache(uid, 'state', data);
    if (generation.current !== token || current.current.uid !== uid) return;
    if (current.current.server?.board?.revision > data.board.revision) {
      await store.writeCache(uid, 'state', current.current.server);
      return;
    }
    current.current.server = data;
    setServer(data);
    setOnline(true);
  }, [uid]);

  const refresh = useCallback(async () => {
    const token = generation.current;
    const data = await api.loadState();
    await accept(data, token);
    return data;
  }, [accept]);

  const synchronize = useCallback(async (force = false) => {
    if (!uid) return;
    if (working.current) { if (force) retryRequested.current = true; return; }
    if (!navigator.onLine && !force) return;
    working.current = true; setBusy(true);
    const token = generation.current;
    const run = async () => {
      try {
        for (const operation of await store.listOperations(uid)) {
          if (generation.current !== token || current.current.uid !== uid) break;
          if (operation.conflict) {
            if (operation.action === 'finish') continue;
            break;
          }
          try {
            const data = await api.send(operation);
            await accept(data, token);
            await store.removeOperation(uid, operation.id);
            await reloadOutbox();
          } catch (cause) {
            if (api.conflictError(cause)) {
              await store.enqueue(uid, { ...operation, conflict: api.message(cause) });
              // Publish the recovery controls after loading the authoritative
              // versions. Otherwise an immediate review can reuse the stale
              // version that caused the rejection and conflict a second time.
              await refresh().catch(() => {});
              await reloadOutbox();
            }
            throw cause;
          }
        }
        if (generation.current === token) { await refresh(); setError(''); }
      } catch (cause) { if (generation.current === token) { setError(api.message(cause)); if (api.networkError(cause)) setOnline(false); } }
      finally {
        if (generation.current === token) setBusy(false);
        working.current = false;
        if (retryRequested.current && generation.current === token) {
          retryRequested.current = false;
          setTimeout(() => synchronize(true), 0);
        }
      }
    };
    if (navigator.locks) await navigator.locks.request(`rebu-compras-sync:${uid}`, run);
    else await run(); // Backend operation IDs and versions also protect older browsers.
  }, [uid, accept, reloadOutbox, refresh]);

  useEffect(() => {
    generation.current++; let alive = true;
    setServer(null); setOutbox([]); setError(''); working.current = false;
    if (!uid) return;
    Promise.all([store.readCache(uid, 'state'), store.listOperations(uid)]).then(([cached, operations]) => {
      if (!alive) return;
      if (cached && !current.current.server) { current.current.server = cached; setServer(cached); }
      setOutbox(operations); synchronize();
    }).catch((cause) => { if (alive) setError(api.message(cause)); });
    const connected = () => { setOnline(true); synchronize(true); };
    const disconnected = () => setOnline(false);
    const visible = () => { if (!document.hidden) synchronize(true); };
    const timer = setInterval(() => {
      if (document.hidden) return;
      // navigator.onLine can stay false after a captive portal or a lost event.
      // A periodic probe recovers without depending on that browser hint.
      const force = Date.now() - lastProbe.current >= 15000;
      if (force) lastProbe.current = Date.now();
      synchronize(force);
    }, 5000);
    window.addEventListener('online', connected); window.addEventListener('offline', disconnected);
    document.addEventListener('visibilitychange', visible);
    return () => {
      alive = false; generation.current++;
      clearInterval(timer); window.removeEventListener('online', connected); window.removeEventListener('offline', disconnected);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [uid, synchronize]);

  const queue = async (action, payload, photo = null, replaceId = null) => {
    const board = current.current.server?.board;
    if (!uid || !board) throw new Error('Todavía no se cargó la lista.');
    const op = { id: crypto.randomUUID(), board_id: board.id, action, payload: { ...payload, actor_auth_id: uid }, photo, created_at: Date.now() };
    await store.enqueue(uid, op, replaceId);
    await reloadOutbox();
    synchronize();
    return op;
  };
  const direct = async (action, payload, replaceId = null) => {
    if (!navigator.onLine) throw new Error('Esta acción necesita Internet.');
    if ((await store.listOperations(uid)).some((operation) => operation.id !== replaceId)) throw new Error('Primero sincronizá o resolvé los cambios guardados en este celular.');
    const token = generation.current;
    const op = { id: crypto.randomUUID(), board_id: current.current.server.board.id, action, payload: { ...payload, actor_auth_id: uid }, created_at: Date.now() };
    // Even online-only actions get a durable idempotency key before being sent.
    await store.enqueue(uid, op, replaceId); await reloadOutbox();
    try {
      const data = await api.send(op);
      await accept(data, token); await store.removeOperation(uid, op.id); await reloadOutbox();
      return data;
    } catch (cause) {
      if (api.conflictError(cause)) await store.enqueue(uid, { ...op, conflict: api.message(cause) });
      if (api.conflictError(cause)) await refresh().catch(() => {});
      await reloadOutbox();
      throw cause;
    }
  };
  const discard = async (id) => { await store.removeOperation(uid, id); await reloadOutbox(); synchronize(); };
  return { board: projectBoard(server?.board, outbox), serverBoard: server?.board, profile: server?.profile || identity?.profile,
    outbox, online, busy, error, refresh, synchronize, queue, direct, discard };
}
