import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { undoCreation } from '../api/client';
import { ConfirmModal } from '../components/ConfirmModal';
import { displayPath } from '../lib/paths';
import { useNavigate } from 'react-router-dom';
import { useToast } from './ToastContext';

type OfferUndo = (
  message: string,
  undoId: string | null | undefined,
  path: string,
  operationId?: string | null,
) => void;

const UndoContext = createContext<OfferUndo | null>(null);

/**
 * Reports a write. A new file can be deleted again right here; a write that replaced
 * something leads to its entry in History.
 */
export function useOfferUndo(): OfferUndo {
  const offer = useContext(UndoContext);
  if (!offer) throw new Error('useOfferUndo must be used within UndoProvider');
  return offer;
}

export function UndoProvider({ children }: { children: ReactNode }) {
  const { addToast } = useToast();
  const navigate = useNavigate();
  const [pending, setPending] = useState<{ undoId: string; path: string } | null>(null);

  const offer = useCallback<OfferUndo>(
    (message, undoId, path, operationId) => {
      addToast(
        'success',
        message,
        undoId
          ? { label: 'Undo', onClick: () => setPending({ undoId, path }) }
          : operationId
            ? { label: 'View in History', onClick: () => navigate(`/history?id=${operationId}`) }
            : undefined,
      );
    },
    [addToast, navigate],
  );

  const undo = async () => {
    if (!pending) return;
    setPending(null);
    try {
      const { deleted } = await undoCreation(pending.undoId);
      addToast('success', `Deleted ${deleted.length} new file${deleted.length === 1 ? '' : 's'}`);
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Undo failed');
    }
  };

  return (
    <UndoContext.Provider value={offer}>
      {children}
      <ConfirmModal
        open={pending !== null}
        title="Delete what was just created?"
        description={`${displayPath(pending?.path ?? '')} did not exist before, so undoing deletes it. Nothing is deleted if it was edited since.`}
        confirmLabel="Delete"
        cancelLabel="Keep"
        onConfirm={() => void undo()}
        onCancel={() => setPending(null)}
      />
    </UndoContext.Provider>
  );
}
