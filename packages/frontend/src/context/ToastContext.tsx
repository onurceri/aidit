import { createContext, useContext, useState, useCallback, useRef, type ReactNode } from 'react';
import { CheckCircle, XCircle, AlertTriangle, X } from 'lucide-react';

type ToastType = 'success' | 'error' | 'warning';

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface Toast {
  id: number;
  type: ToastType;
  message: string;
  action?: ToastAction;
}

interface ToastContextValue {
  addToast: (type: ToastType, message: string, action?: ToastAction) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}

const ICONS: Record<ToastType, React.ReactNode> = {
  success: <CheckCircle className="w-4 h-4 flex-shrink-0 text-fg" />,
  error: <XCircle className="w-4 h-4 flex-shrink-0 text-fg" />,
  warning: <AlertTriangle className="w-4 h-4 flex-shrink-0 text-fg" />,
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counterRef = useRef(0);

  const removeToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback(
    (type: ToastType, message: string, action?: ToastAction) => {
      const id = ++counterRef.current;
      setToasts((prev) => [...prev.slice(-4), { id, type, message, action }]);
      // One with an action stays until it is used or dismissed.
      if (!action) setTimeout(() => removeToast(id), 3000);
    },
    [removeToast],
  );

  return (
    <ToastContext.Provider value={{ addToast }}>
      {children}
      <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-2 pointer-events-none">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.type}`} role="status">
            {ICONS[toast.type]}
            <span className="min-w-0 flex-1 text-sm text-fg wrap-anywhere">{toast.message}</span>
            {toast.action ? (
              <button
                onClick={() => {
                  toast.action?.onClick();
                  removeToast(toast.id);
                }}
                className="btn-secondary btn-sm flex-shrink-0"
              >
                {toast.action.label}
              </button>
            ) : null}
            <button
              onClick={() => removeToast(toast.id)}
              className="flex-shrink-0 text-fg-2 hover:text-fg p-0.5 -m-0.5"
              aria-label="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
