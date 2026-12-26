import { useEffect, useRef, useState, type ReactNode } from 'react';
import { GripVertical, X, Check, ListPlus } from 'lucide-react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { LibraryPage } from './library-types';
import type { MusicLab } from './lab';

export function Sheet({
  close,
  children,
  label,
}: {
  close: () => void;
  children: ReactNode;
  label: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-label={label}
      className="dk-sheet"
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <div className="music-panel-header">
          <h2>{label}</h2>
          <button className="music-icon" aria-label="Cerrar" onClick={close}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function SortableTrack({
  id,
  children,
  title,
}: {
  id: string;
  children: ReactNode;
  title: string;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  return (
    <li
      className="music-row"
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        position: 'relative',
        zIndex: isDragging ? 2 : 0,
      }}
    >
      <button
        className="music-icon dk-handle"
        {...attributes}
        {...listeners}
        aria-label={'Mover ' + title}
      >
        <GripVertical size={18} />
      </button>
      {children}
    </li>
  );
}

export function PlaylistPicker({
  lab,
  ids,
  close,
  changed,
}: {
  lab: MusicLab;
  ids: string[];
  close: () => void;
  changed: () => void;
}) {
  const [page, setPage] = useState<LibraryPage>();
  const [offset, setOffset] = useState(0);
  const [selected, choose] = useState<string[]>([]);
  const [allowDuplicates, allow] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void lab
      .libraryRequest<LibraryPage>(
        new URLSearchParams({ view: 'playlists', offset: String(offset) }),
        undefined,
        controller.signal,
      )
      .then((p) => {
        if (!controller.signal.aborted) setPage(p);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [lab, offset]);
  async function send() {
    setBusy(true);
    try {
      for (const id of selected) {
        await lab.libraryRequest(undefined, {
          action: 'addSelection',
          id,
          tracks: ids,
          allowDuplicates,
        });
        choose((current) => current.filter((item) => item !== id));
      }
      if (name.trim())
        await lab.libraryRequest(undefined, {
          action: 'createPlaylist',
          name,
          tracks: allowDuplicates ? ids : [...new Set(ids)],
        });
      changed();
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet label="Añadir a listas" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div className="music-filters">
          <input
            type="search"
            aria-label="Nueva lista"
            placeholder="Crear una lista nueva"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
          />
        </div>
        {page?.items.map((list) => (
          <label key={list.id} className="music-row">
            <input
              type="checkbox"
              checked={selected.includes(list.id)}
              onChange={(e) =>
                choose(
                  e.target.checked
                    ? [...selected, list.id]
                    : selected.filter((id) => id !== list.id),
                )
              }
            />
            {list.title}
          </label>
        ))}
        {(offset > 0 || page?.more) && (
          <div className="music-filters">
            <button
              type="button"
              className="music-button"
              disabled={!offset}
              onClick={() => setOffset(offset - 30)}
            >
              Anterior
            </button>
            <button
              type="button"
              className="music-button"
              disabled={!page?.more}
              onClick={() => setOffset(offset + 30)}
            >
              Siguiente
            </button>
          </div>
        )}
        <div className="music-filters">
          <label>
            <input
              type="checkbox"
              checked={allowDuplicates}
              onChange={(e) => allow(e.target.checked)}
            />
            Permitir duplicados
          </label>
        </div>
        {error && <p role="alert">{error}</p>}
        <button
          className="music-button primary"
          disabled={busy || (!name.trim() && !selected.length)}
        >
          {busy ? <Check size={18} /> : <ListPlus size={18} />}Añadir {ids.length}{' '}
          {ids.length === 1 ? 'pista' : 'pistas'}
        </button>
      </form>
    </Sheet>
  );
}
