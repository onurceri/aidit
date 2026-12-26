import { History } from 'lucide-react';
import { Link } from 'react-router-dom';
import { historyLink } from '../../lib/history';

/** Opens History filtered to one file. */
export function HistoryLink({ path }: { path: string }) {
  return (
    <Link
      to={historyLink(path)}
      className="btn-icon"
      aria-label="Changes to this file in History"
      title="Changes to this file in History"
    >
      <History className="h-4 w-4" />
    </Link>
  );
}
