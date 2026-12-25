import { useContext } from 'react';
import { WsContext, type WsContextValue } from '../context/WsContext';

export function useWatcher(): WsContextValue {
  const context = useContext(WsContext);
  if (context === null) {
    throw new Error('useWatcher must be used within a WsProvider');
  }
  return context;
}
